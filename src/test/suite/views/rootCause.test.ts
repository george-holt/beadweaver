import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../dispatch/model/dispatch';
import { VERB_TABLE } from '../../../views/beadContext';
import { RootCause, rootCauses } from '../../../views/rootCause';
import { bead, blocks, LIVE_SESSIONS, NOW } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const snap = (issues: Issue[]): DispatchSnapshot => ({ issues, liveSessions: LIVE_SESSIONS, now: NOW });
const modelOf = (issues: Issue[]) => deriveDispatch(snap(issues), PREFS);

const expectedVerb = (state: RootCause['state']): string | undefined => VERB_TABLE.find((v) => v.states.includes(state))?.command;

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
