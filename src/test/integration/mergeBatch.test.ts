import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { BatchDeps, MergeBatch } from '../../dispatch/mergeBatch';
import { QueueBackend } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace, vscodeTestCacheDir } from '../../dispatch/verifyWorkspace';

/** The scratch repo: `main` with a local bare `origin`; bead branches live in .beads/worktrees like the launcher's. */
let root: string;
let repo: string;
let origin: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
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

function commitIn(cwd: string, file: string, content = file): string {
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `add ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** A bead branch with one commit, pushed, in its own worktree; returns the worktree path. */
function makeBead(id: string, file: string, content = file): string {
  const wt = path.join(repo, '.beads', 'worktrees', id);
  git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
  commitIn(wt, file, content);
  git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
  return wt;
}

/** A commit landed on origin's main directly (a clone pushed straight there), local `repo`'s main left behind. */
function advanceOrigin(file: string, content = file): string {
  const side = fs.mkdtempSync(path.join(root, 'side-'));
  git(root, 'clone', '-q', origin, side);
  git(side, 'config', 'user.name', 'T');
  git(side, 'config', 'user.email', 't@example.com');
  git(side, 'config', 'commit.gpgsign', 'false');
  const sha = commitIn(side, file, content);
  git(side, 'push', '-q', 'origin', 'main');
  return sha;
}

function bead(id: string, wt: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `Title of ${id}`,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: '1. it works',
    labels: ['dispatch-merging'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: `Summary of ${id}`,
      ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]),
      git_branch: `bead/${id}`,
      git_worktree_path: wt,
    },
    ...over,
  };
}

/** An in-memory bd. */
function memoryBackend(issues: Issue[], calls: string[] = []): QueueBackend & { all: Map<string, Issue> } {
  const all = new Map(issues.map((i) => [i.id, structuredClone(i)]));
  const get = (id: string) => all.get(id) as Issue;
  return {
    all,
    async show(id) {
      return structuredClone(get(id));
    },
    async addLabel(id, l) {
      calls.push(`+${l} ${id}`);
      get(id).labels = [...(get(id).labels ?? []), l];
    },
    async removeLabel(id, l) {
      calls.push(`-${l} ${id}`);
      get(id).labels = (get(id).labels ?? []).filter((x) => x !== l);
    },
    async relabel(id, add, remove) {
      calls.push(`relabel +${add} -${remove.join(' -')} ${id}`);
      get(id).labels = [...(get(id).labels ?? []).filter((x) => x !== add && !remove.includes(x)), add];
    },
    async setMetadata(id, k, v) {
      calls.push(`meta ${k} ${id}`);
      get(id).metadata = { ...get(id).metadata, [k]: v };
    },
    async close(id, reason) {
      calls.push(`close ${id}`);
      get(id).status = 'closed';
      get(id).notes = reason;
    },
  };
}

/**
 * A command that appends one line to `counter` every time it runs, and exits 0 unless
 * `failMarker` exists in the staging checkout. Single-quoted inside the `-e` script (never
 * double-quoted) so it survives being embedded in the outer double-quoted shell argument on
 * Windows; `counter`'s path is normalized to forward slashes for the same reason.
 */
function countingCommand(counter: string, failMarker?: string): string {
  const c = counter.replace(/\\/g, '/');
  const body = failMarker
    ? `const fs=require('fs');fs.appendFileSync('${c}','x\\n');process.exit(fs.existsSync('${failMarker}')?1:0)`
    : `require('fs').appendFileSync('${c}','x\\n')`;
  return `node -e "${body}"`;
}

function invocations(counter: string): number {
  return fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').split('\n').filter(Boolean).length : 0;
}

/** A command that writes its own `BW_VSCODE_TEST_CACHE` to `outFile` (bw-ndws). */
function envCaptureCommand(outFile: string): string {
  const o = outFile.replace(/\\/g, '/');
  return `node -e "require('fs').writeFileSync('${o}', process.env.BW_VSCODE_TEST_CACHE || '')"`;
}

function batchFor(deps: Partial<BatchDeps> & { backend: QueueBackend }): MergeBatch {
  return new MergeBatch({
    repo,
    workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
    commands: [],
    ...deps,
  });
}

suite('MergeBatch (scratch repo + local bare origin, bw-bqxx)', function () {
  this.timeout(120000); // real git and real check commands per batch attempt, each now also fetching origin (bw-vwgq.1)

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-batch-test-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    commitIn(repo, 'root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  });
  teardown(() => removeTree(root));

  test('AC1: several queued beads are checked together — the command runs once, not once per bead, and main advances only on pass', async () => {
    const counter = path.join(root, 'counter.txt');
    const wtA = makeBead('bw-a', 'a.txt');
    const wtB = makeBead('bw-b', 'b.txt');
    const wtC = makeBead('bw-c', 'c.txt');
    const backend = memoryBackend([bead('bw-a', wtA), bead('bw-b', wtB), bead('bw-c', wtC)]);
    const before = git(repo, 'rev-parse', 'main');

    const out = await batchFor({ backend, commands: [countingCommand(counter)] }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind).sort(), ['merged', 'merged', 'merged']);
    assert.strictEqual(invocations(counter), 1, 'the build/test command ran once for the whole batch, not once per bead');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'HEAD'), '4', 'root + one squash commit per bead');
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), before);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), 'pushed');
    for (const id of ['bw-a', 'bw-b', 'bw-c']) {
      const b = backend.all.get(id) as Issue;
      assert.strictEqual(b.status, 'closed', `${id} closed`);
      assert.deepStrictEqual(b.labels, [], `${id} labels cleared`);
      assert.ok(typeof b.metadata?.[META_MERGED_COMMIT] === 'string' && b.metadata[META_MERGED_COMMIT] !== '', `${id} has a merged_commit`);
      assert.ok(!fs.existsSync(path.join(repo, '.beads', 'worktrees', id)), `${id} worktree removed`);
    }
    for (const f of ['a.txt', 'b.txt', 'c.txt']) {
      assert.ok(fs.existsSync(path.join(repo, f)), `${f} landed on main`);
    }
  });

  test('bw-ndws: the batch check command runs with BW_VSCODE_TEST_CACHE set to the same persistent cache gitVerifyWorkspace uses', async () => {
    const envFile = path.join(root, 'env.txt');
    const wtA = makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wtA)]);

    const out = await batchFor({ backend, commands: [envCaptureCommand(envFile)] }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), vscodeTestCacheDir());
  });

  test('bw-eawb: mergeQueue batch check commands run tagged source "queue" with every bead in the batch', async () => {
    const envFile = path.join(root, 'tag.txt').replace(/\\/g, '/');
    const backend = memoryBackend([bead('bw-a', makeBead('bw-a', 'a.txt')), bead('bw-b', makeBead('bw-b', 'b.txt'))]);
    const capture = `node -e "require('fs').writeFileSync('${envFile}', process.env.BW_RUN_SOURCE + ' ' + process.env.BW_RUN_BEADS)"`;

    const out = await batchFor({ backend, commands: [capture] }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), 'queue bw-a,bw-b');
  });

  test('AC2: bisection isolates the one failing bead among several; the rest merge', async () => {
    const counter = path.join(root, 'counter.txt');
    const ids = ['bw-a', 'bw-b', 'bw-c', 'bw-d', 'bw-e', 'bw-f', 'bw-g', 'bw-h']; // 8, so the batching payoff (2*log2(n)+1=7 checks) actually beats one-per-bead (8)
    const worktrees = new Map(ids.map((id) => [id, id === 'bw-d' ? makeBead(id, 'bad.txt') : makeBead(id, `${id}.txt`)]));
    const backend = memoryBackend(ids.map((id) => bead(id, worktrees.get(id) as string)));

    const out = await batchFor({ backend, commands: [countingCommand(counter, 'bad.txt')] }).process([...backend.all.values()]);

    const byId = new Map(out.map((o) => [o.id, o]));
    assert.strictEqual(byId.get('bw-d')?.kind, 'stuck', 'the one bad bead is stuck, not merged');
    for (const id of ids.filter((x) => x !== 'bw-d')) {
      assert.strictEqual(byId.get(id)?.kind, 'merged', `${id} still merges despite bw-d failing`);
      assert.strictEqual((backend.all.get(id) as Issue).status, 'closed');
    }
    const bad = backend.all.get('bw-d') as Issue;
    assert.strictEqual(bad.status, 'in_progress', 'the bad bead stays open, not closed');
    assert.deepStrictEqual(bad.labels, ['dispatch-failed']);
    assert.match(String(bad.metadata?.failure_reason), /batch check failed/);
    assert.ok(fs.existsSync(worktrees.get('bw-d') as string), 'the bad bead keeps its worktree');
    assert.ok(!fs.existsSync(path.join(repo, '.beads', 'worktrees', 'bw-a')), 'bw-a worktree removed');
    for (const id of ids.filter((x) => x !== 'bw-d')) {
      assert.ok(fs.existsSync(path.join(repo, `${id}.txt`)), `${id}.txt landed on main`);
    }
    assert.ok(!fs.existsSync(path.join(repo, 'bad.txt')), 'the bad bead did not land');
    assert.ok(invocations(counter) > 1 && invocations(counter) < ids.length, 'bisection ran more than one but fewer than one-per-bead checks');
  });

  test('a bead that fails its cheap per-bead checks is excluded before the batch runs, without blocking the others', async () => {
    const counter = path.join(root, 'counter.txt');
    const wtA = makeBead('bw-a', 'a.txt');
    const wtBad = makeBead('bw-x', 'x.txt');
    const backend = memoryBackend([bead('bw-a', wtA), bead('bw-x', wtBad, { metadata: { outcome: 'blocked', summary: 'gave up' } })]);

    const out = await batchFor({ backend, commands: [countingCommand(counter)] }).process([...backend.all.values()]);

    const byId = new Map(out.map((o) => [o.id, o]));
    assert.strictEqual(byId.get('bw-x')?.kind, 'stuck');
    assert.strictEqual(byId.get('bw-a')?.kind, 'merged');
    assert.strictEqual(invocations(counter), 1, 'the batch still ran once for the surviving bead');
  });

  test('a bead whose squash conflicts with the rest of the batch is excluded; the non-conflicting beads still land', async () => {
    const counter = path.join(root, 'counter.txt');
    const wtA = makeBead('bw-a', 'shared.txt', 'from a');
    const wtB = makeBead('bw-b', 'shared.txt', 'from b'); // same file, different content: conflicts with bw-a in the batch
    const backend = memoryBackend([bead('bw-a', wtA), bead('bw-b', wtB)]);

    const out = await batchFor({ backend, commands: [countingCommand(counter)] }).process([...backend.all.values()]);

    const kinds = out.map((o) => o.kind).sort();
    assert.deepStrictEqual(kinds, ['merged', 'stuck']);
    const stuckOne = out.find((o) => o.kind === 'stuck');
    assert.match(String((stuckOne as { reason: string }).reason), /conflict/);
  });

  test('beads without dispatch-merging are left alone', async () => {
    const wt = makeBead('bw-n', 'n.txt');
    const backend = memoryBackend([bead('bw-n', wt, { labels: ['dispatch-needs-merge'] })]);
    const out = await batchFor({ backend }).process([...backend.all.values()]);
    assert.deepStrictEqual(out, []);
  });

  test('bw-dath AC1 (batch path): local main behind origin still lands, squashed onto origin\'s tip', async () => {
    const counter = path.join(root, 'counter.txt');
    const wtA = makeBead('bw-a', 'a.txt');
    const before = git(repo, 'rev-parse', 'main');
    const ahead = advanceOrigin('ahead.txt', 'ahead'); // origin moves on without local main
    const backend = memoryBackend([bead('bw-a', wtA)]);

    const out = await batchFor({ backend, commands: [countingCommand(counter)] }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.strictEqual(git(repo, 'rev-parse', 'main^'), ahead, 'squashed onto origin\'s tip, not the stale local main');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), 'pushed');
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), before);
    assert.ok(fs.existsSync(path.join(repo, 'ahead.txt')), 'origin\'s own commit landed too');
    assert.ok(fs.existsSync(path.join(repo, 'a.txt')));
  });

  test('bw-dath AC2 (batch path): a fetch failure stucks every queued bead with a clear reason and touches nothing', async () => {
    const wtA = makeBead('bw-a', 'a.txt');
    const wtB = makeBead('bw-b', 'b.txt');
    const before = git(repo, 'rev-parse', 'main');
    const originBefore = git(origin, 'rev-parse', 'main');
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'no-such-origin.git'));
    const backend = memoryBackend([bead('bw-a', wtA), bead('bw-b', wtB)]);

    const out = await batchFor({ backend }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['stuck', 'stuck']);
    for (const o of out) {
      assert.match(String((o as { reason: string }).reason), /fetch/);
    }
    for (const id of ['bw-a', 'bw-b']) {
      const b = backend.all.get(id) as Issue;
      assert.strictEqual(b.status, 'in_progress', `${id} stays open`);
      assert.ok(fs.existsSync(path.join(repo, '.beads', 'worktrees', id)), `${id} worktree untouched`);
    }
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before, 'local main untouched');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), originBefore, 'origin untouched');
  });

  test('bw-upxw: push succeeds but a dirty tracked file the squash touches refuses the local fast-forward: still merged, with a warning', async () => {
    const wtA = makeBead('bw-a', 'root', 'from bead'); // touches the tracked file 'root', already on main
    const backend = memoryBackend([bead('bw-a', wtA)]);
    fs.writeFileSync(path.join(repo, 'root'), 'local edit'); // uncommitted, in the main checkout

    const out = await batchFor({ backend, commands: ['node -e "process.exit(0)"'] }).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', 'landed, not stuck, although local main could not follow');
    assert.match(String((out[0] as { warning?: string }).warning), /origin is ahead/);
    const pushed = git(origin, 'rev-parse', 'main');
    assert.notStrictEqual(pushed, git(repo, 'rev-parse', 'main'), 'origin moved; local main did not follow');
    const b = backend.all.get('bw-a') as Issue;
    assert.strictEqual(b.status, 'closed');
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], pushed);
    assert.strictEqual(fs.readFileSync(path.join(repo, 'root'), 'utf8'), 'local edit', 'the uncommitted edit was not clobbered');
  });
});
