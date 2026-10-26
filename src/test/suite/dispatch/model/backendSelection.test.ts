import * as assert from 'assert';
import { META_DISPATCH_BACKEND } from '../../../../backend/backendSelection';
import { DispatchItem, DispatchModel, DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../../dispatch/model/dispatch';
import { verbOffered, VERB_TABLE } from '../../../../views/beadContext';
import { bead } from './fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-15T00:00:00Z');

const snap = (over: Partial<DispatchSnapshot> = {}): DispatchSnapshot => ({ issues: [], liveSessions: new Set(), now: NOW, ...over });
const item = (m: DispatchModel, id: string): DispatchItem => {
  const found = m.items.find((i) => i.id === id);
  assert.ok(found, `no item ${id}`);
  return found;
};

suite('backend selection (bw-hs8.6): a bead whose recorded backend is unreachable', () => {
  // bw-hs8.10: a gasCity-backend bead never carries a dispatch-* label (its held state comes from
  // Gas City's own fields instead, cityHeldStateOf), so these fixtures use `gc.routed_to`, the
  // native signal `in_progress` + routed would otherwise read as `in-session`/`session-lost`.
  test('AC4: gc.routed_to set, dispatch_backend=gasCity, gasCity unreachable -> runner-offline, not session-lost or in-session', () => {
    const issues = [bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } })];
    const m = deriveDispatch(snap({ issues, unreachableBackends: new Set(['gasCity']) }), PREFS);
    assert.strictEqual(item(m, 'bw-city').state, 'runner-offline');
  });

  test('the same bead is in-session once its backend is reachable again, with no help from this derivation (no automatic relaunch: nothing here starts a session)', () => {
    const issues = [bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } })];
    const reachable = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-city']), unreachableBackends: new Set() }), PREFS);
    assert.strictEqual(item(reachable, 'bw-city').state, 'in-session');
  });

  test('lite is never Runner offline -- it has no daemon to lose, regardless of what unreachableBackends says', () => {
    const issues = [bead('bw-lite', { status: 'in_progress', labels: ['dispatch-running'], metadata: { [META_DISPATCH_BACKEND]: 'lite' } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-lite']), unreachableBackends: new Set(['lite', 'gasCity']) }), PREFS);
    assert.strictEqual(item(m, 'bw-lite').state, 'in-session');
  });

  test('a bead with no dispatch_backend record (launched before this existed) falls back to lite, so it is unaffected by a gasCity outage', () => {
    const issues = [bead('bw-old', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-old']), unreachableBackends: new Set(['gasCity']) }), PREFS);
    assert.strictEqual(item(m, 'bw-old').state, 'in-session');
  });

  test('applies regardless of which native state Gas City reports (e.g. gc.work_outcome=blocked -> failed): the dispatcher cannot tell a question from mere unreachability', () => {
    const issues = [bead('bw-city2', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.work_outcome': 'blocked' } })];
    const m = deriveDispatch(snap({ issues, unreachableBackends: new Set(['gasCity']) }), PREFS);
    assert.strictEqual(item(m, 'bw-city2').state, 'runner-offline');
  });

  test('runner-offline joins Needs you, with its own kind', () => {
    const issues = [bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } })];
    const m = deriveDispatch(snap({ issues, unreachableBackends: new Set(['gasCity']) }), PREFS);
    assert.deepStrictEqual(m.needsYou, [{ id: 'bw-city', kind: 'runner-offline' }]);
  });

  test('Set aside is offered (Wait is simply doing nothing); nothing offers to relaunch or show a local session', () => {
    const relaunch = VERB_TABLE.find((v) => v.kind === 'relaunch')!;
    const showSession = VERB_TABLE.find((v) => v.kind === 'showSession')!;
    const setAside = VERB_TABLE.find((v) => v.kind === 'setAside')!;
    assert.strictEqual(verbOffered(relaunch, 'runner-offline'), false);
    assert.strictEqual(verbOffered(showSession, 'runner-offline'), false);
    assert.strictEqual(verbOffered(setAside, 'runner-offline'), true);
  });
});
