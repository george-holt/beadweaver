import * as assert from 'assert';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { fakeHub } from './statusHubFixture';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsTree } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

// The synthetic fixture (stale and gate-labelled beads) plus a label conflict, and a pending ask on a running bead.
const issues = () => [...syntheticIssues(), bead('bw-both', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-needs-merge'] })];
const ask: PendingAsk = { beadId: 'bw-run', sessionId: 's', toolUseId: 't', toolName: 'Bash', input: {} };

suite('need you count (bw-hfze.3): one function behind the status bar, the badge, the strip and the sidebar group', () => {
  test('the status-bar number, the badge, the strip text and the sidebar group label all equal activeBeadsNeedsYouCount', async () => {
    const asks = { pending: () => [ask], onDidChange: () => () => undefined };
    const store = new DispatchStore(
      { get: async () => issues(), onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
    await store.refresh();
    const model = store.model!;
    const n = activeBeadsNeedsYouCount(model, [ask]);
    assert.ok(model.needsYou.some((e) => e.kind === 'label-conflict'), 'the fixture has a label conflict');
    assert.ok(model.needsYou.some((e) => e.kind === 'stale'), 'the fixture has a stale bead');
    assert.ok(n >= 3, `ask + stale + conflict count (${n})`);

    assert.match(statusBarState(model, 1, NOW, n).text, new RegExp(`^\\$\\(bell\\) ${n} need the user \\(1 asking\\)$`));
    assert.match(buildStripView(model, NOW, n).text, new RegExp(` · ${n} need the user · `));

    let badge: { value: number } | undefined;
    const status = registerDispatchStatus({ store, hub: fakeHub(), asks, setBadge: (b) => (badge = b), notifyOn: () => [], notify: () => undefined });
    assert.strictEqual(badge?.value, n);
    const tree = activeBeadsTree(store, asks);
    assert.strictEqual(String(tree.getTreeItem(tree.getChildren()[2]).label), `Needs the user (${n})`);
    status.dispose();
  });

  test('the status bar and the strip default to the same count without being handed one', () => {
    const model = deriveDispatch({ issues: issues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const n = activeBeadsNeedsYouCount(model);
    assert.match(statusBarState(model, 0, NOW).text, new RegExp(`^\\$\\(bell\\) ${n} need the user`));
    assert.match(buildStripView(model, NOW).text, new RegExp(` · ${n} need the user · `));
  });
});
