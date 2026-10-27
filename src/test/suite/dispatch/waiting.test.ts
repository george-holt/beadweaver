import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { LABEL_WAITING, META_WAITING_REASON, waitingReasonOf } from '../../../dispatch/conventions';
import { retryFailedVerify } from '../../../dispatch/retry';
import { verifyBead, VerifyBackend, VerifyWorkspace } from '../../../dispatch/verify';

// bw-eptd.3 AC1: Waiting on you is one label, dispatch-waiting, with metadata waiting_reason saying why.

function bead(meta: Record<string, unknown> = {}, labels: string[] = ['dispatch-running']): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'feature',
    acceptanceCriteria: 'One criterion',
    labels,
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: 'built it',
      handoff: 'nothing left',
      tests_touched: '[]',
      ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'a test' }]),
      ...meta,
    },
  };
}

function backend(issue: Issue, calls: string[] = []): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async relabel(_id, add, remove) {
      calls.push(`relabel +${add}`);
      issue.labels = [...(issue.labels ?? []).filter((l) => !remove.includes(l) && l !== add), add];
    },
    async setMetadata(_id, key, value) {
      calls.push(`meta ${key}`);
      issue.metadata = { ...issue.metadata, [key]: value };
    },
    async unsetMetadata(_id, key) {
      calls.push(`unset ${key}`);
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
    },
  };
}

function workspace(failing = false): VerifyWorkspace {
  return {
    async changedFiles() {
      return [{ path: 'src/x.ts', status: 'added' }];
    },
    async addedLines() {
      return [];
    },
    async run() {
      return { exitCode: failing ? 1 : 0, output: '' };
    },
  };
}

const CMDS = { commands: ['npm test'] };
const dispatchLabels = (i: Issue) => (i.labels ?? []).filter((l) => l.startsWith('dispatch-'));

suite('Waiting on you: verify (bw-eptd.3 AC1)', () => {
  test('a needs-input handoff is dispatch-waiting, reason question, the reason written before the label', async () => {
    const issue = bead({ outcome: 'needs-input', question: 'Which glob syntax?' });
    const calls: string[] = [];
    const r = await verifyBead('bw-x', backend(issue, calls), workspace(), CMDS);
    assert.strictEqual(r.label, LABEL_WAITING);
    assert.strictEqual(r.waitingReason, 'question');
    assert.deepStrictEqual(dispatchLabels(issue), [LABEL_WAITING]);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'question');
    assert.ok(calls.indexOf(`meta ${META_WAITING_REASON}`) < calls.indexOf(`relabel +${LABEL_WAITING}`), calls.join(', '));
  });

  test('a blocked handoff is dispatch-waiting, reason blocked (no longer routed as failed)', async () => {
    const issue = bead({ outcome: 'blocked', summary: 'needs a human call' });
    const r = await verifyBead('bw-x', backend(issue), workspace(), CMDS);
    assert.strictEqual(r.label, LABEL_WAITING);
    assert.strictEqual(r.waitingReason, 'blocked');
    assert.deepStrictEqual(dispatchLabels(issue), [LABEL_WAITING]);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'blocked');
  });

  test('a failed check whose one retry is spent ends dispatch-waiting, reason checks-failed', async () => {
    const issue = bead({ dispatch_session: '11111111-2222-4333-8444-555555555555', git_worktree_path: 'C:/wt' });
    const b = backend(issue);
    await verifyBead('bw-x', b, workspace(true), CMDS);
    assert.deepStrictEqual(dispatchLabels(issue), [LABEL_WAITING]);
    const retryDeps = { backend: b, message: async () => ({ sent: true as const }), openTerminal() {}, retries: () => 1, permissionFlags: () => '' };
    const retry = await retryFailedVerify('bw-x', retryDeps);
    assert.strictEqual(retry.retried, true);
    assert.deepStrictEqual(dispatchLabels(issue), ['dispatch-running']);
    const again = await verifyBead('bw-x', b, workspace(true), CMDS);
    assert.strictEqual(again.waitingReason, 'checks-failed');
    const spent = await retryFailedVerify('bw-x', retryDeps);
    assert.strictEqual(spent.retried, false);
    assert.deepStrictEqual(dispatchLabels(issue), [LABEL_WAITING]);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'checks-failed');
  });

  test('a beads labelled before bw-eptd.3 still reads as waiting, with the reason its old label meant', () => {
    assert.strictEqual(waitingReasonOf({ labels: ['dispatch-needs-input'] }), 'question');
    assert.strictEqual(waitingReasonOf({ labels: ['dispatch-failed'], metadata: { verify: JSON.stringify({ blocked: true }) } }), 'blocked');
    assert.strictEqual(waitingReasonOf({ labels: ['dispatch-failed'], metadata: {} }), 'checks-failed');
    assert.strictEqual(waitingReasonOf({ labels: [LABEL_WAITING], metadata: { [META_WAITING_REASON]: 'conflict' } }), 'conflict');
    assert.strictEqual(waitingReasonOf({ labels: ['dispatch-running'] }), undefined);
  });
});

suite('Waiting on you: nothing writes the old labels (bw-eptd.3 AC1)', () => {
  const root = path.resolve(__dirname, '../../../..');
  const ALLOWED = new Set(['src/dispatch/conventions.ts']);
  /** A quoted label literal, a `--add-label` of one, or an addLabel call passed a legacy constant. */
  const WRITES = [/['"]dispatch-(?:needs-input|failed)['"]/, /add-label[ =]dispatch-(?:needs-input|failed)\b/, /addLabel\([^)]*LEGACY_LABEL_/];

  function sources(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test' && entry.name !== 'node_modules') {
          sources(full, out);
        }
      } else if (/\.(ts|js)$/.test(entry.name) && !/\.test\.(ts|js)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  test('no source file under src/ or scripts/ (tests aside) writes dispatch-needs-input or dispatch-failed', () => {
    const offenders: string[] = [];
    for (const file of [...sources(path.join(root, 'src')), ...sources(path.join(root, 'scripts'))]) {
      const rel = path.relative(root, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) {
        continue;
      }
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, n) => {
          if (WRITES.some((re) => re.test(line))) {
            offenders.push(`${rel}:${n + 1}: ${line.trim()}`);
          }
        });
    }
    assert.deepStrictEqual(offenders, []);
  });
});
