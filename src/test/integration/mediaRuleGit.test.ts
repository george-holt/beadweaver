import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { checkBead, VerifyResult } from '../../dispatch/verify';

// bw-vbsy.4: verify, on a real git branch, sends back a bead that adds media outside the allowed folders, naming the file.
const issue: Issue = {
  id: 'bw-vbsy.4',
  title: 'x',
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  acceptanceCriteria: 'It works',
  labels: ['dispatch-verifying'],
  dependencies: [],
  metadata: { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' },
};

/** A repo on `main` with one commit, then a bead branch adding `files` (path -> bytes), verified through the real workspace. */
async function verifyBranchAdding(files: string[], mediaFolders: string[] = []): Promise<VerifyResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-media-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-media-tmp-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'a.txt'), '1');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), 'bytes');
    }
    git('add', '.');
    git('commit', '-q', '-m', 'work');
    const real = gitVerifyWorkspace(dir, { tmpDir: tmp, mediaFolders: () => mediaFolders });
    // No integration ref in this fixture repo, so the merge step is left out; the diff against main is the real one.
    const ws = { ...real, prepare: undefined, run: async () => ({ exitCode: 0, output: '1 passing' }) };
    try {
      return await checkBead(issue, ws, { commands: ['npm test'] });
    } finally {
      await real.dispose?.();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

suite('media rule (real git)', () => {
  test('media rule: a branch adding docs/demos/x/shot.png goes back naming the file', async () => {
    const r = await verifyBranchAdding(['docs/demos/x/shot.png']);
    assert.strictEqual(r.passed, false);
    const media = r.checks.find((c) => c.name === 'media');
    assert.strictEqual(media?.ok, false);
    assert.match(media?.detail ?? '', /docs\/demos\/x\/shot\.png/);
    assert.match(media?.detail ?? '', /media rule/);
    assert.strictEqual(r.waitingReason, 'checks-failed');
  });

  test('media rule: a branch adding docs/images/x.png passes', async () => {
    const r = await verifyBranchAdding(['docs/images/x.png']);
    assert.strictEqual(r.checks.find((c) => c.name === 'media')?.ok, true);
    assert.strictEqual(r.passed, true);
  });

  test('media rule: audio and video outside the folders fail too, a fixtures folder and the project mediaFolders setting allow', async () => {
    const bad = await verifyBranchAdding(['src/clip.mp4', 'notes/voice.WAV']);
    assert.match(bad.checks.find((c) => c.name === 'media')?.detail ?? '', /notes\/voice\.WAV, src\/clip\.mp4/);
    const fine = await verifyBranchAdding(['src/test/fixtures/a.png', 'shots/b.png'], ['shots']);
    assert.strictEqual(fine.checks.find((c) => c.name === 'media')?.ok, true);
  });
});
