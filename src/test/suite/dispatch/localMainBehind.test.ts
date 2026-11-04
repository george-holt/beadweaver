import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { GitResult, GitRunner } from '../../../dispatch/landedRef';
import { describeUpdateMain, LocalMainBehind, localMainBehindText, localMainBehindTooltip, readLocalMainBehind, updateMain } from '../../../dispatch/localMainBehind';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { bead, NOW } from './model/fixture';

// bw-mjzh.8: the human's main against what has landed (design 4.6), from local refs only. Earlier bw-dkue measured it
// against origin/main; the words and status bar tests below are that feature moved onto the integration ref.

const MAIN = 'a'.repeat(40);
const LANDED = 'b'.repeat(40);
const ok = (stdout = ''): GitResult => ({ code: 0, stdout, stderr: '' });
const no = (stderr = ''): GitResult => ({ code: 1, stdout: '', stderr });

/** A scripted git: answers the local reads a main-behind check makes, and THROWS on anything that touches the network. */
function fakeGit(s: { main?: string; landed?: string | undefined; checkout?: string; dirty?: string; behind?: number; mainIsAncestor?: boolean; landedIsAncestor?: boolean; mergeFails?: string }) {
  const calls: string[][] = [];
  const run: GitRunner = async (cwd, args) => {
    calls.push([cwd, ...args]);
    const [cmd] = args;
    if (cmd === 'fetch' || cmd === 'ls-remote' || cmd === 'pull' || cmd === 'push') {
      throw new Error(`main behind must not touch the network: git ${args.join(' ')}`);
    }
    if (cmd === 'rev-parse') {
      const rev = args[args.length - 1];
      if (rev.startsWith('refs/beadweaver/')) {
        return s.landed === undefined ? no() : ok(s.landed);
      }
      return s.main === undefined ? no() : ok(s.main);
    }
    if (cmd === 'rev-list') {
      return ok(String(s.behind ?? 0));
    }
    if (cmd === 'for-each-ref') {
      return ok(s.checkout ?? '');
    }
    if (cmd === 'status') {
      return ok(s.dirty ?? '');
    }
    if (cmd === 'merge-base') {
      // `--is-ancestor <a> <b>`: the first call asks "is the ref already in main", the second "is main in the ref".
      const [, , a] = args;
      return (a === LANDED ? s.landedIsAncestor === true : s.mainIsAncestor !== false) ? ok() : no();
    }
    if (cmd === 'merge') {
      return s.mergeFails ? no(s.mergeFails) : ok();
    }
    if (cmd === 'update-ref') {
      return ok();
    }
    throw new Error(`unscripted git ${args.join(' ')}`);
  };
  return { run, calls };
}

suite('main behind: the count is read from local refs only (bw-mjzh.8 AC1)', () => {
  test('main behind the landed ref: the count, and no network git was called', async () => {
    const g = fakeGit({ landed: LANDED, main: MAIN, behind: 3 });
    assert.deepStrictEqual(await readLocalMainBehind(g.run, '/repo'), { behind: 3, dirtyPaths: [] });
    assert.ok(g.calls.every((c) => !['fetch', 'ls-remote', 'pull'].includes(c[1])));
  });

  test('level with the ref, or no ref yet: nothing to say', async () => {
    assert.strictEqual(await readLocalMainBehind(fakeGit({ landed: LANDED, behind: 0 }).run, '/repo'), undefined);
    assert.strictEqual(await readLocalMainBehind(fakeGit({ landed: undefined, behind: 5 }).run, '/repo'), undefined);
  });

  test('main checked out with changes: the checkout and every dirty path are carried', async () => {
    const g = fakeGit({ landed: LANDED, behind: 1, checkout: '/repo', dirty: ' M src/a.ts\n?? notes.md' });
    assert.deepStrictEqual(await readLocalMainBehind(g.run, '/repo'), { behind: 1, checkout: '/repo', dirtyPaths: ['src/a.ts', 'notes.md'] });
  });

  test('a git failure never throws', async () => {
    const run: GitRunner = async () => {
      throw new Error('spawn git ENOENT');
    };
    assert.strictEqual(await readLocalMainBehind(run, '/nowhere'), undefined);
  });
});

suite('main behind: Update main (bw-mjzh.8 AC1)', () => {
  test('checked out with changes: refused, the dirty paths named, nothing moved', async () => {
    const g = fakeGit({ landed: LANDED, main: MAIN, checkout: '/repo', dirty: ' M src/a.ts\n?? notes.md' });
    const r = await updateMain(g.run, '/repo');
    assert.deepStrictEqual(r, { kind: 'refused-dirty', paths: ['src/a.ts', 'notes.md'], checkout: '/repo' });
    assert.match(describeUpdateMain(r), /src\/a\.ts, notes\.md/);
    assert.ok(!g.calls.some((c) => c[1] === 'merge' || c[1] === 'update-ref'), 'no merge, no ref update');
  });

  test('checked out and clean: fast-forwards through the checkout', async () => {
    const g = fakeGit({ landed: LANDED, main: MAIN, checkout: '/repo', dirty: '' });
    assert.deepStrictEqual(await updateMain(g.run, '/repo'), { kind: 'updated', from: MAIN, to: LANDED, via: 'merge' });
    assert.deepStrictEqual(g.calls.find((c) => c[1] === 'merge'), ['/repo', 'merge', '--ff-only', LANDED]);
  });

  test('not checked out: fast-forwards by compare-and-swap of the branch', async () => {
    const g = fakeGit({ landed: LANDED, main: MAIN });
    assert.deepStrictEqual(await updateMain(g.run, '/repo'), { kind: 'updated', from: MAIN, to: LANDED, via: 'update-ref' });
    assert.deepStrictEqual(g.calls.find((c) => c[1] === 'update-ref'), ['/repo', 'update-ref', 'refs/heads/main', LANDED, MAIN]);
  });

  test('main already contains the ref: level; main with its own commits: diverged and untouched', async () => {
    assert.deepStrictEqual(await updateMain(fakeGit({ landed: LANDED, main: MAIN, landedIsAncestor: true }).run, '/repo'), { kind: 'level' });
    const g = fakeGit({ landed: LANDED, main: MAIN, mainIsAncestor: false });
    assert.strictEqual((await updateMain(g.run, '/repo')).kind, 'diverged');
    assert.ok(!g.calls.some((c) => c[1] === 'merge' || c[1] === 'update-ref'));
  });

  test('a merge that fails is reported, not thrown', async () => {
    const r = await updateMain(fakeGit({ landed: LANDED, main: MAIN, checkout: '/repo', mergeFails: 'overwritten' }).run, '/repo');
    assert.strictEqual(r.kind, 'failed');
  });
});

suite('main behind: words (bw-mjzh.8)', () => {
  const blocked: LocalMainBehind = { behind: 41, checkout: '/repo', dirtyPaths: ['docs/demos/explainer/script.md'] };

  test('text names the count and what blocks Update main', () => {
    assert.strictEqual(localMainBehindText(undefined), '');
    assert.match(localMainBehindText(blocked), /main 41 behind what landed/);
    assert.match(localMainBehindText(blocked), /Update main blocked by 1 changed file/);
  });

  test('tooltip names the dirty paths and the two verbs', () => {
    const t = localMainBehindTooltip(blocked);
    assert.match(t, /docs\/demos\/explainer\/script\.md/);
    assert.match(t, /Sync with origin/);
    assert.match(localMainBehindTooltip({ behind: 1, dirtyPaths: [] }), /Run Beadweaver: Update main/);
  });

  test('behind with a clean tree says only that it is behind', () => {
    assert.strictEqual(localMainBehindText({ behind: 2, dirtyPaths: [] }), '$(warning) main 2 behind what landed');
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
      assert.match(captured!.text, /main 41 behind what landed/);
      assert.match(String(captured!.tooltip), /docs\/demos\/explainer\/script\.md/);
      assert.ok(captured!.backgroundColor, 'the warning background shows');

      state = undefined;
      listeners.forEach((l) => l());
      await new Promise((r) => setImmediate(r));
      assert.doesNotMatch(captured!.text, /behind what landed/);
      assert.doesNotMatch(String(captured!.tooltip), /Update main/);
    } finally {
      reg.dispose();
      store.dispose();
    }
  });
});
