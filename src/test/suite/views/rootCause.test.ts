import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../dispatch/model/dispatch';
import { VERB_TABLE } from '../../../views/beadContext';
import { RootCause, buildTraceView, rootCauses } from '../../../views/rootCause';
import { bead, blocks, LIVE_SESSIONS, NOW } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const snap = (issues: Issue[]): DispatchSnapshot => ({ issues, liveSessions: LIVE_SESSIONS, now: NOW });
const modelOf = (issues: Issue[]) => deriveDispatch(snap(issues), PREFS);

// Hold/Release hold (bw-eptd.5) are excluded, same as rootCause.ts's own firstVerb: they pause or resume
// Beadweaver's own machinery, never a root cause's real fix, even though HOLDABLE_STATES matches almost every state.
// Verify now (bw-eptd.11) likewise: on every open state, and not a fix by state alone.
const expectedVerb = (state: RootCause['state']): string | undefined =>
  VERB_TABLE.find((v) => v.states.includes(state) && !['hold', 'releaseHold', 'verifyNow'].includes(v.kind))?.command;

suite('rootCauses', () => {
  test('one leaf blocker per whose-move group, each at hop 1 with its state\'s first VERB_TABLE verb', () => {
    const issues = [
      bead('bw-target', {
        dependencies: blocks('bw-nobody', 'bw-you', 'bw-notready', 'bw-system', 'bw-outside'),
      }),
      bead('bw-nobody'), // ready: nobody has started it
      bead('bw-you', { status: 'in_progress', labels: ['dispatch-failed'] }), // failed: waiting on you
      bead('bw-notready', { acceptanceCriteria: '' }), // gated: not ready to start
      bead('bw-system', { status: 'in_progress', labels: ['dispatch-queued'] }), // queued: the system has it
      bead('bw-outside', { status: 'in_progress' }), // outside: in progress outside the dispatcher
    ];
    const causes = rootCauses(modelOf(issues), 'bw-target');

    assert.deepStrictEqual(causes.you.map((c) => c.id), ['bw-you']);
    assert.deepStrictEqual(causes.nobody.map((c) => c.id), ['bw-nobody']);
    assert.deepStrictEqual(causes.notReady.map((c) => c.id), ['bw-notready']);
    assert.deepStrictEqual(causes.system.map((c) => c.id), ['bw-system']);
    assert.deepStrictEqual(causes.outside.map((c) => c.id), ['bw-outside']);
    assert.deepStrictEqual(causes.cycles, []);

    for (const group of [causes.you, causes.nobody, causes.notReady, causes.system, causes.outside]) {
      for (const cause of group) {
        assert.strictEqual(cause.hops, 1, cause.id);
        assert.strictEqual(cause.verb, expectedVerb(cause.state), cause.id);
      }
    }
  });

  test('a whole-epic wait expands to only that epic\'s startable beads; a blocked member is not a cause and is not walked into', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-epic') }),
      bead('bw-epic', { issueType: 'epic' }),
      bead('bw-epic-ready', { parent: 'bw-epic' }), // startable: the epic's own root cause
      bead('bw-epic-blocked', { parent: 'bw-epic', dependencies: blocks('bw-outside-dep') }),
      bead('bw-outside-dep'), // not in the epic; never reached, since the blocked member is not walked into
    ];
    const causes = rootCauses(modelOf(issues), 'bw-target');

    assert.deepStrictEqual(causes.nobody, [{ id: 'bw-epic-ready', title: 'T bw-epic-ready', state: 'ready', whoseMove: 'nobody', hops: 1, verb: 'beadweaver.launchBead' }]);
    assert.deepStrictEqual(causes.you, []);
    assert.deepStrictEqual(causes.cycles, []);
  });

  test('a cycle beyond the target is reported once, by the id that closes the loop, and does not hang', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-cyc1') }),
      bead('bw-cyc1', { dependencies: blocks('bw-cyc2') }),
      bead('bw-cyc2', { dependencies: blocks('bw-cyc1') }),
    ];
    const causes = rootCauses(modelOf(issues), 'bw-target');

    assert.deepStrictEqual(causes.cycles, [{ id: 'bw-cyc1', hops: 3 }]);
    for (const group of [causes.you, causes.nobody, causes.notReady, causes.system, causes.outside]) {
      assert.deepStrictEqual(group, []);
    }
  });

  test('a bead with nothing unmet has no root causes', () => {
    const causes = rootCauses(modelOf([bead('bw-free')]), 'bw-free');
    assert.deepStrictEqual(causes, { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] });
  });

  test('an unknown bead id has no root causes', () => {
    const causes = rootCauses(modelOf([bead('bw-a')]), 'bw-missing');
    assert.deepStrictEqual(causes, { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] });
  });
});

suite('buildTraceView (trace panel, bw-uczr.8)', () => {
  test('no centre (unset, or an id the model does not carry): no centre, empty causes, no epic waits, no fastest', () => {
    const model = modelOf([bead('bw-a')]);
    assert.deepStrictEqual(buildTraceView(model, undefined), { causes: { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] }, epicWaits: [] });
    assert.deepStrictEqual(buildTraceView(model, 'bw-missing'), { causes: { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] }, epicWaits: [] });
  });

  test('a bead with nothing unmet: centre and unlocks are set, causes and epic waits are empty, no fastest', () => {
    const issues = [bead('bw-target', { dependencies: blocks('bw-dep') }), bead('bw-dep')];
    const view = buildTraceView(modelOf(issues), 'bw-dep');
    assert.deepStrictEqual(view.center, { id: 'bw-dep', title: 'T bw-dep', steps: 0, unblockCount: 1 });
    assert.deepStrictEqual(view.causes, { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] });
    assert.deepStrictEqual(view.epicWaits, []);
    assert.strictEqual(view.fastest, undefined);
  });

  test('rows grouped by whose move, each with the state\'s first VERB_TABLE verb, carried straight from rootCauses', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-nobody', 'bw-you', 'bw-notready', 'bw-system', 'bw-outside') }),
      bead('bw-nobody'),
      bead('bw-you', { status: 'in_progress', labels: ['dispatch-failed'] }),
      bead('bw-notready', { acceptanceCriteria: '' }),
      bead('bw-system', { status: 'in_progress', labels: ['dispatch-queued'] }),
      bead('bw-outside', { status: 'in_progress' }),
    ];
    const model = modelOf(issues);
    const view = buildTraceView(model, 'bw-target');
    assert.deepStrictEqual(view.causes, rootCauses(model, 'bw-target'));
    assert.deepStrictEqual(view.causes.you.map((c) => c.id), ['bw-you']);
    assert.deepStrictEqual(view.causes.nobody.map((c) => c.id), ['bw-nobody']);
    assert.deepStrictEqual(view.causes.notReady.map((c) => c.id), ['bw-notready']);
    assert.deepStrictEqual(view.causes.system.map((c) => c.id), ['bw-system']);
    assert.deepStrictEqual(view.causes.outside.map((c) => c.id), ['bw-outside']);
  });

  test('fastest: every cause is at hop 1, so the first group in whose-move order (you) with a verb wins', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-nobody', 'bw-you') }),
      bead('bw-nobody'),
      bead('bw-you', { status: 'in_progress', labels: ['dispatch-failed'] }),
    ];
    const view = buildTraceView(modelOf(issues), 'bw-target');
    assert.strictEqual(view.fastest?.id, 'bw-you');
  });

  test('fastest: the lowest-hop actionable cause wins even from a later whose-move group', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-you-far', 'bw-nobody-near') }),
      bead('bw-you-far', { dependencies: blocks('bw-you-root'), status: 'in_progress', labels: ['dispatch-failed'] }),
      bead('bw-you-root', { status: 'in_progress', labels: ['dispatch-failed'] }), // hop 2
      bead('bw-nobody-near'), // hop 1, ready
    ];
    const view = buildTraceView(modelOf(issues), 'bw-target');
    assert.strictEqual(view.fastest?.id, 'bw-nobody-near');
    assert.strictEqual(view.fastest?.hops, 1);
  });

  test('fastest is unset when no root cause has a verb (every group is system/outside, which clear on their own)', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-system', 'bw-outside') }),
      bead('bw-system', { status: 'in_progress', labels: ['dispatch-queued'] }),
      bead('bw-outside', { status: 'in_progress' }),
    ];
    const view = buildTraceView(modelOf(issues), 'bw-target');
    assert.strictEqual(view.fastest, undefined);
  });

  test('epicWaits: the whole epics the centre directly waits on, with their titles; a non-epic blocker is not one', () => {
    const issues = [
      bead('bw-target', { dependencies: blocks('bw-epic', 'bw-plain') }),
      bead('bw-epic', { issueType: 'epic', title: 'The epic' }),
      bead('bw-epic-ready', { parent: 'bw-epic' }),
      bead('bw-plain'),
    ];
    const view = buildTraceView(modelOf(issues), 'bw-target');
    assert.deepStrictEqual(view.epicWaits, [{ id: 'bw-epic', title: 'The epic' }]);
  });

  test('unlocks: the centre\'s own unblockCount, straight from the model', () => {
    const issues = [bead('bw-target', { dependencies: blocks('bw-dep') }), bead('bw-dep', { dependencies: blocks('bw-leaf') }), bead('bw-leaf')];
    const view = buildTraceView(modelOf(issues), 'bw-leaf');
    assert.strictEqual(view.center?.unblockCount, 2); // bw-dep and bw-target both wait on bw-leaf, transitively
  });
});
