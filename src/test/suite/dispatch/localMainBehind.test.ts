import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { describeUpdateMain, LocalMainBehind, localMainBehindText, localMainBehindTooltip, mainBehindNotice, noticeAfterLand, parseCheckoutPath, parseDirtyPaths, readLocalMainBehind, updateMain } from '../../../dispatch/localMainBehind';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { FakeRepo } from '../../fakes/fakeRepo';
import { bead, NOW } from './model/fixture';

// bw-mjzh.8: the human's main against what has landed (design 4.6), from local refs only. Earlier bw-dkue measured it
// against origin/main; the words and status bar tests below are that feature moved onto the integration ref.

// The orchestration runs over FakeRepo, the in-memory repository the contract suite holds to real git
// (contracts/localMainGit.contract.ts); only the parsing of git's text output is tested on strings here.

suite('main behind: parsing git output (pure, bw-ktag)', () => {
  test('parseDirtyPaths: status lines to paths, the trimmed first line, quoted names, renames of untracked and modified alike', () => {
    assert.deepStrictEqual(parseDirtyPaths('M src/a.ts\n?? notes.md'), ['src/a.ts', 'notes.md'], 'the runner trimmed the first line\'s leading space');
    assert.deepStrictEqual(parseDirtyPaths(' M src/a.ts\n?? notes.md\nMM b.ts\n D gone.ts'), ['src/a.ts', 'notes.md', 'b.ts', 'gone.ts']);
    assert.deepStrictEqual(parseDirtyPaths('?? "with space.md"'), ['with space.md']);
    assert.deepStrictEqual(parseDirtyPaths(''), []);
  });

  test('parseCheckoutPath: the first worktree path for-each-ref printed, none when it printed none', () => {
    assert.strictEqual(parseCheckoutPath('/repo\n'), '/repo');
    assert.strictEqual(parseCheckoutPath(''), undefined);
    assert.strictEqual(parseCheckoutPath('\n'), undefined);
  });
});

suite('main behind: the count is read from local refs only (bw-mjzh.8 AC1)', () => {
  test('main behind the landed ref: the count, and no network git was called', async () => {
    const w = new FakeRepo();
    await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title');
    await w.git.land(w.makeBead('bw-b', 'b.txt').branch, 'Title');
    const read = await readLocalMainBehind(w.mainGit);
    assert.deepStrictEqual(read, { behind: 2, checkout: '/fake/main-checkout', dirtyPaths: [] });
    assert.deepStrictEqual(Object.keys(w.mainGit).sort(), ['checkout', 'classifyDirty', 'commitsBehind', 'discardIdentical', 'fastForwardCheckout', 'isAncestor', 'landedTip', 'mainTip', 'moveMain'], 'no fetch, pull or push among them');
  });

  test('level with the ref, or no ref yet: nothing to say', async () => {
    const w = new FakeRepo();
    assert.strictEqual(await readLocalMainBehind(w.mainGit), undefined);
    assert.strictEqual(await readLocalMainBehind({ ...w.mainGit, landedTip: async () => undefined }), undefined);
  });

  test('main checked out with changes: the checkout and every path the landed commits would overwrite are carried, and only those (bw-dpkj)', async () => {
    const w = new FakeRepo();
    await w.git.land(w.makeBead('bw-a', 'root', 'theirs').branch, 'Title');
    w.dirtyMainCheckout('root', 'mine');
    w.makeStray('notes.md');
    assert.deepStrictEqual(await readLocalMainBehind(w.mainGit), { behind: 1, checkout: '/fake/main-checkout', dirtyPaths: ['root'] });
  });

  test('a git failure never throws', async () => {
    // bw-yqxu AC2: it is logged and carried as an error, no longer swallowed as undefined.
    const failing = { ...new FakeRepo().mainGit, checkout: async () => Promise.reject(new Error('spawn git ENOENT')), commitsBehind: async () => 1 };
    const w = new FakeRepo();
    await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title');
    const logged: string[] = [];
    const read = await readLocalMainBehind({ ...w.mainGit, checkout: failing.checkout }, (m) => logged.push(m));
    assert.deepStrictEqual(read, { behind: 0, dirtyPaths: [], error: 'spawn git ENOENT' });
    assert.match(logged.join('\n'), /spawn git ENOENT/);
    assert.strictEqual(localMainBehindText(read), '$(warning) main unread');
    assert.match(localMainBehindTooltip(read), /spawn git ENOENT/);
  });

  test('after a land with main behind and dirty: one notice names the count, the dirty files and the Update main button (bw-yqxu AC1)', async () => {
    const w = new FakeRepo();
    await w.git.land(w.makeBead('bw-a', 'root', 'theirs').branch, 'Title');
    w.dirtyMainCheckout('root', 'mine');
    w.makeStray('notes.md');
    const notice = await noticeAfterLand(w.mainGit);
    assert.strictEqual(notice?.action, 'Update main');
    assert.match(notice?.message ?? '', /1 commit behind/);
    assert.match(notice?.message ?? '', /until it is committed or stashed: root\./);
    assert.doesNotMatch(notice?.message ?? '', /notes\.md/, 'a file the landed commits do not touch blocks nothing');
  });

  test('level, or unreadable: no notice', async () => {
    const w = new FakeRepo();
    assert.strictEqual(await noticeAfterLand(w.mainGit), undefined);
    assert.strictEqual(mainBehindNotice({ behind: 0, dirtyPaths: [], error: 'x' }), undefined);
  });
});

suite('main behind: Update main (bw-mjzh.8 AC1)', () => {
  test('checked out with changes the landed commits would overwrite: refused, those paths named, nothing moved', async () => {
    const w = new FakeRepo();
    const before = w.localMainSha();
    const { branch } = w.makeBead('bw-a', 'root', 'theirs');
    w.commitBranch(branch, 'notes.md', 'theirs');
    await w.git.land(branch, 'Title');
    w.dirtyMainCheckout('root', 'mine');
    w.makeStray('notes.md');
    w.makeStray('other.md');
    const r = await updateMain(w.mainGit, 'main');
    assert.deepStrictEqual(r, { kind: 'refused-dirty', paths: ['notes.md', 'root'], checkout: '/fake/main-checkout' });
    assert.match(describeUpdateMain(r), /notes\.md, root/);
    assert.strictEqual(w.localMainSha(), before, 'nothing moved');
  });

  test('changes the landed commits do not touch, and copies identical to what landed: fast-forwards, the first kept and the second replaced (bw-dpkj AC1, AC2)', async () => {
    const w = new FakeRepo();
    const landed = (await w.git.land(w.makeBead('bw-a', 'a.txt', 'theirs').branch, 'Title')) as { commit: string };
    w.dirtyMainCheckout('root', 'mine');
    w.makeStray('a.txt', 'theirs');
    const r = await updateMain(w.mainGit, 'main');
    assert.strictEqual(r.kind, 'updated');
    assert.strictEqual(w.localMainSha(), landed.commit);
    assert.strictEqual(w.checkoutFile('root'), 'mine');
  });

  test('checked out and clean: fast-forwards through the checkout', async () => {
    const w = new FakeRepo();
    const before = w.localMainSha();
    const landed = (await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title')) as { commit: string };
    assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'updated', from: before, to: landed.commit, via: 'merge' });
    assert.strictEqual(w.localMainSha(), landed.commit);
  });

  test('not checked out: fast-forwards by compare-and-swap of the branch', async () => {
    const w = new FakeRepo();
    const { branch, dir } = w.makeBead('bw-co', 'co.txt');
    await w.git.removeWorktree(dir);
    w.checkOutInMain(branch);
    const before = w.localMainSha();
    const landed = (await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title')) as { commit: string };
    assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'updated', from: before, to: landed.commit, via: 'update-ref' });
  });

  test('no integration ref yet, or no local main: failed, saying which', async () => {
    const w = new FakeRepo();
    const noRef = await updateMain({ ...w.mainGit, landedTip: async () => undefined }, 'master');
    assert.deepStrictEqual(noRef, { kind: 'failed', reason: 'refs/beadweaver/master does not exist yet; Sync with origin creates it' });
    const noMain = await updateMain({ ...w.mainGit, mainTip: async () => undefined }, 'master');
    assert.deepStrictEqual(noMain, { kind: 'failed', reason: 'local master does not exist' });
  });

  test('main already contains the ref: level; main with its own commits: diverged and untouched', async () => {
    const w = new FakeRepo();
    assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'level' });
    const landed = (await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title')) as { commit: string };
    const own = w.commitLocalMainOnly('mine.txt');
    assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'diverged', main: own, landed: landed.commit });
    assert.strictEqual(w.localMainSha(), own);
  });

  test('a merge that fails is reported, not thrown', async () => {
    const w = new FakeRepo();
    await w.git.land(w.makeBead('bw-a', 'a.txt').branch, 'Title');
    const r = await updateMain({ ...w.mainGit, fastForwardCheckout: async () => ({ ok: false, reason: 'fast-forward of main failed: overwritten' }) }, 'main');
    assert.deepStrictEqual(r, { kind: 'failed', reason: 'fast-forward of main failed: overwritten' });
  });
});


suite('main behind: words (bw-mjzh.8)', () => {
  const blocked: LocalMainBehind = { behind: 41, checkout: '/repo', dirtyPaths: ['docs/demos/explainer/script.md'] };

  test('text names the count and what blocks Update main', () => {
    // bw-gzbe: the bar names only the count, exactly; what blocks Update main moved to the tooltip.
    assert.strictEqual(localMainBehindText(undefined), '');
    assert.strictEqual(localMainBehindText(blocked), '$(warning) 41 behind main');
    assert.strictEqual(localMainBehindText({ behind: 101, dirtyPaths: Array.from({ length: 101 }, (_, i) => `f${i}.ts`) }), '$(warning) 101 behind main');
    assert.match(localMainBehindTooltip(blocked), /Update main is blocked by 1 changed file/);
  });

  test('tooltip names the dirty paths and the two verbs', () => {
    const t = localMainBehindTooltip(blocked);
    assert.match(t, /docs\/demos\/explainer\/script\.md/);
    assert.match(t, /Sync with origin/);
    assert.match(localMainBehindTooltip({ behind: 1, dirtyPaths: [] }), /Run Beadweaver: Update main/);
  });

  test('behind with a clean tree says only that it is behind', () => {
    assert.strictEqual(localMainBehindText({ behind: 2, dirtyPaths: [] }), '$(warning) 2 behind main');
    assert.match(localMainBehindTooltip(blocked), /41 commits/);
    assert.doesNotMatch(localMainBehindTooltip({ behind: 2, dirtyPaths: [] }), /blocked/);
  });

  test('with 101 dirty paths the tooltip lists a few, then "and N more" (bw-gzbe)', () => {
    const paths = Array.from({ length: 101 }, (_, i) => `f${i}.ts`);
    const t = localMainBehindTooltip({ behind: 3, dirtyPaths: paths });
    assert.match(t, /blocked by 101 changed files/);
    assert.match(t, /f0\.ts/);
    assert.doesNotMatch(t, /f50\.ts/);
    assert.match(t, /and 98 more/);
  });
});

suite('main behind: the status bar indicator (bw-mjzh.8)', () => {
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

  test('shows while main is behind what landed, and clears when it catches up', async () => {
    const original = vscode.window.createStatusBarItem;
    let captured: vscode.StatusBarItem | undefined;
    (vscode.window as unknown as { createStatusBarItem: (...a: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (...a: unknown[]) => {
      captured = (original as (...x: unknown[]) => vscode.StatusBarItem).apply(vscode.window, a);
      return captured;
    };
    const listeners: Array<() => void> = [];
    const store = new DispatchStore(
      { get: async () => [bead('bw-x', { status: 'open' })] as Issue[], onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
      { liveSessions: () => [], onDidChange: (cb) => listeners.push(cb) },
      () => PREFS,
      () => NOW,
    );
    let state: LocalMainBehind | undefined = { behind: 41, checkout: '/repo', dirtyPaths: ['docs/demos/explainer/script.md'] };
    const reg = registerDispatchStatus({ store, setBadge: () => undefined, notifyOn: () => undefined, notify: () => undefined, localMainBehind: () => state });
    (vscode.window as unknown as { createStatusBarItem: typeof original }).createStatusBarItem = original;
    try {
      await store.refresh();
      assert.ok(captured);
      assert.match(captured!.text, /41 behind main/);
      assert.match(String(captured!.tooltip), /docs\/demos\/explainer\/script\.md/);
      assert.ok(captured!.backgroundColor, 'the warning background shows');

      state = undefined;
      listeners.forEach((l) => l());
      await new Promise((r) => setImmediate(r));
      assert.doesNotMatch(captured!.text, /behind main/);
      assert.doesNotMatch(String(captured!.tooltip), /Update main/);
    } finally {
      reg.dispose();
      store.dispose();
    }
  });
});
