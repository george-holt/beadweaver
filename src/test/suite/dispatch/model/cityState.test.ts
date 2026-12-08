import * as assert from 'assert';
import { isDispatchLabel } from '../../../../dispatch/conventions';
import { Attention, DispatchPrefs, DispatchSnapshot, Group, deriveDispatch } from '../../../../dispatch/model/dispatch';
import { Issue } from '../../../../backend/types';
import { bead, NOW } from './fixture';

/**
 * bw-hs8.10: on the Gas City backend, the cockpit's 7 states (the state bar's seven groups) come
 * from Gas City's own fields -- `gc.routed_to`, `gc.work_outcome`, `hold:mayor`/`hold:external`,
 * and session events -- never from a `dispatch-*` label mirrored onto the bead
 * (docs/decisions.md "On Gas City, follow Gas City's model").
 */
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };

const city = (id: string, over: Partial<Issue> = {}): Issue =>
  bead(id, { ...over, metadata: { dispatch_backend: 'gasCity', ...over.metadata } });

suite('dispatch model: city state, read from Gas City\'s own fields (bw-hs8.10)', () => {
  const FIXTURES: Record<string, { issue: Issue; state: string; group: Group; attention: Attention }> = {
    'c-ready': { issue: city('c-ready'), state: 'ready', group: 'ready', attention: 'ignore' },
    'c-plan': { issue: city('c-plan', { labels: ['draft'] }), state: 'gated', group: 'plan', attention: 'ignore' },
    'c-blocked': { issue: city('c-blocked', { status: 'deferred' }), state: 'deferred', group: 'blocked', attention: 'ignore' },
    'c-queue': { issue: city('c-queue', { metadata: { 'gc.routed_to': 'agent-1' } }), state: 'queued', group: 'queue', attention: 'glance' },
    'c-system': {
      issue: city('c-system', { status: 'in_progress', metadata: { 'gc.routed_to': 'agent-1' } }),
      state: 'in-session', group: 'system', attention: 'glance',
    },
    'c-yours': { issue: city('c-yours', { status: 'in_progress', labels: ['hold:external'] }), state: 'outside', group: 'yours', attention: 'glance' },
    'c-you': {
      issue: city('c-you', { status: 'in_progress', metadata: { 'gc.work_outcome': 'blocked' } }),
      state: 'failed', group: 'you', attention: 'act',
    },
  };

  // c-yours also carries a live session: otherwise the shared manualClaim/sessionDead heuristic
  // (dispatch.ts's attentionGroupOf, backend-agnostic) would read its missing dispatch_sling/
  // dispatch_session metadata as an orphaned manual claim and promote it straight to Needs you.
  const liveSessions: ReadonlySet<string> = new Set(['c-system', 'c-yours']);
  const snapshot: DispatchSnapshot = { issues: Object.values(FIXTURES).map((f) => f.issue), liveSessions, now: NOW };
  const model = deriveDispatch(snapshot, PREFS);
  const item = (id: string) => {
    const found = model.items.find((i) => i.id === id);
    assert.ok(found, `no item ${id}`);
    return found;
  };

  test('none of the fixtures carry a dispatch-* label', () => {
    for (const { issue } of Object.values(FIXTURES)) {
      assert.deepStrictEqual((issue.labels ?? []).filter(isDispatchLabel), [], issue.id);
    }
  });

  test('a fixture bead for each of the 7 states maps to the right state and group', () => {
    for (const [id, expected] of Object.entries(FIXTURES)) {
      const found = item(id);
      assert.strictEqual(found.state, expected.state, `${id} state`);
      assert.strictEqual(found.group, expected.group, `${id} group`);
      assert.strictEqual(found.attention, expected.attention, `${id} attention`);
    }
  });

  test('exactly one fixture lands in each of the 7 groups', () => {
    const groups = Object.values(FIXTURES)
      .map((f) => f.group)
      .sort();
    assert.deepStrictEqual(groups, ['blocked', 'plan', 'queue', 'ready', 'system', 'you', 'yours']);
  });
});
