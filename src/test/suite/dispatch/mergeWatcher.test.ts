import * as assert from 'assert';
import { watchMerges, MergeWatch, MergeGit, MergeBackend } from '../../../dispatch/mergeWatcher';
import { META_MERGED_UNVERIFIED } from '../../../dispatch/conventions';
import { Issue } from '../../../backend/types';
import { FakeRepo } from '../../fakes/fakeRepo';

function held(id: string, label: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'in_progress', priority: 1, issueType: 'task', labels: [label], dependencies: [], ...over };
}

/**
 * A FakeRepo (held to real git by contracts/mergeRevertGit.contract.ts) in which each branch named by `merged` has been
 * merged by a merge commit; the commit is `commitOf(branch)`. Branches not named do not exist. `asked` records every
 * branch `mergeCommit` was asked about.
 */
function fakeGit(merged: Record<string, unknown>, asked: string[] = []): MergeGit & { commitOf(branch: string): string } {
  const repo = new FakeRepo();
  const commits = new Map<string, string>();
  for (const branch of Object.keys(merged)) {
    repo.makeBead(branch.replace(/^bead\//, ''), `${branch.replace(/\W/g, '-')}.txt`);
    commits.set(branch, repo.mergeNoFf(branch));
  }
  return {
    ...repo.mergeGit,
    async mergeCommit(branch, knownTip) {
      asked.push(branch);
      return repo.mergeGit.mergeCommit(branch, knownTip);
    },
    commitOf: (branch) => commits.get(branch) as string,
  };
}

function fakeBackend(calls: string[] = [], failClose?: string): MergeBackend {
  return {
    async close(id, reason) {
      if (id === failClose) {
        throw new Error('bd refused');
      }
      calls.push(`close ${id}: ${reason}`);
    },
    async removeLabel(id, label) {
      calls.push(`unlabel ${id} ${label}`);
    },
    async addLabel(id, label) {
      calls.push(`+${label} ${id}`);
    },
    async relabel(id, add, remove) {
      calls.push(`relabel ${id} +${add} -${remove.join(' -')}`);
    },
    async setMetadata(id, key, value) {
      calls.push(`meta ${id} ${key}=${value}`);
    },
  };
}

suite('watchMerges', () => {
  test('merged needs-merge bead: closed, reason names the commit, label removed after the close, dispatch-cleanup-pending marks it for the reconciler (bw-ftbk)', async () => {
    const calls: string[] = [];
    const git = fakeGit({ 'bead/bw-a': 1 });
    const abc = git.commitOf('bead/bw-a');
    const out = await watchMerges([held('bw-a', 'dispatch-needs-merge')], fakeBackend(calls), git);
    assert.deepStrictEqual(out, [{ kind: 'closed', id: 'bw-a', commit: abc }]);
    assert.strictEqual(calls.length, 4);
    assert.match(calls[0], new RegExp(`^close bw-a: .*${abc}`));
    assert.strictEqual(calls[1], 'unlabel bw-a dispatch-needs-merge');
    assert.strictEqual(calls[2], `meta bw-a merged_commit=${abc}`);
    assert.strictEqual(calls[3], 'relabel bw-a +dispatch-cleanup-pending -'); // one relabel write (bw-bbjt)
  });

  test('merged bead in any other dispatch state: flagged, never closed', async () => {
    for (const label of ['dispatch-running', 'dispatch-needs-input', 'dispatch-failed', 'dispatch-human']) {
      const calls: string[] = [];
      const git = fakeGit({ 'bead/bw-b': 1 });
      const def = git.commitOf('bead/bw-b');
      const out = await watchMerges([held('bw-b', label)], fakeBackend(calls), git);
      assert.strictEqual(out.length, 1);
      assert.deepStrictEqual({ kind: out[0].kind, id: out[0].id }, { kind: 'flagged', id: 'bw-b' });
      assert.match((out[0] as { message: string }).message, new RegExp(`merged, acceptance criteria not confirmed.*${def}`));
      assert.deepStrictEqual(calls, [`meta bw-b merged_unverified=${def}`], label); // the stamp is the only write
    }
  });

  test('unmerged bead: no outcome and no writes', async () => {
    const calls: string[] = [];
    const out = await watchMerges([held('bw-c', 'dispatch-needs-merge')], fakeBackend(calls), fakeGit({}));
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(calls, []);
  });

  test('branch comes from git_branch metadata, else bead/<id>', async () => {
    const asked: string[] = [];
    await watchMerges(
      [held('bw-d', 'dispatch-running', { metadata: { git_branch: 'custom/d' } }), held('bw-e', 'dispatch-running')],
      fakeBackend(),
      { ...fakeGit({}, asked), branchTips: undefined }, // no snapshot: the documented per-branch fallback, which asks for every branch
    );
    assert.deepStrictEqual(asked, ['custom/d', 'bead/bw-e']);
  });

  test('beads that are not in a held dispatch state are ignored', async () => {
    const asked: string[] = [];
    const plain = held('bw-f', 'area-ui');
    const unlabelled = held('bw-g', 'x', { labels: [] });
    const out = await watchMerges([plain, unlabelled], fakeBackend(), fakeGit({ 'bead/bw-f': 'a', 'bead/bw-g': 'b' }, asked));
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(asked, []);
  });

  test('a failure on one bead is reported and does not stop the others', async () => {
    const out = await watchMerges(
      [held('bw-h', 'dispatch-needs-merge'), held('bw-i', 'dispatch-needs-merge')],
      fakeBackend([], 'bw-h'),
      fakeGit({ 'bead/bw-h': 'c1', 'bead/bw-i': 'c2' }),
    );
    assert.deepStrictEqual(out.map((o) => [o.kind, o.id]), [['error', 'bw-h'], ['closed', 'bw-i']]);
    assert.match((out[0] as { message: string }).message, /bd refused/);
  });
});

suite('watchMerges: tips resolved once per pass (bw-hkwc)', () => {
  const beads = ['bw-a', 'bw-b', 'bw-c', 'bw-d'].map((id) => held(id, 'dispatch-running'));
  /** A git whose per-branch tip read costs a spawn and whose snapshot costs one. */
  function countingGit(tips: Record<string, string>, merged: Record<string, string>) {
    const spawns = { snapshot: 0, perBranch: 0 };
    const git: MergeGit = {
      async branchTips() {
        spawns.snapshot++;
        return new Map(Object.entries(tips));
      },
      async mergeCommit(branch, tip) {
        if (tip === undefined) {
          spawns.perBranch++;
        }
        return merged[branch];
      },
    };
    return { git, spawns };
  }

  test('N beads with branches cost one snapshot and no per-branch tip read; branchless beads cost nothing', async () => {
    const { git, spawns } = countingGit({ 'bead/bw-a': 'a1', 'bead/bw-b': 'b1' }, {});
    await watchMerges(beads, fakeBackend(), git);
    assert.deepStrictEqual(spawns, { snapshot: 1, perBranch: 0 });
  });

  test('results are unchanged: the tip is handed on and a merged branch is still flagged', async () => {
    const seen: Array<string | undefined> = [];
    const git: MergeGit = {
      async branchTips() {
        return new Map([['bead/bw-a', 'a1']]);
      },
      async mergeCommit(branch, tip) {
        seen.push(tip);
        return branch === 'bead/bw-a' ? 'm1' : undefined;
      },
    };
    const out = await watchMerges(beads, fakeBackend(), git);
    assert.deepStrictEqual(seen, ['a1']);
    assert.deepStrictEqual(out.map((o) => [o.kind, o.id]), [['flagged', 'bw-a']]);
  });

  test('a stamped non-bead branch falls back to the per-branch read; a failed snapshot falls back for all', async () => {
    const asked: Array<[string, string | undefined]> = [];
    const mk = (fail: boolean): MergeGit => ({
      async branchTips() {
        if (fail) {
          throw new Error('for-each-ref failed');
        }
        return new Map([['bead/bw-a', 'a1']]);
      },
      async mergeCommit(branch, tip) {
        asked.push([branch, tip]);
        return undefined;
      },
    });
    const custom = held('bw-z', 'dispatch-running', { metadata: { git_branch: 'custom/z' } });
    await watchMerges([held('bw-a', 'dispatch-running'), custom], fakeBackend(), mk(false));
    assert.deepStrictEqual(asked, [['bead/bw-a', 'a1'], ['custom/z', undefined]]);
    asked.length = 0;
    await watchMerges([held('bw-a', 'dispatch-running')], fakeBackend(), mk(true));
    assert.deepStrictEqual(asked, [['bead/bw-a', undefined]]);
  });
});

suite('watchMerges: merge queue merges (bw-rdcs.6)', () => {
  /** `onMain` lists the commits git reports as reachable from main. */
  function gitWith(merged: Record<string, unknown>, onMain: string[]): MergeGit & { commitOf(branch: string): string } {
    const git = fakeGit(merged);
    return { ...git, async isOnMain(commit) { return onMain.includes(commit) || (await git.isOnMain!(commit)); } };
  }

  test('a bead the queue landed (merged_commit on main) but did not get to close is closed citing that commit, not flagged, and dispatch-cleanup-pending marks it for the reconciler (bw-ftbk)', async () => {
    const calls: string[] = [];
    const bead = held('bw-q', 'dispatch-merging', { metadata: { merged_commit: 'sq1' } });
    const out = await watchMerges([bead], fakeBackend(calls), gitWith({}, ['sq1']));
    assert.deepStrictEqual(out, [{ kind: 'closed', id: 'bw-q', commit: 'sq1' }]);
    assert.match(calls[0], /^close bw-q: .*sq1.*merge queue/);
    assert.strictEqual(calls[1], 'unlabel bw-q dispatch-merging');
    // merged_commit already recorded as sq1 (the queue stamped it before this bead's close ever
    // failed), so only the label is added here -- no redundant metadata write.
    assert.strictEqual(calls[2], 'relabel bw-q +dispatch-cleanup-pending -'); // one relabel write (bw-bbjt)
    assert.strictEqual(calls.length, 3);
  });

  test('bw-tugd: a close rejected after the queue already landed it (still blocked) does not leave the bead silently dispatch-merging -- it is surfaced in Needs You with the close error', async () => {
    const calls: string[] = [];
    const bead = held('bw-q', 'dispatch-merging', { metadata: { merged_commit: 'sq1' } });
    const out = await watchMerges([bead], fakeBackend(calls, 'bw-q'), gitWith({}, ['sq1']));
    assert.strictEqual(out.length, 1);
    assert.deepStrictEqual({ kind: out[0].kind, id: out[0].id, commit: (out[0] as { commit: string }).commit }, { kind: 'stuck', id: 'bw-q', commit: 'sq1' });
    assert.match((out[0] as { reason: string }).reason, /bd refused/);
    assert.deepStrictEqual(calls, ['meta bw-q failure_reason=' + (out[0] as { reason: string }).reason, 'meta bw-q waiting_reason=checks-failed', 'relabel bw-q +dispatch-waiting -dispatch-merging']);
    // a later pass over the same (now dispatch-waiting, not dispatch-merging) bead does not retry the close
    const again = await watchMerges([{ ...bead, labels: ['dispatch-waiting'] }], fakeBackend(calls, 'bw-q'), gitWith({}, ['sq1']));
    assert.deepStrictEqual(again, []);
  });

  test('a merged_commit that is not on main yet changes nothing', async () => {
    const calls: string[] = [];
    const bead = held('bw-q', 'dispatch-merging', { metadata: { merged_commit: 'sq1' } });
    assert.deepStrictEqual(await watchMerges([bead], fakeBackend(calls), gitWith({}, [])), []);
    assert.deepStrictEqual(calls, []);
  });

  test('a merge made outside the queue (no merged_commit) is still flagged merged-unverified', async () => {
    const calls: string[] = [];
    const git = gitWith({ 'bead/bw-o': 1 }, []);
    const out = await watchMerges([held('bw-o', 'dispatch-merging')], fakeBackend(calls), git);
    assert.deepStrictEqual(out.map((o) => o.kind), ['flagged']);
    assert.deepStrictEqual(calls, [`meta bw-o merged_unverified=${git.commitOf('bead/bw-o')}`]);
  });

  test('bw-avaq: a dispatch-merging bead whose work is on main but whose merged_commit is not recorded yet, while the queue runs a pass, is neither flagged nor stamped merged_unverified', async () => {
    const calls: string[] = [];
    const bead = held('bw-w', 'dispatch-merging');
    const out = await watchMerges([bead], fakeBackend(calls), gitWith({ 'bead/bw-w': 1 }, []), undefined, { busy: () => true });
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(calls, []);
  });
});
suite('watchMerges: flagging', () => {
  test('a flagged bead gets merged_unverified stamped with the commit; an already-stamped one is left alone', async () => {
    const calls: string[] = [];
    const git = fakeGit({ 'bead/bw-r': 1, 'bead/bw-s': 1 });
    const stamped = held('bw-s', 'dispatch-running', { metadata: { merged_unverified: git.commitOf('bead/bw-s') } });
    const out = await watchMerges([held('bw-r', 'dispatch-running'), stamped], fakeBackend(calls), git);
    assert.deepStrictEqual(calls, [`meta bw-r merged_unverified=${git.commitOf('bead/bw-r')}`]);
    assert.deepStrictEqual(out.map((o) => [o.kind, o.id]), [['flagged', 'bw-r']]);
  });
});

suite('MergeWatch (wired pass)', () => {
  test('closes a merged needs-merge bead and stamps merged_unverified on a merged non-needs-merge bead', async () => {
    const beads: Issue[] = [
      held('bw-n', 'dispatch-needs-merge'),
      held('bw-u', 'dispatch-running'),
      held('bw-x', 'dispatch-running'),
      held('bw-z', 'dispatch-running', { status: 'closed' }),
    ];
    const asked: string[] = [];
    const backend: MergeBackend = {
      async close(id) {
        beads.find((b) => b.id === id)!.status = 'closed';
      },
      async removeLabel(id, label) {
        const b = beads.find((x) => x.id === id)!;
        b.labels = (b.labels ?? []).filter((l) => l !== label);
      },
      async addLabel(id, label) {
        const b = beads.find((x) => x.id === id)!;
        b.labels = [...(b.labels ?? []), label];
      },
      async relabel() {
        /* not exercised here */
      },
      async setMetadata(id, key, value) {
        const b = beads.find((x) => x.id === id)!;
        b.metadata = { ...b.metadata, [key]: value };
      },
    };
    const reports: string[] = [];
    const watch = new MergeWatch(() => backend, fakeGit({ 'bead/bw-n': 'c1', 'bead/bw-u': 'c2', 'bead/bw-z': 'c3' }, asked), (m) => reports.push(m));
    await watch.check(beads);
    assert.strictEqual(beads.find((b) => b.id === 'bw-n')!.status, 'closed');
    assert.ok(!asked.includes('bead/bw-z'), 'closed beads are not asked about');
    const merged = beads.filter((b) => typeof b.metadata?.[META_MERGED_UNVERIFIED] === 'string');
    assert.deepStrictEqual(merged.map((i) => i.id), ['bw-u']);
    assert.strictEqual(reports.length, 1);
    assert.match(reports[0], /bw-u/);
    await watch.check(beads); // second pass: nothing new to say
    assert.strictEqual(reports.length, 1);
  });

  test('an error is reported once, not on every pass', async () => {
    const reports: string[] = [];
    const bad: MergeGit = { async mergeCommit() { throw new Error('git exploded'); } };
    const watch = new MergeWatch(() => fakeBackend(), bad, (m) => reports.push(m));
    const beads = [held('bw-e', 'dispatch-running')];
    await watch.check(beads);
    await watch.check(beads);
    assert.strictEqual(reports.length, 1);
    assert.match(reports[0], /git exploded/);
  });
});

suite('MergeWatch: safety poll', () => {
  test('poll() re-checks every call, so a plain git merge with no bead write is still caught on the next tick', async () => {
    const beads: Issue[] = [held('bw-n', 'dispatch-needs-merge')];
    const backend: MergeBackend = {
      async close(id) {
        beads.find((b) => b.id === id)!.status = 'closed';
      },
      async removeLabel(id, label) {
        const b = beads.find((x) => x.id === id)!;
        b.labels = (b.labels ?? []).filter((l) => l !== label);
      },
      async addLabel() {
        /* not exercised here */
      },
      async relabel() {
        /* not exercised here */
      },
      async setMetadata() {
        /* not exercised here */
      },
    };
    const merged: Record<string, string> = {};
    const watch = new MergeWatch(() => backend, { mergeCommit: async (b) => merged[b] }, () => {});
    const getIssues = async () => beads;

    await watch.poll(getIssues);
    assert.strictEqual(beads[0].status, 'in_progress', 'the branch has not reached main yet');

    // A plain `git merge` lands: the branch reaches main, but nothing writes the bead, so the
    // snapshot's hash (and any onDidChange it would have fired) never changes. The next poll
    // tick re-reads the branch state directly, with no bead change needed to trigger it.
    merged['bead/bw-n'] = 'c1';
    await watch.poll(getIssues);
    assert.strictEqual(beads[0].status, 'closed', 'the poll alone, with no snapshot change, closed the bead');
  });

  test('poll() swallows a failed read instead of throwing, so one bad tick does not stop the interval', async () => {
    const watch = new MergeWatch(() => undefined, { mergeCommit: async () => undefined }, () => {});
    await assert.doesNotReject(() => watch.poll(async () => { throw new Error('bd unavailable'); }));
  });

  test('startPoll registers an interval that calls poll(); stopPoll clears it', () => {
    let fn: (() => void) | undefined;
    let cleared: unknown;
    const timers = {
      setInterval: (f: () => void) => {
        fn = f;
        return 'handle';
      },
      clearInterval: (h: unknown) => {
        cleared = h;
      },
    };
    const watch = new MergeWatch(() => undefined, { mergeCommit: async () => undefined }, () => {}, timers);
    watch.startPoll(1000, async () => []);
    assert.ok(fn, 'startPoll did not register an interval');
    watch.stopPoll();
    assert.strictEqual(cleared, 'handle');
  });

  test('startPoll is idempotent: a second call does not register a second interval', () => {
    let calls = 0;
    const timers = {
      setInterval: () => {
        calls++;
        return calls;
      },
      clearInterval: () => {
        /* not exercised here */
      },
    };
    const watch = new MergeWatch(() => undefined, { mergeCommit: async () => undefined }, () => {}, timers);
    watch.startPoll(1000, async () => []);
    watch.startPoll(1000, async () => []);
    assert.strictEqual(calls, 1);
  });
});
