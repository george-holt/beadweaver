import * as assert from 'assert';
import {
  askTimeoutSeconds,
  conflictResolutionEffort,
  conflictResolutionModel,
  currentBackend,
  mergeLandRetries,
  readPools,
  readPreferences,
  sessionCommandOverride,
  sessionMode,
  toggledRankSetting,
  verifyRetries,
} from '../../../dispatch/preferences';

const from = (values: Record<string, unknown>) => (key: string) => values[key];

suite('readPreferences', () => {
  test('unset settings give the documented defaults', () => {
    assert.deepStrictEqual(readPreferences(from({})), {
      rankMode: 'epic',
      cap: 30,
      gateLabels: ['needs-design', 'needs-decision'],
      staleAfterDays: 5,
      waitAlertMinutes: 120,
      retryBudget: 1,
      terminalLocation: 'panel',
      pools: { sessions: 30 },
    });
  });

  test('valid settings are used; ranking.epicMode priorityFirst is the priority rank mode', () => {
    const p = readPreferences(
      from({
        'lite.maxSessions': 4,
        'dispatch.gateLabels': ['hold'],
        'dispatch.staleAfterDays': 9,
        'dispatch.waitAlertMinutes': 30,
        'ranking.epicMode': 'priorityFirst',
        'sessions.terminalLocation': 'editor',
        'lite.verifyRetries': 3,
      }),
    );
    assert.deepStrictEqual(p, { rankMode: 'priority', cap: 4, gateLabels: ['hold'], staleAfterDays: 9, waitAlertMinutes: 30, retryBudget: 3, terminalLocation: 'editor', pools: { sessions: 4 } });
  });

  test('invalid values fall back to the defaults; non-string and blank gate labels are dropped', () => {
    const p = readPreferences(
      from({
        'lite.maxSessions': 0,
        'dispatch.gateLabels': ['ok', 3, '  '],
        'dispatch.staleAfterDays': -1,
        'dispatch.waitAlertMinutes': -1,
        'ranking.epicMode': 'nonsense',
        'sessions.terminalLocation': 'moon',
      }),
    );
    assert.deepStrictEqual(p, { rankMode: 'epic', cap: 30, gateLabels: ['ok'], staleAfterDays: 5, waitAlertMinutes: 120, retryBudget: 1, terminalLocation: 'panel', pools: { sessions: 30 } });
    assert.strictEqual(readPreferences(from({ 'lite.maxSessions': 2.5 })).cap, 30);
    assert.strictEqual(readPreferences(from({ 'lite.maxSessions': 50 })).cap, 50);
    assert.deepStrictEqual(readPreferences(from({ 'dispatch.gateLabels': 'x' })).gateLabels, ['needs-design', 'needs-decision']);
  });

  test('dispatch.waitAlertMinutes (bw-hjrn.3): default 120, a configured value is used', () => {
    assert.strictEqual(readPreferences(from({})).waitAlertMinutes, 120);
    assert.strictEqual(readPreferences(from({ 'dispatch.waitAlertMinutes': 45 })).waitAlertMinutes, 45);
    for (const bad of [0, -1, 1.5, 'x', null]) {
      assert.strictEqual(readPreferences(from({ 'dispatch.waitAlertMinutes': bad })).waitAlertMinutes, 120, String(bad));
    }
  });

  test('retryBudget (bw-vczt.12) mirrors lite.verifyRetries, including its 0-turns-retry-off default', () => {
    assert.strictEqual(readPreferences(from({})).retryBudget, 1);
    assert.strictEqual(readPreferences(from({ 'lite.verifyRetries': 3 })).retryBudget, 3);
    assert.strictEqual(readPreferences(from({ 'lite.verifyRetries': 0 })).retryBudget, 0);
  });
});

suite('sessionCommandOverride', () => {
  test('off by default: unset, blank or non-string reads as no override', () => {
    assert.strictEqual(sessionCommandOverride(from({})), undefined);
    assert.strictEqual(sessionCommandOverride(from({ 'lite.sessionCommand': '  ' })), undefined);
    assert.strictEqual(sessionCommandOverride(from({ 'lite.sessionCommand': 3 })), undefined);
  });

  test('a non-blank string is the override, trimmed', () => {
    assert.strictEqual(sessionCommandOverride(from({ 'lite.sessionCommand': ' node fake.js {id} ' })), 'node fake.js {id}');
  });
});

suite('toggledRankSetting', () => {
  test('flips ranking.epicMode between epicFirst and priorityFirst, and an unset or invalid value counts as epicFirst', () => {
    assert.strictEqual(toggledRankSetting(from({ 'ranking.epicMode': 'epicFirst' })), 'priorityFirst');
    assert.strictEqual(toggledRankSetting(from({ 'ranking.epicMode': 'priorityFirst' })), 'epicFirst');
    assert.strictEqual(toggledRankSetting(from({})), 'priorityFirst');
    assert.strictEqual(toggledRankSetting(from({ 'ranking.epicMode': 'bogus' })), 'priorityFirst');
  });

  test('the value it returns reads back as the opposite rank mode', () => {
    const before = readPreferences(from({}));
    const after = readPreferences(from({ 'ranking.epicMode': toggledRankSetting(from({})) }));
    assert.notStrictEqual(after.rankMode, before.rankMode);
  });
});

suite('verifyRetries (bw-rdcs.5 AC1)', () => {
  test('default is one retry when unset, and for anything that is not a non-negative integer', () => {
    assert.strictEqual(verifyRetries(from({})), 1);
    for (const bad of [-1, 1.5, '2', null, NaN]) {
      assert.strictEqual(verifyRetries(from({ 'lite.verifyRetries': bad })), 1, String(bad));
    }
  });

  test('a configured count is used; 0 turns the retry off', () => {
    assert.strictEqual(verifyRetries(from({ 'lite.verifyRetries': 3 })), 3);
    assert.strictEqual(verifyRetries(from({ 'lite.verifyRetries': 0 })), 0);
  });
});

suite('askTimeoutSeconds (bw-qjxw.1)', () => {
  test('default is 120 s when unset, and for anything that is not a non-negative number', () => {
    assert.strictEqual(askTimeoutSeconds(from({})), 120);
    for (const bad of [-1, '30', null, NaN, Infinity]) {
      assert.strictEqual(askTimeoutSeconds(from({ 'lite.askTimeoutSeconds': bad })), 120, String(bad));
    }
  });

  test('a configured value is used; 0 denies as soon as VS Code is unreachable', () => {
    assert.strictEqual(askTimeoutSeconds(from({ 'lite.askTimeoutSeconds': 600 })), 600);
    assert.strictEqual(askTimeoutSeconds(from({ 'lite.askTimeoutSeconds': 0 })), 0);
  });
});

suite('sessionMode (bw-zfkb.2)', () => {
  test('terminal is the default: unset, blank or any unknown value', () => {
    assert.strictEqual(sessionMode(from({})), 'terminal');
    assert.strictEqual(sessionMode(from({ 'lite.sessionMode': '' })), 'terminal');
    assert.strictEqual(sessionMode(from({ 'lite.sessionMode': 'headless' })), 'terminal');
    assert.strictEqual(sessionMode(from({ 'lite.sessionMode': 7 })), 'terminal');
  });

  test('background is honoured, and terminal explicitly', () => {
    assert.strictEqual(sessionMode(from({ 'lite.sessionMode': 'background' })), 'background');
    assert.strictEqual(sessionMode(from({ 'lite.sessionMode': 'terminal' })), 'terminal');
  });
});

suite('currentBackend (bw-hs8.6, backend selection AC1)', () => {
  test('unset reads as lite; a configured backend is honoured', () => {
    assert.strictEqual(currentBackend(from({})), 'lite');
    assert.strictEqual(currentBackend(from({ backend: 'gasCity' })), 'gasCity');
    assert.strictEqual(currentBackend(from({ backend: 'bogus' })), 'lite');
  });
});

suite('readPools (bw-hjrn.4)', () => {
  test('unset: just the implicit sessions pool, sized to the cap', () => {
    assert.deepStrictEqual(readPools(from({}), 30), { sessions: 30 });
  });

  test('declared pools are added; sessions can be overridden too', () => {
    assert.deepStrictEqual(readPools(from({ pools: { gpu: 1, 'local-model': 2 } }), 30), { sessions: 30, gpu: 1, 'local-model': 2 });
    assert.deepStrictEqual(readPools(from({ pools: { sessions: 10 } }), 30), { sessions: 10 });
  });

  test('an invalid entry (not a positive integer) is dropped; an invalid setting value leaves only the default', () => {
    assert.deepStrictEqual(readPools(from({ pools: { gpu: 0, cpu: -1, bad: 'x', ok: 2 } }), 5), { sessions: 5, ok: 2 });
    for (const bad of [null, 'x', 7, ['gpu']]) {
      assert.deepStrictEqual(readPools(from({ pools: bad }), 5), { sessions: 5 }, String(bad));
    }
  });

  test('readPreferences wires it through', () => {
    assert.deepStrictEqual(readPreferences(from({ 'lite.maxSessions': 10, pools: { gpu: 1 } })).pools, { sessions: 10, gpu: 1 });
  });

  test('an undeclared pool:plan-x label yields size 1 (bw-sstr.1)', () => {
    const sizes = readPools(from({}), 30);
    assert.strictEqual(sizes['plan-ajwn-1'], 1);
    assert.strictEqual(sizes['plan-anything'], 1);
  });

  test('a declared plan-* pool keeps its declared size, not the size-1 default (bw-sstr.1)', () => {
    const sizes = readPools(from({ pools: { 'plan-ajwn-1': 3 } }), 30);
    assert.strictEqual(sizes['plan-ajwn-1'], 3);
  });

  test('other undeclared pools (not plan-*) stay unconstrained (bw-sstr.1)', () => {
    const sizes = readPools(from({}), 30);
    assert.strictEqual(sizes['gpu'], undefined);
    assert.strictEqual(sizes['other-undeclared'], undefined);
  });

  test('the plan-* default is lookup-only: it does not appear in Object.keys (the pools chip still lists only declared pools, bw-sstr.1)', () => {
    const sizes = readPools(from({}), 30);
    assert.deepStrictEqual(Object.keys(sizes), ['sessions']);
    assert.deepStrictEqual(sizes, { sessions: 30 });
  });
});

suite('mergeLandRetries (bw-hvjk AC1)', () => {
  test('unset: the default of 3', () => {
    assert.strictEqual(mergeLandRetries(from({})), 3);
  });

  test('a valid cap is used; under 1 falls back to the default', () => {
    assert.strictEqual(mergeLandRetries(from({ 'lite.mergeLandRetries': 5 })), 5);
    for (const bad of [0, -1, 1.5, 'x', null]) {
      assert.strictEqual(mergeLandRetries(from({ 'lite.mergeLandRetries': bad })), 3, String(bad));
    }
  });
});

suite('conflictResolutionModel / conflictResolutionEffort (bw-hvjk AC3)', () => {
  test('unset: the documented defaults (sonnet, medium)', () => {
    assert.strictEqual(conflictResolutionModel(from({})), 'sonnet');
    assert.strictEqual(conflictResolutionEffort(from({})), 'medium');
  });

  test('a configured model is used as given; blank or non-string falls back', () => {
    assert.strictEqual(conflictResolutionModel(from({ 'lite.conflictResolutionModel': 'opus' })), 'opus');
    for (const bad of ['', '   ', 7, null]) {
      assert.strictEqual(conflictResolutionModel(from({ 'lite.conflictResolutionModel': bad })), 'sonnet', String(bad));
    }
  });

  test('effort is restricted to the known levels; anything else falls back', () => {
    for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
      assert.strictEqual(conflictResolutionEffort(from({ 'lite.conflictResolutionEffort': level })), level);
    }
    for (const bad of ['ultra', '', 7, null]) {
      assert.strictEqual(conflictResolutionEffort(from({ 'lite.conflictResolutionEffort': bad })), 'medium', String(bad));
    }
  });
});
