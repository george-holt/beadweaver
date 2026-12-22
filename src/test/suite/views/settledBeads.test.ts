import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SnapshotFileReader } from '../../../backend/snapshotFile';
import type { Issue } from '../../../backend/types';
import { SnapshotSource } from '../../../dispatch/snapshot';
import { settledBeadsOf, splitFailed, type RunRow } from '../../../views/backgroundRunsModel';

const BEADS = [
  { id: 'bw-shut', status: 'closed', metadata: {} },
  { id: 'bw-gone', status: 'closed', metadata: { merged_commit: 'abc1234' } },
  { id: 'bw-land', status: 'in_progress', metadata: { merged_commit: 'def5678' } },
  { id: 'bw-open', status: 'open', metadata: {} },
];

const failedRun = (bead: string): RunRow => ({ id: `ci-${bead}`, state: 'failed', kind: 'GitHub CI', what: 'CI', bead, at: 1 });

suite('Checks: a merged or closed bead leaves the Failed group (bw-ycwh)', () => {
  // The two ways SnapshotFileReader serves the list: the export file (closed beads apart) and `bd list --all` (all in one).
  for (const via of ['snapshot', 'fallback:missing'] as const) {
    test(`failed runs of merged and closed beads move to the recent runs, read via ${via}`, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ycwh-'));
      const file = path.join(dir, 'issues.jsonl');
      fs.writeFileSync(file, BEADS.map((b) => JSON.stringify({ _type: 'issue', title: b.id, priority: 2, issue_type: 'bug', ...b }) + '\n').join(''));
      const all = BEADS.map((b) => ({ ...b, title: b.id, priority: 2, issueType: 'bug' })) as unknown as Issue[];
      const reader = new SnapshotFileReader(via === 'snapshot' ? file : path.join(dir, 'absent.jsonl'), { list: async () => all, ready: async () => [] });
      const source = new SnapshotSource(() => reader);
      try {
        const { failed, rest } = splitFailed(BEADS.map((b) => failedRun(b.id)), await settledBeadsOf(source));
        assert.strictEqual(reader.lastSource, via);
        assert.deepStrictEqual(failed.map((r) => r.bead), ['bw-open']);
        assert.deepStrictEqual(rest.map((r) => r.bead), ['bw-shut', 'bw-gone', 'bw-land']);
      } finally {
        source.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
