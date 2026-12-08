import * as assert from 'assert';
import { DispatchItem, DispatchState, sessionPresenceOf, STATES } from '../../../../dispatch/model/dispatch';
import { enumerate, label, Row, SHAPES } from './dispatchCases';

/**
 * Exhaustive cross-field invariants for deriveDispatch (bw-yyqq). Line and branch coverage cannot see two derived
 * fields of one item contradicting each other (bw-hgxk: endedNoHandoff set while sessionPresenceOf still said
 * `live`); what was missing was a combination of inputs. The inputs that drive those fields are a small finite space,
 * so this enumerates all of it: every bead shape in `dispatchCases.ts` (one per way a bead reaches a `DispatchState`,
 * Lite and Gas City, each with and without `merged_unverified`) under every combination of live x stalled x runaway x
 * reconcile offer x runner offline. A bead's state is derived from its labels and liveness, not an input, so the
 * shapes are the state axis; `every DispatchState is reached` below checks they cover it.
 */

const presence = (i: DispatchItem) => sessionPresenceOf(i);

suite('deriveDispatch cross-field invariants, every input combination (bw-yyqq)', () => {
  const { rows, deriveMs } = enumerate();

  /** Every row breaking `holds`, by label: a failure names each combination at once, not just the first. */
  const violations = (holds: (r: Row) => boolean): string[] => rows.filter((r) => !holds(r)).map(label);

  test('the enumeration covers every shape under all 32 combinations, and every DispatchState is reached', () => {
    assert.strictEqual(rows.length, Object.keys(SHAPES).length * 2 * 32);
    const reached = new Set(rows.map((r) => r.item.state));
    assert.deepStrictEqual(STATES.filter((s) => !reached.has(s)), []);
  });

  test('the whole enumeration derives in well under a second, so it runs on every npm test', () => {
    assert.ok(deriveMs < 1000, `${Math.round(deriveMs)} ms`);
  });

  // dispatch.ts:366-368 (sessionPresenceOf): a dead bead the reconciler offers -- including a stalled in-session one,
  // bw-zsxw -- "is a definite 'ended' (bw-hgxk)". endedNoHandoff is exactly that offer (dispatch.ts:748-754).
  test('endedNoHandoff implies session presence is not live', () => {
    assert.deepStrictEqual(violations((r) => !r.item.endedNoHandoff || presence(r.item) !== 'live'), []);
  });

  // dispatch.ts:748-754: offered only for session-lost or retrying with no live session, or in-session and stalled
  // with no live session -- and only when the reconciler actually offers it (dispatch.ts:127-131).
  test('endedNoHandoff only on session-lost, retrying or stalled in-session, with no live session and a reconcile offer', () => {
    assert.deepStrictEqual(
      violations(
        (r) =>
          !r.item.endedNoHandoff ||
          ((r.item.state === 'session-lost' || r.item.state === 'retrying' || (r.item.state === 'in-session' && r.item.stalled)) && !r.combo.live && r.combo.reconcile),
      ),
      [],
    );
  });

  // dispatch.ts:364-368 and :377-380: in-session, retrying and yours are the states whose presence reads liveness, so
  // there a live session is never `ended`.
  test('a live session is never presence ended in the states whose presence reads liveness', () => {
    const readsLiveness: ReadonlySet<DispatchState> = new Set(['in-session', 'retrying', 'yours']);
    assert.deepStrictEqual(violations((r) => !r.combo.live || !readsLiveness.has(r.item.state) || presence(r.item) !== 'ended'), []);
  });

  // The description's candidate "a bead in liveSessions is never presence 'ended'" is FALSE: sessionPresenceOf
  // (dispatch.ts:369-376) derives presence from the work phase, while since bw-eptd.2 a session stays alive after its
  // handoff (dispatch.ts:217-218). Recorded, not asserted, by the human's decision: the design question is bw-djvs.
  // This pins exactly where it is false today, so bw-djvs's change (or any other) shows up here.
  test('known false (bw-djvs): a live session reads ended exactly in the post-handoff and waiting-on-you states', () => {
    const endedWhileLive = new Set(rows.filter((r) => r.combo.live && presence(r.item) === 'ended').map((r) => r.item.state));
    assert.deepStrictEqual([...endedWhileLive].sort(), ['awaiting-merge', 'failed', 'needs-input', 'verifying']);
  });

  // dispatch.ts:798-801: stalled is "In session, per the StallMonitor"; runaway is "In session with a runaway alert".
  test('stalled and runaway are only ever set on an in-session bead', () => {
    assert.deepStrictEqual(violations((r) => (!r.item.stalled && r.item.runaway === undefined) || r.item.state === 'in-session'), []);
  });

  // dispatch.ts:354-356: session presence "never changes under an override -- a merged-unverified bead's session is
  // exactly as live or ended as its base state already says".
  test('session presence is unchanged by a merged-unverified override', () => {
    const plain = new Map(rows.filter((r) => !r.mergedUnverified).map((r) => [`${r.shape} ${JSON.stringify(r.combo)}`, r.item]));
    assert.deepStrictEqual(
      violations((r) => !r.mergedUnverified || presence(r.item) === presence(plain.get(`${r.shape} ${JSON.stringify(r.combo)}`)!)),
      [],
    );
    assert.ok(rows.some((r) => r.item.mergedUnverified), 'the merged-unverified variant does set the override somewhere');
  });

  // dispatch.ts:352-354: `unknown` is "the backend can't be observed at all, runner-offline"; dispatch.ts:137-141:
  // only a non-lite backend is ever unreachable, "lite ... runs natively, with no daemon to lose".
  test('presence is unknown exactly when the state is runner-offline, which only a Gas City bead with its backend unreachable reaches', () => {
    assert.deepStrictEqual(violations((r) => (presence(r.item) === 'unknown') === (r.item.state === 'runner-offline')), []);
    assert.deepStrictEqual(violations((r) => r.item.state !== 'runner-offline' || (r.shape.startsWith('city-') && r.combo.offline)), []);
  });

  // attentionGroupOf (dispatch.ts): ended-no-handoff moves into Needs you; since bw-hbeg a stalled in-session bead with a
  // live session does not -- a stall is a heuristic -- so it keeps its base in-session glance / system. A session waiting on
  // the user or stopped without a handoff is Needs the user in the ledger/strip too (bw-hfze.8: one table for every view).
  test('ended-no-handoff is always act / you; a live, stalled in-session bead not over spend is glance / system', () => {
    assert.deepStrictEqual(violations((r) => !r.item.endedNoHandoff || (r.item.attention === 'act' && r.item.group === 'you')), []);
    assert.deepStrictEqual(violations((r) => !(r.item.sessionWaiting || r.item.sessionStopped) || (r.item.attention === 'act' && r.item.group === 'you')), []);
    assert.deepStrictEqual(
      violations(
        (r) =>
          !(r.item.state === 'in-session' && r.item.stalled && !r.item.endedNoHandoff && r.item.runaway?.kind !== 'over-spend' && !r.item.mergedUnverified && !r.item.sessionWaiting && !r.item.sessionStopped) ||
          (r.item.attention === 'glance' && r.item.group === 'system'),
      ),
      [],
    );
  });

  // dispatch.ts:701, :709, :729: working "Only ever true for in-session or retrying"; sessionWaiting and terminal
  // "Only ever true for in-session".
  test('working, sessionWaiting and terminal are only set where their docs say', () => {
    assert.deepStrictEqual(violations((r) => !r.item.working || r.item.state === 'in-session' || r.item.state === 'retrying'), []);
    assert.deepStrictEqual(violations((r) => !r.item.sessionWaiting || r.item.state === 'in-session'), []);
    assert.deepStrictEqual(violations((r) => !r.item.terminal || r.item.state === 'in-session'), []);
  });

  // dispatch.ts:778-797: manualClaim is yours-only; sessionDead "Always false outside manualClaim"; neverClaimed
  // "Always false outside sessionDead".
  test('neverClaimed implies sessionDead implies manualClaim implies yours', () => {
    assert.deepStrictEqual(violations((r) => !r.item.manualClaim || r.item.state === 'yours'), []);
    assert.deepStrictEqual(violations((r) => !r.item.sessionDead || r.item.manualClaim), []);
    assert.deepStrictEqual(violations((r) => !r.item.neverClaimed || r.item.sessionDead), []);
  });
});
