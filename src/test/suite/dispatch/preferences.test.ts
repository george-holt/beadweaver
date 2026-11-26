import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  capacityReserve,
  currentBackend,
  mergeFixRetries,
  mergeBatchSize,
  mergeLandRetries,
  readPools,
  readPreferences,
  sessionCommandOverride,
  toggledRankSetting,
  verifyRetries,
  verifyStartMs,
  withUserScopeCap,
} from '../../../dispatch/preferences';

const from = (values: Record<string, unknown>) => (key: string) => values[key];

suite('readPreferences', () => {
  test('unset settings give the documented defaults', () => {
    assert.deepStrictEqual(readPreferences(from({})), {
      rankMode: 'epic',
      cap: 8,
      gateLabels: ['needs-design', 'needs-decision'],
      staleAfterDays: 5,
      waitAlertMinutes: 120,
      retryBudget: 1,
      mergeFixBudget: 2,
      terminalLocation: 'panel',
      pools: { sessions: 8 },
      capacityReserve: { windowPercent: 15, weekPercent: 10 },
      rankWeights: { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 },
      apiCost: { priceMultiplier: 1, reservePercent: 10 },
    });
  });

  test('ranking.weights: a preset name or an object is read, and a bad value falls back to Value-first (bw-1wr.14)', () => {
    const w = (v: unknown) => readPreferences(from({ 'ranking.weights': v })).rankWeights;
    assert.deepStrictEqual(w('equal'), { value: 1, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 });
    assert.deepStrictEqual(w('unblock-first'), { value: 1, flywheel: 1, unblocks: 2, inflight: 1, age: 0.5 });
    assert.deepStrictEqual(w('value-first'), { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 });
    assert.deepStrictEqual(w({ value: 3, age: 0 }), { value: 3, flywheel: 1, unblocks: 1, inflight: 1, age: 0 });
    assert.deepStrictEqual(w({ value: -1, flywheel: 'x' }), { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 });
    for (const bad of ['nonsense', 7, null, ['equal']]) {
      assert.deepStrictEqual(w(bad), { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 }, String(bad));
    }
  });

  test('ranking.weights and its three presets are declared in package.json (bw-1wr.14)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const decl = pkg.contributes.configuration.properties['beadweaver.ranking.weights'];
    assert.deepStrictEqual(decl.enum, ['value-first', 'equal', 'unblock-first']);
    assert.strictEqual(decl.default, 'value-first');
  });

  test('valid settings are used; ranking.epicMode priorityFirst is the priority rank mode', () => {
    const p = readPreferences(
      from({
        'lite.maxSessions': 4,
        'dispatch.gateLabels': ['hold'],
        'dispatch.staleAfterDays': 9,
        'dispatch.waitAlertMinutes': 30,
        'ranking.epicMode': 'priorityFirst',
        'lite.terminalLocation': 'editor',
        'lite.verifyRetries': 3,
        'lite.mergeFixRetries': 1,
      }),
    );
    assert.deepStrictEqual(p, { rankMode: 'priority', cap: 4, gateLabels: ['hold'], staleAfterDays: 9, waitAlertMinutes: 30, retryBudget: 3, mergeFixBudget: 1, terminalLocation: 'editor', pools: { sessions: 4 }, capacityReserve: { windowPercent: 15, weekPercent: 10 }, rankWeights: { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 }, apiCost: { priceMultiplier: 1, reservePercent: 10 } });
  });

  test('invalid values fall back to the defaults; non-string and blank gate labels are dropped', () => {
    const p = readPreferences(
      from({
        'lite.maxSessions': 0,
        'dispatch.gateLabels': ['ok', 3, '  '],
        'dispatch.staleAfterDays': -1,
        'dispatch.waitAlertMinutes': -1,
        'ranking.epicMode': 'nonsense',
        'lite.terminalLocation': 'moon',
      }),
    );
    assert.deepStrictEqual(p, { rankMode: 'epic', cap: 8, gateLabels: ['ok'], staleAfterDays: 5, waitAlertMinutes: 120, retryBudget: 1, mergeFixBudget: 2, terminalLocation: 'panel', pools: { sessions: 8 }, capacityReserve: { windowPercent: 15, weekPercent: 10 }, rankWeights: { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 }, apiCost: { priceMultiplier: 1, reservePercent: 10 } });
    assert.strictEqual(readPreferences(from({ 'lite.maxSessions': 2.5 })).cap, 8);
    assert.strictEqual(readPreferences(from({ 'lite.maxSessions': 50 })).cap, 50);
    assert.deepStrictEqual(readPreferences(from({ 'dispatch.gateLabels': 'x' })).gateLabels, ['needs-design', 'needs-decision']);
  });

  test('the cap and the sessions pool are the lite.maxSessions setting; no other argument can override it (bw-yava)', () => {
    const p = (readPreferences as (read: (key: string) => unknown, ...rest: unknown[]) => ReturnType<typeof readPreferences>)(from({ 'lite.maxSessions': 3 }), 12);
    assert.strictEqual(p.cap, 3);
    assert.deepStrictEqual(p.pools, { sessions: 3 });
  });

  test('withUserScopeCap (bw-yava): the cap is the user/global value, so a repo .vscode/settings.json (workspace scope) cannot change it', () => {
    const fallback = from({ 'lite.maxSessions': 99, 'dispatch.staleAfterDays': 9 });
    const inspect = (value: { globalValue?: unknown; workspaceValue?: unknown; workspaceFolderValue?: unknown; defaultValue?: unknown } | undefined) => (key: string) => (key === 'lite.maxSessions' ? value : undefined);
    // The user set 4 in Settings; the repo's committed file says 30: 4 is in effect.
    assert.strictEqual(readPreferences(withUserScopeCap(from({ 'lite.maxSessions': 30 }), inspect({ globalValue: 4, workspaceValue: 30, defaultValue: 8 }))).cap, 4);
    // Nothing set by the user: the declared default, 8, even if the repo says otherwise.
    assert.strictEqual(readPreferences(withUserScopeCap(from({ 'lite.maxSessions': 30 }), inspect({ workspaceFolderValue: 30, defaultValue: 8 }))).cap, 8);
    assert.strictEqual(readPreferences(withUserScopeCap(from({ 'lite.maxSessions': 30 }), inspect(undefined))).cap, 8);
    // Every other key still comes from the plain reader.
    assert.strictEqual(readPreferences(withUserScopeCap(fallback, inspect({ globalValue: 5 }))).staleAfterDays, 9);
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

suite('The one-answer box, Connect, Send back and background mode are gone (bw-eptd.7 AC1)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));

  test('answerQuestion, connectBead, sendBackBead and beadweaver.lite.sessionMode are absent from package.json', () => {
    const everywhere = JSON.stringify(manifest);
    for (const name of ['answerQuestion', 'connectBead', 'sendBackBead', 'beadweaver.lite.sessionMode']) {
      assert.ok(!everywhere.includes(name), `${name} is still in package.json`);
    }
  });

  test('the Lite ask deadline setting is gone too: a Lite session asks in its own terminal', () => {
    assert.strictEqual(manifest.contributes.configuration.properties['beadweaver.lite.askTimeoutSeconds'], undefined);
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

suite('mergeBatchSize (bw-vvke)', () => {
  test('unset: 1, batching off', () => {
    assert.strictEqual(mergeBatchSize(from({})), 1);
  });

  test('a valid size is used; under 1 or not an integer falls back to 1', () => {
    assert.strictEqual(mergeBatchSize(from({ 'lite.mergeBatchSize': 4 })), 4);
    for (const bad of [0, -2, 2.5, 'x', null]) {
      assert.strictEqual(mergeBatchSize(from({ 'lite.mergeBatchSize': bad })), 1, String(bad));
    }
  });
});

suite('mergeFixRetries (bw-eptd.8)', () => {
  test('unset: the documented default, 2', () => {
    assert.strictEqual(mergeFixRetries(from({})), 2);
  });

  test('0 turns it off; a negative or non-integer value falls back to the default', () => {
    assert.strictEqual(mergeFixRetries(from({ 'lite.mergeFixRetries': 0 })), 0);
    assert.strictEqual(mergeFixRetries(from({ 'lite.mergeFixRetries': 5 })), 5);
    for (const bad of [-1, 1.5, 'x', null]) {
      assert.strictEqual(mergeFixRetries(from({ 'lite.mergeFixRetries': bad })), 2, String(bad));
    }
  });
});

suite('verifyStartSeconds (bw-xncg.2)', () => {
  test('verifyStartSeconds unset: 60 s, in ms; a positive integer is taken; anything else falls back to the default', () => {
    assert.strictEqual(verifyStartMs(from({})), 60_000);
    assert.strictEqual(verifyStartMs(from({ 'lite.verifyStartSeconds': 5 })), 5000);
    for (const bad of [0, -1, 1.5, 'x', null]) {
      assert.strictEqual(verifyStartMs(from({ 'lite.verifyStartSeconds': bad })), 60_000, String(bad));
    }
  });
});

suite('capacityReserve (bw-hjrn.7)', () => {
  test('unset: README section 6 defaults, 15% of the window and 10% of the week', () => {
    assert.deepStrictEqual(capacityReserve(from({})), { windowPercent: 15, weekPercent: 10 });
  });

  test('configured values are read from capacity.windowReservePercent and capacity.weekReservePercent; 0 is no reserve', () => {
    assert.deepStrictEqual(capacityReserve(from({ 'capacity.windowReservePercent': 20, 'capacity.weekReservePercent': 0 })), { windowPercent: 20, weekPercent: 0 });
  });

  test('a value that is not a number from 0 up to 100 falls back to its default', () => {
    for (const bad of [-1, 100, 150, '20', null, NaN, Infinity]) {
      assert.deepStrictEqual(capacityReserve(from({ 'capacity.windowReservePercent': bad, 'capacity.weekReservePercent': bad })), { windowPercent: 15, weekPercent: 10 }, String(bad));
    }
  });

  test('package.json declares both settings with the same defaults', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const props = manifest.contributes.configuration.properties;
    assert.strictEqual(props['beadweaver.capacity.windowReservePercent'].default, 15);
    assert.strictEqual(props['beadweaver.capacity.weekReservePercent'].default, 10);
  });
});
