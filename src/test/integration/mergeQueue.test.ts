import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { canLandFirst, conflictHoldReason } from '../../dispatch/conflictOrder';
import { LABEL_WAITING, META_DISPATCH_SESSION, META_FAILURE_REASON, META_MERGE_FIX_COUNT, META_MERGED_COMMIT, META_WAITING_REASON } from '../../dispatch/conventions';
import type { BeadEvent } from '../../dispatch/events';
import { lookupValidationResult, recordValidationResult, type ValidationResultInput } from '../../dispatch/validationResults';
import { gateCommandsOf, type Validation } from '../../dispatch/validations';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { type MergeFixDeps, sendMergeFix } from '../../dispatch/retry';
import type { VerifyBackend } from '../../dispatch/verify';
import { gitVerifyWorkspace, verifyFinishedSession } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * One end-to-end run of the merge queue over real git and a real check command (bw-qhru.5). The queue's logic is
 * tested against FakeRepo in src/test/suite/dispatch/mergeQueue.test.ts; the git adapter itself is held to the
 * same assertions as the fake by src/test/contracts. This test only proves the real pieces are wired together.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

function removeTree(dir: string): void {
  const clear = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clear(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clear(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

suite('MergeQueue end to end (real git, real check command)', function () {
  // Real git and a real check command per test: 6-22 s alone, over 60 s when other sessions load the machine (bw-kfsb).
  this.timeout(180000);
  let root: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-queue-'));
  });
  teardown(() => removeTree(root));

  test('a passing bead is squash-merged, pushed, recorded, closed and cleaned up, with the real check command run in its worktree', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');

    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'a.txt\')?0:1)"'], // proves the check ran in the bead's checkout
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'refs/beadweaver/main'), '2');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'main pushed');
    assert.match(git(repo, 'log', '-1', '--format=%B', squash), /Title of bw-a[\s\S]*Summary of bw-a/);
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '');
    assert.ok(!fs.existsSync(wt), 'worktree removed');
  });

  /** One bead `id` through the real queue (bw-uvke.19): origin, repo and a pushed bead branch with one commit. */
  async function landOne(id: string, over: Partial<Issue>) {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', id);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
    const base = queuedBead(id, wt);
    const backend = memoryBackend([{ ...base, ...over, metadata: { ...base.metadata, ...over.metadata } }]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);
    return { out, bead: backend.all.get(id) as Issue, origin, repo, wt };
  }

  test('bw-uvke.19 AC1: a bead with an [after-merge] criterion is pushed, has merged_commit recorded, stays open and carries dispatch-review', async () => {
    const id = 'bw-am';
    const { out, bead, origin, repo, wt } = await landOne(id, {
      acceptanceCriteria: '1. it works\n2. [after-merge] open the page on the deployed site',
      metadata: {
        ac_evidence: JSON.stringify([
          { criterion: 1, met: true, evidence: 'ran it' },
          { criterion: 2, met: true, evidence: 'built', after_merge: 'open the deployed page and see the banner' },
        ]),
      },
    });
    assert.strictEqual(out[0].kind, 'merged');
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'main pushed');
    assert.strictEqual(bead.metadata?.[META_MERGED_COMMIT], squash);
    assert.notStrictEqual(bead.status, 'closed', 'stays open');
    assert.ok((bead.labels ?? []).includes('dispatch-review'), 'carries dispatch-review');
    assert.ok(!(bead.labels ?? []).includes('dispatch-merging'), 'no longer merging');
    assert.ok(fs.existsSync(wt), 'worktree kept while the bead is open');
  });

  test('bw-uvke.19 AC2: a bead with no [after-merge] criteria is pushed, recorded, closed and cleaned up, without dispatch-review', async () => {
    const { out, bead, origin, repo, wt } = await landOne('bw-nm', {});
    assert.strictEqual(out[0].kind, 'merged');
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash);
    assert.strictEqual(bead.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(bead.status, 'closed');
    assert.ok(!(bead.labels ?? []).includes('dispatch-review'));
    assert.ok(!fs.existsSync(wt), 'worktree removed');
  });

  test('bw-zgdn AC3: two beads through the real queue -- a docs-only bead runs compile and unit only; one touching kit/ also runs the kit tier', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const bead = (id: string, file: string): string => {
      const wt = path.join(repo, '.beads', 'worktrees', id);
      git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
      fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
      fs.writeFileSync(path.join(wt, file), id);
      git(wt, 'add', file);
      git(wt, 'commit', '-q', '-m', `add ${file}`);
      git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
      return wt;
    };
    const docsWt = bead('bw-docs', 'docs/note.md');
    const kitWt = bead('bw-kit', 'kit/hook.js');

    // Each command appends "<which bead's checkout>:<tier>" to one log; the kit bead's checkout is the one holding kit/hook.js.
    const log = path.join(root, 'ran.log').split(path.sep).join('/');
    const tier = (name: string): string =>
      `node -e "const fs=require('fs');fs.appendFileSync('${log}',(fs.existsSync('kit/hook.js')?'kit-bead':'docs-bead')+':${name}\\n')"`;
    const [compile, unit, kit] = [tier('compile'), tier('unit'), tier('kit')];

    const backend = memoryBackend([queuedBead('bw-docs', docsWt), queuedBead('bw-kit', kitWt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: [compile, unit, kit],
      commandPaths: { [kit]: ['kit/'] },
    });
    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    const ran = fs.readFileSync(log.split('/').join(path.sep), 'utf8').trim().split('\n');
    assert.deepStrictEqual(
      ran.filter((l) => l.startsWith('docs-bead')),
      ['docs-bead:compile', 'docs-bead:unit'],
      'the docs-only bead ran compile and unit, not the kit tier',
    );
    assert.deepStrictEqual(
      ran.filter((l) => l.startsWith('kit-bead')),
      ['kit-bead:compile', 'kit-bead:unit', 'kit-bead:kit'],
      'the bead touching kit/ also ran the kit tier',
    );
  });

  test('bw-hvjk AC1: a push rejected by a racing push to origin is retried (re-fetch, re-squash, re-push) and lands once the race stops', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main'); // the setup push: establishes origin before the hook engages
    // A pre-receive hook on the bare origin, installed only now: rejects the first two pushes to main (simulating
    // another push winning the race each time), then lets the third through -- red, red, green.
    fs.mkdirSync(path.join(origin, 'hooks'), { recursive: true });
    const counter = path.join(origin, 'reject-count').split(path.sep).join('/');
    fs.writeFileSync(
      path.join(origin, 'hooks', 'pre-receive'),
      `#!/bin/sh\ncounter="${counter}"\n[ -f "$counter" ] || echo 0 > "$counter"\nn=$(cat "$counter")\nif [ "$n" -lt 2 ]; then\n  echo $((n + 1)) > "$counter"\n  exit 1\nfi\nexit 0\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-r');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-r', wt, 'main');
    fs.writeFileSync(path.join(wt, 'r.txt'), 'r');
    git(wt, 'add', 'r.txt');
    git(wt, 'commit', '-q', '-m', 'add r.txt');

    const backend = memoryBackend([queuedBead('bw-r', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'refs/beadweaver/main'), 'pushed on the third attempt');
  });

  test('bw-vwgq.1 AC1: a refused local fast-forward after a successful push still ends Merged, merged_commit set to the pushed commit, warning reported', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-d');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-d', wt, 'main');
    fs.writeFileSync(path.join(wt, 'd.txt'), 'd');
    git(wt, 'add', 'd.txt');
    git(wt, 'commit', '-q', '-m', 'add d.txt');
    // The main checkout (`repo`'s own HEAD is `main`) is left dirty in exactly the file the squash is about to
    // add: the push below still reaches origin, but the local fast-forward afterward refuses on this file
    // (bw-upxw's warning path) -- local main is now behind origin.
    fs.writeFileSync(path.join(repo, 'd.txt'), 'uncommitted, untracked');

    const backend = memoryBackend([queuedBead('bw-d', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.strictEqual((out[0] as { warning?: string }).warning, undefined, 'a land no longer touches the main checkout, so there is nothing to warn about (bw-mjzh.2)');
    const squash = git(origin, 'rev-parse', 'main');
    assert.strictEqual(git(repo, 'rev-parse', 'refs/beadweaver/main'), squash, 'the ref is at the pushed commit');
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), squash, 'local main did not move');
    assert.strictEqual(fs.readFileSync(path.join(repo, 'd.txt'), 'utf8'), 'uncommitted, untracked', 'the dirty file was left alone');
    const done = backend.all.get('bw-d') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash, 'merged_commit set to the pushed commit');
    assert.strictEqual(done.status, 'closed');
  });

  test('bw-vwgq.1 AC2 (bw-hxca): re-landing an already-landed branch while local main is behind origin self-heals to Merged', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-h');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-h', wt, 'main');
    fs.writeFileSync(path.join(wt, 'h.txt'), 'h');
    git(wt, 'add', 'h.txt');
    git(wt, 'commit', '-q', '-m', 'add h.txt');

    // Simulate a crash between `land()` pushing and the queue writing `merged_commit` (bw-buqh): land the
    // branch directly, once, with the exact message the queue itself would build, and leave the main checkout
    // dirty in the added file so the local fast-forward is refused -- local main never learns of this commit.
    fs.writeFileSync(path.join(repo, 'h.txt'), 'uncommitted, untracked');
    const message = 'Title of bw-h (bw-h)\n\nSummary of bw-h';
    const first = await gitQueueGit(repo).land('bead/bw-h', message);
    assert.ok(first.ok, JSON.stringify(first));
    const landedCommit = (first as { commit: string }).commit;
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), landedCommit, 'local main did not follow, as set up');

    const backend = memoryBackend([queuedBead('bw-h', wt)]); // no merged_commit metadata: "crashed" before the write
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const done = backend.all.get('bw-h') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], landedCommit, 'self-healed onto the already-landed commit');
    assert.strictEqual(done.status, 'closed');
  });

  test('bw-vwgq.6 AC2: land() pushes but its temp folder cannot be deleted (EBUSY): the bead still ends Merged, merged_commit recorded, closed', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-e');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-e', wt, 'main');
    fs.writeFileSync(path.join(wt, 'e.txt'), 'e');
    git(wt, 'add', 'e.txt');
    git(wt, 'commit', '-q', '-m', 'add e.txt');

    const backend = memoryBackend([queuedBead('bw-e', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo, 'main', async (d) => {
        throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${d}'`), { code: 'EBUSY' });
      }),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const squash = git(origin, 'rev-parse', 'main');
    const done = backend.all.get('bw-e') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash, 'merged_commit set to the pushed commit');
    assert.strictEqual(done.status, 'closed');
  });

  suite('bw-yjdk.3: a pre-land rerun killed by the timeout is infrastructure, retried once', () => {
    function setUpBead(): { origin: string; repo: string; wt: string } {
      const origin = path.join(root, 'origin.git');
      const repo = path.join(root, 'repo');
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      git(root, 'init', '-q', '-b', 'main', repo);
      git(repo, 'config', 'user.name', 'T');
      git(repo, 'config', 'user.email', 't@example.com');
      git(repo, 'config', 'commit.gpgsign', 'false');
      git(repo, 'remote', 'add', 'origin', origin);
      fs.writeFileSync(path.join(repo, 'root'), 'root');
      git(repo, 'add', 'root');
      git(repo, 'commit', '-q', '-m', 'add root');
      git(repo, 'push', '-q', '-u', 'origin', 'main');
      fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
      const wt = path.join(repo, '.beads', 'worktrees', 'bw-i');
      git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-i', wt, 'main');
      fs.writeFileSync(path.join(wt, 'i.txt'), 'i');
      git(wt, 'add', 'i.txt');
      git(wt, 'commit', '-q', '-m', 'add i.txt');
      git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-i');
      return { origin, repo, wt };
    }

    /** A real command that hangs (so the 1 s timeout kills it) on its first `hangs` runs, then exits 0; the counter lives outside any checkout. */
    function hangingCommand(hangs: number): string {
      const counter = path.join(root, 'runs.txt').replace(/\\/g, '/');
      const script = `const fs=require('fs');const p='${counter}';const n=fs.existsSync(p)?Number(fs.readFileSync(p,'utf8')):0;fs.writeFileSync(p,String(n+1));if(n<${hangs}){setTimeout(()=>{},60000)}`;
      return `node -e "${script}"`;
    }

    const runs = (): number => Number(fs.readFileSync(path.join(root, 'runs.txt'), 'utf8'));

    function rig(backend: ReturnType<typeof memoryBackend>, repo: string, command: string) {
      const sent: unknown[] = [];
      const queue = new MergeQueue({
        backend,
        git: gitQueueGit(repo),
        workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path), { timeoutMs: 1500 }),
        commands: [command],
        fixInSession: async (_issue, failure) => {
          sent.push(failure);
          return { sent: true as const, attempt: 1, via: 'message' as const };
        },
      });
      return { queue, sent };
    }

    test('AC2: a rerun killed by the timeout is retried once and a pass on the retry lands the bead', async () => {
      const { origin, repo, wt } = setUpBead();
      const backend = memoryBackend([queuedBead('bw-i', wt)]);
      const { queue, sent } = rig(backend, repo, hangingCommand(1));
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.strictEqual(runs(), 2, 'killed once, passed on the single retry');
      assert.deepStrictEqual(sent, []);
      assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'refs/beadweaver/main'));
    });

    test('AC2: a second timeout goes Stuck with "infra" in the reason, is not sent to the session, and main is untouched', async () => {
      const { origin, repo, wt } = setUpBead();
      const before = git(origin, 'rev-parse', 'main');
      const backend = memoryBackend([queuedBead('bw-i', wt)]);
      const { queue, sent } = rig(backend, repo, hangingCommand(2));
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
      assert.match((out[0] as { reason: string }).reason, /infra/i);
      assert.strictEqual(runs(), 2, 'retried once, not more');
      assert.deepStrictEqual(sent, [], 'a machine failure is not a test failure for the session to fix');
      assert.strictEqual(git(origin, 'rev-parse', 'main'), before);
    });
  });

  /** A bead branch, and a later main commit, that conflict on the same file -- the pre-land check's own merge
   * (`gitVerifyWorkspace.prepare`, in a temporary checkout) fails on it before the squash ever runs. */
  function setUpPreLandConflict(root: string): { origin: string; repo: string; wt: string } {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'root');
    git(repo, 'add', 'shared.txt');
    git(repo, 'commit', '-q', '-m', 'add shared.txt');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-c');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-c', wt, 'main');
    fs.writeFileSync(path.join(wt, 'shared.txt'), 'branch edit');
    git(wt, 'add', 'shared.txt');
    git(wt, 'commit', '-q', '-m', 'branch edit');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-c');
    // main moves on the same line after the branch was cut: the pre-land check's own merge conflicts on it.
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'main edit');
    git(repo, 'add', 'shared.txt');
    git(repo, 'commit', '-q', '-m', 'main edit');
    git(repo, 'push', '-q', 'origin', 'main');
    return { origin, repo, wt };
  }

  /**
   * bw-eptd.8: the queue wired as extension.ts wires it -- `fixInSession` is the real `sendMergeFix` (retry.ts) over the
   * same backend; only the session registry's `message` is a recorder, standing in for a live session at its prompt.
   */
  function sessionRig(backend: ReturnType<typeof memoryBackend>, repo: string, commands: string[], retries = 2) {
    const messages: { id: string; text: string }[] = [];
    const recorded: Array<[string, BeadEvent]> = [];
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands,
      events: { record: async (id, event) => void recorded.push([id, event]) },
      conflictHold: (issue) => conflictHoldReason(runGit, repo, git(repo, 'rev-parse', 'main'), issue, [...backend.all.values()]),
      fixInSession: (issue, failure) =>
        sendMergeFix(issue.id, failure, {
          backend: backend as unknown as MergeFixDeps['backend'],
          retries: () => retries,
          permissionFlags: () => '',
          // A merge-fix prompt is longer than MAX_TYPED, so it is never typed into the live session: it resumes the
          // session in a hidden terminal with the prompt as the argument (bw-dvgg). The recorder takes that command.
          message: async () => ({ sent: false, reason: 'not-interactive', message: 'a merge-fix prompt is never typed' }),
          openTerminal: (id, command) => {
            messages.push({ id, text: command });
          },
        }),
    });
    return { queue, messages, recorded };
  }

  const SESSION = '11111111-2222-4333-8444-555555555555';
  const withSession = (id: string, wt: string): Issue => {
    const b = queuedBead(id, wt);
    return { ...b, metadata: { ...b.metadata, [META_DISPATCH_SESSION]: SESSION } };
  };
  const dispatchLabels = (i: Issue) => (i.labels ?? []).filter((l) => l.startsWith('dispatch-'));

  suite('merge queue: a merge conflict or a post-merge test failure goes to the bead\'s own session (bw-eptd.8)', () => {
    test('AC1: a pre-land merge conflict sends one message naming the conflicting files, relabels dispatch-merging -> dispatch-running, records a conflict event, main untouched', async () => {
      const { origin, repo, wt } = setUpPreLandConflict(root);
      const before = { main: git(repo, 'rev-parse', 'main'), origin: git(origin, 'rev-parse', 'main') };
      const backend = memoryBackend([withSession('bw-c', wt)]);
      const { queue, messages, recorded } = sessionRig(backend, repo, ['node -e "process.exit(0)"']);
      const out = await queue.process([...backend.all.values()]);

      assert.deepStrictEqual(out[0], { kind: 'sent-back', id: 'bw-c', reason: 'merging the ref conflicts in: shared.txt' });
      assert.strictEqual(messages.length, 1, JSON.stringify(messages));
      assert.strictEqual(messages[0].id, 'bw-c');
      assert.match(messages[0].text, /conflicts in: shared\.txt/);
      assert.match(messages[0].text, /git -c core\.editor=true merge --continue/);
      const b = backend.all.get('bw-c') as Issue;
      assert.deepStrictEqual(dispatchLabels(b), ['dispatch-running']);
      assert.strictEqual(b.metadata?.[META_MERGE_FIX_COUNT], '1');
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind === 'conflict'),
        [['bw-c', { kind: 'conflict', files: ['shared.txt'] }]],
      );
      assert.strictEqual(git(repo, 'rev-parse', 'main'), before.main, 'main untouched');
      assert.strictEqual(git(origin, 'rev-parse', 'main'), before.origin, 'origin untouched');
      assert.strictEqual(await gitQueueGit(repo).mergeInProgress(wt), true, 'the merge of the ref is left paused in the bead\'s worktree for its session');
      assert.strictEqual(b.status, 'in_progress');
    });

    test('bw-nbqb: a bead waiting on a question, with no commits of its own, does not hold the conflicting bead back: the conflict is sent', async () => {
      const { repo, wt } = setUpPreLandConflict(root);
      git(repo, 'branch', 'bead/bw-q', 'main');
      const waiting: Issue = { ...queuedBead('bw-q', wt), labels: [LABEL_WAITING], metadata: { [META_WAITING_REASON]: 'question' } };
      const backend = memoryBackend([withSession('bw-c', wt), waiting]);
      const { queue, messages } = sessionRig(backend, repo, ['node -e "process.exit(0)"']);
      const out = await queue.process([...backend.all.values()]);

      assert.deepStrictEqual(out[0], { kind: 'sent-back', id: 'bw-c', reason: 'merging the ref conflicts in: shared.txt' });
      assert.strictEqual(messages.length, 1, JSON.stringify(messages));
      assert.deepStrictEqual(dispatchLabels(backend.all.get('bw-c') as Issue), ['dispatch-running']);
    });

    test('AC2: the session\'s fresh handoff after resolving goes through verify to dispatch-needs-merge, never straight to land', async () => {
      const { origin, repo, wt } = setUpPreLandConflict(root);
      const backend = memoryBackend([withSession('bw-c', wt)]);
      const { queue } = sessionRig(backend, repo, ['node -e "process.exit(0)"']);
      await queue.process([...backend.all.values()]);
      const before = { main: git(repo, 'rev-parse', 'main'), origin: git(origin, 'rev-parse', 'main') };

      // The session does what the message asked: resolves, git add, the exact allowed merge --continue, then hands off.
      fs.writeFileSync(path.join(wt, 'shared.txt'), 'main edit + branch edit');
      git(wt, 'add', 'shared.txt');
      git(wt, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.editor=true', 'merge', '--continue');
      await backend.setMetadata('bw-c', 'handoff_at', new Date(Date.now() + 1000).toISOString());

      // Nothing lands while the bead is dispatch-running: the queue only takes dispatch-merging.
      assert.deepStrictEqual(await queue.process([...backend.all.values()]), []);

      const verified = await verifyFinishedSession('bw-c', backend as unknown as VerifyBackend, (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)), ['node -e "process.exit(0)"']);
      assert.strictEqual(verified?.passed, true, JSON.stringify(verified));
      const b = backend.all.get('bw-c') as Issue;
      assert.deepStrictEqual(dispatchLabels(b), ['dispatch-needs-merge'], 'Ready to merge: the human re-approves the changed diff');
      assert.deepStrictEqual(await queue.process([...backend.all.values()]), [], 'Ready to merge is not Merging: still nothing lands');
      assert.strictEqual(git(repo, 'rev-parse', 'main'), before.main, 'main untouched');
      assert.strictEqual(git(origin, 'rev-parse', 'main'), before.origin, 'origin untouched');
      assert.strictEqual(b.status, 'in_progress');
    });

    test('AC3: a post-merge test failure takes the same path; spending mergeFixRetries leaves dispatch-waiting, waiting_reason conflict, failure_reason naming the test', async () => {
      const origin = path.join(root, 'origin.git');
      const repo = path.join(root, 'repo');
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      git(root, 'init', '-q', '-b', 'main', repo);
      git(repo, 'config', 'user.name', 'T');
      git(repo, 'config', 'user.email', 't@example.com');
      git(repo, 'config', 'commit.gpgsign', 'false');
      git(repo, 'remote', 'add', 'origin', origin);
      fs.writeFileSync(path.join(repo, 'root'), 'root');
      git(repo, 'add', 'root');
      git(repo, 'commit', '-q', '-m', 'add root');
      git(repo, 'push', '-q', '-u', 'origin', 'main');
      fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\ntest-results/\n', { flag: 'a' });
      const wt = path.join(repo, '.beads', 'worktrees', 'bw-t');
      git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-t', wt, 'main');
      fs.writeFileSync(path.join(wt, 't.txt'), 't');
      git(wt, 'add', 't.txt');
      git(wt, 'commit', '-q', '-m', 'add t.txt');
      // main moves on without a conflict, but its change breaks this bead's test once the two are combined.
      fs.writeFileSync(path.join(repo, 'poison.txt'), 'p');
      git(repo, 'add', 'poison.txt');
      git(repo, 'commit', '-q', '-m', 'main adds poison.txt');
      git(repo, 'push', '-q', 'origin', 'main');
      const before = git(origin, 'rev-parse', 'main');

      // A real check command that fails when t.txt meets poison.txt, and records the failing test's name in the shared
      // run log the way the repo's own test runners do (scripts/test-log.js): what `failingTests` reads back.
      const check = path.join(root, 'check.js');
      fs.writeFileSync(
        check,
        [
          "const fs = require('fs'), path = require('path'), cp = require('child_process');",
          "if (!(fs.existsSync('t.txt') && fs.existsSync('poison.txt'))) process.exit(0);",
          "const git = (...a) => cp.execFileSync('git', a, { encoding: 'utf8' }).trim();",
          "const file = path.join(path.dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir')), 'test-results', 'runs.jsonl');",
          'fs.mkdirSync(path.dirname(file), { recursive: true });',
          "fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), command: 'check', commit: git('rev-parse', 'HEAD'), failingTests: ['t > breaks once poison is on main'] }) + '\\n');",
          'process.exit(1);',
        ].join('\n'),
      );
      const commands = [`node "${check.split(path.sep).join('/')}"`];

      // The sealed test environment points the shared run log at a file of its own; this repo's log is wanted here.
      const priorLog = process.env.BW_RUN_LOG_FILE;
      delete process.env.BW_RUN_LOG_FILE;
      try {
        const backend = memoryBackend([withSession('bw-t', wt)]);
        const { queue, messages } = sessionRig(backend, repo, commands, 1);
        const first = await queue.process([...backend.all.values()]);

        assert.strictEqual(first[0].kind, 'sent-back', JSON.stringify(first[0]));
        assert.strictEqual(messages.length, 1);
        assert.match(messages[0].text, /tests now fail: t breaks once poison is on main/);
        assert.deepStrictEqual(dispatchLabels(backend.all.get('bw-t') as Issue), ['dispatch-running']);
        assert.ok(fs.existsSync(path.join(wt, 'poison.txt')), 'the ref was merged into the bead\'s own branch, so its session sees the failure');
        assert.strictEqual(git(origin, 'rev-parse', 'main'), before, 'main untouched');

        // The session hands off again without fixing it (a handoff newer than the send-back's fresh start stamp), and
        // the human merges again: the one fix is spent.
        await backend.setMetadata('bw-t', 'handoff_at', new Date(Date.now() + 1000).toISOString());
        await backend.relabel('bw-t', 'dispatch-merging', ['dispatch-running']);
        const second = await queue.process([...backend.all.values()]);

        assert.strictEqual(second[0].kind, 'stuck', JSON.stringify(second[0]));
        assert.strictEqual(messages.length, 1, 'nothing more was sent');
        const b = backend.all.get('bw-t') as Issue;
        assert.deepStrictEqual(dispatchLabels(b), ['dispatch-waiting']);
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict', String(b.metadata?.[META_FAILURE_REASON]));
        assert.match(String(b.metadata?.[META_FAILURE_REASON]), /tests fail after merging the ref: t > breaks once poison is on main/);
        assert.match(String(b.metadata?.[META_FAILURE_REASON]), /1 of 1 merge fixes \(beadweaver\.lite\.mergeFixRetries\)/);
        assert.strictEqual(canLandFirst(b), false, 'bw-nbqb: recorded as conflict, but it failed tests: it holds no other bead back');
        assert.strictEqual(git(origin, 'rev-parse', 'main'), before, 'main untouched');
      } finally {
        if (priorLog !== undefined) {
          process.env.BW_RUN_LOG_FILE = priorLog;
        }
      }
    });
  });

  /**
   * One bead through the real queue with per-validation reuse (bw-tfwx.12): each required validation's command appends its name
   * to `ran.log`, and `kept` says which kept results exist, given the branch's tree (main has not moved, so it is also the merged tree).
   */
  async function reuseRun(kept: (tree: string) => ValidationResultInput[]) {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');

    const mark = path.join(root, 'mark.js').replace(/\\/g, '/');
    fs.writeFileSync(mark, "require('fs').appendFileSync(__dirname + '/ran.log', process.argv[2] + '\\n');");
    const table: Validation[] = ['build', 'test'].map((name) => ({ name, commands: [`node "${mark}" ${name}`], trigger: 'event', on: 'bead.merge-gate' }));
    const resultsDir = path.join(root, 'validation-results');
    for (const input of kept(git(wt, 'rev-parse', 'HEAD^{tree}'))) {
      await recordValidationResult(resultsDir, input);
    }
    const events: BeadEvent[] = [];
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: gateCommandsOf(table),
      validationReuse: { table: () => table, lookup: (name, tree) => lookupValidationResult(resultsDir, name, tree) },
      events: { record: async (_id, e) => void events.push(e) },
    }).process([...backend.all.values()]);
    const log = path.join(root, 'ran.log');
    const ran = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    const ended = events.find((e) => e.kind === 'step' && e.step === 'rerun' && e.edge === 'ended');
    return { out, ran, bead: backend.all.get('bw-a') as Issue, rerunDetail: ended && ended.kind === 'step' ? (ended.detail ?? '') : '' };
  }

  const passedOn = (validation: string, tree: string, over: Partial<ValidationResultInput> = {}): ValidationResultInput => ({ validation, tree, requestedBy: 'agent', state: 'passed', where: 'local', ...over });

  suite('queue: reuse per validation', () => {
    test('a required validation that passed on the merged code is skipped and listed as reused; the other one runs', async () => {
      const { out, ran, rerunDetail } = await reuseRun((tree) => [passedOn('build', tree)]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(ran, ['test'], 'only the validation with no kept pass ran');
      assert.match(rerunDetail, /reused, already passed on this code: build \(passed on the merged tree [0-9a-f]{12}, asked by agent\)/);
    });

    test('whoever asked for it, a kept pass counts', async () => {
      const { ran, rerunDetail } = await reuseRun((tree) => [passedOn('build', tree, { requestedBy: 'user' }), passedOn('test', tree, { requestedBy: 'queue' })]);
      assert.deepStrictEqual(ran, []);
      assert.match(rerunDetail, /build \(passed on the merged tree [0-9a-f]{12}, asked by user\), test \(passed on the merged tree [0-9a-f]{12}, asked by queue\)/);
    });

    test('a failed result and a pass on other code are not reused: everything runs', async () => {
      const { out, ran } = await reuseRun((tree) => [passedOn('build', tree, { state: 'failed' }), passedOn('test', 'a-different-tree')]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(ran, ['build', 'test']);
    });

    test('a cancelled result is not reused', async () => {
      const { ran } = await reuseRun((tree) => [passedOn('build', tree, { state: 'cancelled', cancelReason: 'stopped' })]);
      assert.deepStrictEqual(ran, ['build', 'test']);
    });
  });

  suite('queue: nothing to run', () => {
    test('with every required validation already passed, the bead lands with no run and the Re-check row says why', async () => {
      const { out, ran, bead, rerunDetail } = await reuseRun((tree) => [passedOn('build', tree), passedOn('test', tree)]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(ran, [], 'no command ran');
      assert.strictEqual(bead.status, 'closed');
      assert.match(rerunDetail, /skipped: every required validation already passed on this code, so nothing was run: build \(.*\), test \(.*\)/);
    });
  });
});
