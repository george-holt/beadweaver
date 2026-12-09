import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_MERGED_COMMIT, META_PR_BRANCH, META_PR_URL } from '../../../dispatch/conventions';
import { MergeQueue, QueueBackend } from '../../../dispatch/mergeQueue';
import { type CommandRun, ghPrHost, isGitHubUrl, type PrHost, prBody, stripBeadIds, uniqueBranch } from '../../../dispatch/prLanding';
import { FakeRepo } from '../../fakes/fakeRepo';
import { memoryBackend, queuedBead as bead } from '../../fakes/memoryBackend';

/**
 * Stealth lands by pull request (bw-dfsv.6): the queue pushes one neutrally named branch and opens a PR through `gh`
 * (shimmed here), and never pushes main. FakeRepo stands in for git and origin; its contract with real git is held by
 * src/test/contracts, and src/test/integration/stealthLand.test.ts runs the real thing.
 */
interface ShimHost extends PrHost {
  creates: { branch: string; base: string; title: string; body: string }[];
  /** Makes the next `create` fail: before the PR exists, or after the host made it (the process died before the url was recorded). */
  failNextCreate?: 'before' | 'after';
}

function shimHost(): ShimHost {
  const prs = new Map<string, string>();
  const host: ShimHost = {
    creates: [],
    preflight: async () => ({ ok: true }),
    find: async (branch) => prs.get(branch),
    state: async () => ({ state: 'OPEN' }),
    create: async (args) => {
      host.creates.push(args);
      if (host.failNextCreate === 'before') {
        host.failNextCreate = undefined;
        throw new Error('gh pr create failed: network');
      }
      const url = `https://github.com/example/repo/pull/${prs.size + 1}`;
      prs.set(args.branch, url);
      if (host.failNextCreate === 'after') {
        host.failNextCreate = undefined;
        throw new Error('gh pr create failed: killed after the PR was made');
      }
      return url;
    },
  };
  return host;
}

let repo: FakeRepo;

function stealthQueue(backend: QueueBackend, host: PrHost): MergeQueue {
  return new MergeQueue({
    backend,
    git: repo.git,
    workspaceFor: repo.workspaceFor,
    commands: ['pass'],
    pullRequests: { stealth: () => true, host, base: 'main' },
  });
}

const BEAD_ID = /\bbw-[a-z0-9]+/i;

suite('stealth land', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  test('opens PR: one neutral branch, one id-free commit, one gh pr create, pr_url recorded, origin main unchanged', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const mainBefore = repo.originMainSha();
    const host = shimHost();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, host).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'pr-opened');
    const pushed = repo.remoteBranchNames().filter((b) => b !== 'bead/bw-a');
    assert.deepStrictEqual(pushed, ['title-of'], 'exactly one new branch, a slug of the title');
    assert.ok(!BEAD_ID.test(pushed[0]), `branch name carries no bead id: ${pushed[0]}`);
    const commit = repo.originBranchTip(pushed[0]);
    assert.strictEqual(repo.parentOf(commit), mainBefore, 'a single commit on top of origin main');
    assert.ok(!BEAD_ID.test(repo.commitMessage(commit)), `commit message carries no bead id: ${repo.commitMessage(commit)}`);
    assert.strictEqual(repo.commitMessage(commit).split('\n')[0], 'Title of');
    assert.strictEqual(host.creates.length, 1, 'gh pr create called once');
    assert.ok(!BEAD_ID.test(host.creates[0].title + host.creates[0].body), `PR title and body carry no bead id: ${host.creates[0].body}`);
    assert.match(host.creates[0].body, /ran it/, 'the body carries the criteria evidence');
    assert.strictEqual(host.creates[0].branch, pushed[0]);
    assert.strictEqual(repo.originMainSha(), mainBefore, "origin's main unchanged");
    assert.strictEqual(repo.mainSha(), mainBefore, 'local main unchanged');
    const after = backend.all.get('bw-a') as Issue;
    assert.strictEqual(after.metadata?.[META_PR_URL], 'https://github.com/example/repo/pull/1');
    assert.strictEqual(after.metadata?.[META_PR_BRANCH], pushed[0]);
    assert.strictEqual(after.metadata?.[META_MERGED_COMMIT], undefined, 'nothing is merged until the PR is');
    assert.strictEqual(after.status, 'in_progress', 'not closed: the bead follows its PR');
    assert.ok(!(after.labels ?? []).includes('dispatch-merging'));
    assert.deepStrictEqual((after.labels ?? []).filter((l) => l.startsWith('dispatch-')), ['dispatch-pr-open'], 'PR open, and only that dispatch label (bw-dfsv.7)');
  });

  test('opens PR: a second bead with the same title gets a different branch, and each bead its own PR', async () => {
    const a = repo.makeBead('bw-a', 'a.txt');
    const b = repo.makeBead('bw-b', 'b.txt');
    const host = shimHost();
    const backend = memoryBackend([bead('bw-a', a.dir, { title: 'Same title' }), bead('bw-b', b.dir, { title: 'Same title (bw-b)' })]);
    const out = await stealthQueue(backend, host).process([...backend.all.values()]);
    assert.deepStrictEqual(out.map((o) => o.kind), ['pr-opened', 'pr-opened']);
    assert.strictEqual(host.creates.length, 2);
    assert.strictEqual(new Set(host.creates.map((c) => c.branch)).size, 2, 'distinct branches');
    assert.ok(host.creates.every((c) => !BEAD_ID.test(c.branch + c.title + c.body)));
    assert.strictEqual(repo.originMainSha(), repo.mainSha());
  });

  test('without gh: no gh at all fails the land naming gh, and origin is unchanged', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const noGh: CommandRun = async () => ({ code: -1, stdout: '', stderr: 'spawn gh ENOENT' });
    const mainBefore = repo.originMainSha();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, ghPrHost(() => '.', noGh)).process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'returned');
    assert.match((out[0] as { reason: string }).reason, /gh CLI is not installed/);
    assert.ok(!repo.remoteBranchNames().some((b) => !b.startsWith('bead/')), 'nothing pushed');
    assert.strictEqual(repo.originMainSha(), mainBefore);
    assert.ok((backend.all.get('bw-a')?.labels ?? []).includes('dispatch-needs-merge'), 'back at Ready to merge');
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_PR_URL], undefined);
  });

  test('without gh: gh not signed in fails the land naming the sign-in', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const signedOut: CommandRun = async (_c, args) => (args[0] === 'auth' ? { code: 1, stdout: '', stderr: 'not logged in' } : { code: 0, stdout: 'gh 2', stderr: '' });
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, ghPrHost(() => '.', signedOut)).process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'returned');
    assert.match((out[0] as { reason: string }).reason, /not signed in/);
  });

  test('without gh: a non-GitHub origin fails the land naming the origin, and origin is unchanged', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    repo.originUrlValue = 'https://git.example.com/team/repo.git';
    const fine: CommandRun = async () => ({ code: 0, stdout: 'ok', stderr: '' });
    const mainBefore = repo.originMainSha();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, ghPrHost(() => '.', fine)).process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'returned');
    assert.match((out[0] as { reason: string }).reason, /not a GitHub remote/);
    assert.strictEqual(repo.originMainSha(), mainBefore);
    assert.ok(!repo.remoteBranchNames().some((b) => !b.startsWith('bead/')), 'no branch pushed');
  });

  test('preflight refusal headline names the reason and that nothing was pushed, not "could not reach origin" (bw-wuxe)', async () => {
    const fine: CommandRun = async () => ({ code: 0, stdout: 'ok', stderr: '' });
    const noGh: CommandRun = async () => ({ code: -1, stdout: '', stderr: 'spawn gh ENOENT' });
    const signedOut: CommandRun = async (_c, args) => (args[0] === 'auth' ? { code: 1, stdout: '', stderr: 'not logged in' } : { code: 0, stdout: 'gh 2', stderr: '' });
    const cases: { run: CommandRun; origin?: string; expect: RegExp }[] = [
      { run: fine, origin: 'https://git.example.com/team/repo.git', expect: /not a GitHub remote/ },
      { run: noGh, expect: /gh CLI is not installed/ },
      { run: signedOut, expect: /not signed in/ },
    ];
    for (const c of cases) {
      repo = new FakeRepo();
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      if (c.origin) {
        repo.originUrlValue = c.origin;
      }
      const reports: string[] = [];
      const backend = memoryBackend([bead('bw-a', wt)]);
      const queue = new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: repo.workspaceFor,
        commands: ['pass'],
        pullRequests: { stealth: () => true, host: ghPrHost(() => '.', c.run), base: 'main' },
        report: (m) => reports.push(m),
      });
      await queue.process([...backend.all.values()]);
      const headline = reports.join('\n');
      assert.match(headline, c.expect);
      assert.match(headline, /Nothing was pushed/);
      assert.doesNotMatch(headline, /could not reach origin/);
    }
  });

  test('a genuinely unreachable origin keeps the "could not reach origin" headline (bw-wuxe)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const reports: string[] = [];
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: ['pass'],
      pullRequests: { stealth: () => true, host: shimHost(), base: 'main' },
      report: (m) => reports.push(m),
    });
    repo.breakOrigin(); // fetches of origin now fail as a transport error (fakeRepo.ts:644)
    await queue.process([...backend.all.values()]);
    assert.match(reports.join('\n'), /could not reach origin/);
  });

  test('retry: a land that pushed but died before pr_url finds the PR the host already made by its branch, and opens no second', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const host = shimHost();
    host.failNextCreate = 'after';
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = stealthQueue(backend, host);
    const first = await queue.process([...backend.all.values()]);
    assert.strictEqual(first[0].kind, 'stuck');
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_PR_URL], undefined, 'pr_url never written');
    const branch = backend.all.get('bw-a')?.metadata?.[META_PR_BRANCH] as string;
    assert.ok(repo.remoteBranchExists(branch), 'the branch was pushed');

    await backend.addLabel('bw-a', 'dispatch-merging');
    const second = await queue.process([...backend.all.values()]);
    assert.strictEqual(second[0].kind, 'pr-opened');
    assert.strictEqual(host.creates.length, 1, 'no second PR');
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_PR_URL], 'https://github.com/example/repo/pull/1');
    assert.strictEqual(repo.remoteBranchNames().filter((b) => !b.startsWith('bead/')).length, 1, 'no second branch');
  });

  test('retry: a land that pushed but whose PR was never made reuses the pushed branch and opens exactly one', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const host = shimHost();
    host.failNextCreate = 'before';
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = stealthQueue(backend, host);
    assert.strictEqual((await queue.process([...backend.all.values()]))[0].kind, 'stuck');
    const pushedTip = repo.originBranchTip(backend.all.get('bw-a')?.metadata?.[META_PR_BRANCH] as string);

    await backend.addLabel('bw-a', 'dispatch-merging');
    const second = await queue.process([...backend.all.values()]);
    assert.strictEqual(second[0].kind, 'pr-opened');
    assert.strictEqual(repo.originBranchTip(backend.all.get('bw-a')?.metadata?.[META_PR_BRANCH] as string), pushedTip, 'the branch was not re-squashed');
    assert.strictEqual(host.creates.length, 2, 'one failed attempt, one that made the PR');
    assert.strictEqual(repo.remoteBranchNames().filter((b) => !b.startsWith('bead/')).length, 1);
  });

  test('bw-wsfx: a bead whose branch adds nothing to the target closes as merged: no PrHost call, no push, no pr_branch', async () => {
    const { branch, dir: wt } = repo.makeBead('bw-a', 'a.txt');
    repo.fastForwardMain(branch); // a spike: the branch tip is already on the target, the worktree clean
    const mainBefore = repo.originMainSha();
    const host = shimHost();
    let hostCalls = 0;
    for (const k of ['preflight', 'find', 'state', 'create'] as const) {
      const real = host[k] as (...a: unknown[]) => Promise<unknown>;
      (host as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => ((hostCalls += 1), real(...a));
    }
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, host).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(hostCalls, 0, 'the PR host was never touched');
    assert.deepStrictEqual(repo.remoteBranchNames().filter((b) => !b.startsWith('bead/')), [], 'nothing pushed');
    assert.strictEqual(repo.originMainSha(), mainBefore);
    const after = backend.all.get('bw-a') as Issue;
    assert.strictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_PR_BRANCH], undefined);
    assert.strictEqual(after.metadata?.[META_PR_URL], undefined);
    assert.match(after.notes ?? '', /branch added nothing/);
  });

  test('bw-wsfx: a branch that adds nothing but whose worktree is dirty is not closed as empty', async () => {
    const { branch, dir: wt } = repo.makeBead('bw-a', 'a.txt');
    repo.fastForwardMain(branch);
    repo.makeAllowedDirty(wt, 'unsaved-work.txt'); // adds an untracked file; not an allowed path, so the worktree reads dirty
    const host = shimHost();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const out = await stealthQueue(backend, host).process([...backend.all.values()]);
    assert.notStrictEqual(backend.all.get('bw-a')?.status, 'closed', `outcome ${out[0].kind}`);
  });

  suite('helpers', () => {
    test('stripBeadIds removes ids, parenthesised ids and the bead\'s own id', () => {
      assert.strictEqual(stripBeadIds('Fix the thing (bw-kdnq)'), 'Fix the thing');
      assert.strictEqual(stripBeadIds('see bw-kdnq.12 and bw-7z1, done'), 'see and, done');
      assert.strictEqual(stripBeadIds('own xyz-1 id', 'xyz-1'), 'own id');
    });

    test('uniqueBranch numbers a taken slug', () => {
      assert.strictEqual(uniqueBranch('Add a Widget!', () => false), 'add-a-widget');
      assert.strictEqual(uniqueBranch('Add a Widget!', (b) => b === 'add-a-widget'), 'add-a-widget-2');
    });

    test('isGitHubUrl accepts the https, ssh and scp forms and nothing else', () => {
      for (const ok of ['https://github.com/a/b.git', 'git@github.com:a/b.git', 'ssh://git@github.com/a/b.git']) {
        assert.ok(isGitHubUrl(ok), ok);
      }
      for (const no of ['/srv/origin.git', 'https://gitlab.com/a/b.git', 'https://github.com.evil.example/a/b']) {
        assert.ok(!isGitHubUrl(no), no);
      }
    });

    test('prBody lists each criterion with its evidence and carries no id', () => {
      const body = prBody({ id: 'bw-a', summary: 'Did bw-a.', criteria: '1. it works\n2. it is fast', evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it (bw-a)' }, { criterion: 2, met: true, evidence: 'timed it' }]) });
      assert.match(body, /- \[x\] it works: ran it/);
      assert.match(body, /- \[x\] it is fast: timed it/);
      assert.ok(!BEAD_ID.test(body));
    });
  });
});
