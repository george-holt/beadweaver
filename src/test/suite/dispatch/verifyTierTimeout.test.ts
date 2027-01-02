import * as assert from 'assert';
import { killedByTimeout } from '../../../dispatch/verify';
import { commandLimit, INTEGRATION_TIER_TIMEOUT_MS, KIT_TIER_TIMEOUT_MS, timedOutLine, timeoutForCommand } from '../../../dispatch/verifyWorkspace';
import { parseProjectSettings } from '../../../settings/projectSettings';
import { resolveSettings } from '../../../settings/settingsLayers';

const TEN_MIN = 10 * 60 * 1000;

suite('timeoutForCommand (bw-uwqd): verify limits per tier', () => {
  test('kit tier commands get the kit limit, past the old 600 s', () => {
    assert.strictEqual(timeoutForCommand('npm run test:kit'), KIT_TIER_TIMEOUT_MS);
    assert.strictEqual(timeoutForCommand('node scripts/run-selected.js kit a.js b.js'), KIT_TIER_TIMEOUT_MS);
    assert.ok(KIT_TIER_TIMEOUT_MS > TEN_MIN);
  });

  test('integration tier commands get the integration limit', () => {
    assert.strictEqual(timeoutForCommand('npm run test:integration'), INTEGRATION_TIER_TIMEOUT_MS);
    assert.strictEqual(timeoutForCommand('npm run test:integration-host'), INTEGRATION_TIER_TIMEOUT_MS);
    assert.strictEqual(timeoutForCommand('node scripts/run-selected.js integration x.test.ts'), INTEGRATION_TIER_TIMEOUT_MS);
    assert.strictEqual(timeoutForCommand('node scripts/run-selected.js host y.test.ts'), INTEGRATION_TIER_TIMEOUT_MS);
  });

  // Observed whole-tier wall times in verify and session runs (bw-uwqd bead text; Z:/beadweaver/test-results/runs.jsonl,
  // verify logs of bw-sreq, bw-qmry). The 600 s runs were killed, so the real totals were higher still.
  const KIT_OBSERVED_S = [414, 438, 584, 503, 597];
  const INTEGRATION_OBSERVED_S = [485, 547, 599];
  const HEADROOM = 1.5; // room to spare on a busy machine

  test('kit limit clears the slowest observed kit run by 1.5x (AC1)', () => {
    assert.ok(KIT_TIER_TIMEOUT_MS / 1000 >= Math.max(...KIT_OBSERVED_S) * HEADROOM);
  });

  test('integration limit clears the slowest observed integration run by 1.5x (AC1)', () => {
    assert.ok(INTEGRATION_TIER_TIMEOUT_MS / 1000 >= Math.max(...INTEGRATION_OBSERVED_S) * HEADROOM);
  });

  test('the old 600 s limit would not have (guards the premise)', () => {
    assert.ok(TEN_MIN / 1000 < Math.max(...KIT_OBSERVED_S) * HEADROOM);
    assert.ok(TEN_MIN / 1000 < Math.max(...INTEGRATION_OBSERVED_S) * HEADROOM);
  });

  test('other commands keep the default', () => {
    assert.strictEqual(timeoutForCommand('npm test'), TEN_MIN);
    assert.strictEqual(timeoutForCommand('npm run test:scripts'), TEN_MIN);
    assert.strictEqual(timeoutForCommand('npm run compile'), TEN_MIN);
  });
});

suite('commandLimit (bw-nfrt): a time limit per command or tier from the settings', () => {
  const minutes = (n: number): number => n * 60 * 1000;

  test('a command named in gateTimeouts gets its own limit, the others keep 10 minutes', () => {
    const set = { 'npm test': 25 };
    assert.strictEqual(commandLimit('npm test', set).ms, minutes(25));
    assert.strictEqual(commandLimit('npm run compile', set).ms, TEN_MIN);
  });

  test('a tier name covers every command of that tier, the selected-files ones too', () => {
    const set = { kit: 45, integration: 40 };
    assert.strictEqual(commandLimit('node scripts/run-selected.js kit a.js b.js', set).ms, minutes(45));
    assert.strictEqual(commandLimit('npm run test:kit', set).ms, minutes(45));
    assert.strictEqual(commandLimit('node scripts/run-selected.js host y.test.ts', set).ms, minutes(40));
    assert.strictEqual(commandLimit('npm run test:integration', set).ms, minutes(40));
  });

  test('a tier name covers that tier\'s shards (bw-rhme)', () => {
    assert.strictEqual(commandLimit('npm run test:kit:2', { kit: 45 }).ms, minutes(45));
    assert.strictEqual(commandLimit('npm run test:integration:3', { integration: 40 }).ms, minutes(40));
  });

  test('the exact command wins over its tier, and a setting can be shorter than the built-in limit', () => {
    assert.strictEqual(commandLimit('npm run test:kit', { kit: 45, 'npm run test:kit': 5 }).ms, minutes(5));
  });

  test('an unset tier command keeps its built-in limit', () => {
    assert.strictEqual(commandLimit('npm run test:kit', {}).ms, KIT_TIER_TIMEOUT_MS);
    assert.strictEqual(commandLimit('npm run test:integration').ms, INTEGRATION_TIER_TIMEOUT_MS);
  });

  test('gateTimeouts is read from the project settings, keeping only positive minutes', () => {
    assert.deepStrictEqual(parseProjectSettings({ gateTimeouts: { kit: 45, 'npm test': 0, x: '5', ' ': 3 } }).gateTimeouts, { kit: 45 });
    assert.strictEqual(parseProjectSettings({}).gateTimeouts, undefined);
    assert.deepStrictEqual(resolveSettings({ repo: { gateTimeouts: { kit: 45 } } }).settings.gateTimeouts, { kit: 45 });
    assert.deepStrictEqual(resolveSettings({ local: { gateTimeouts: { kit: 50 } }, repo: { gateTimeouts: { kit: 45 } } }).settings.gateTimeouts, { kit: 50 });
  });

  test('a timed-out command says which limit it hit, and still reads as a timeout', () => {
    const cases: [string, Record<string, number>, RegExp][] = [
      ['npm test', {}, /10 min, the default limit/],
      ['npm test', { 'npm test': 25 }, /25 min, gateTimeouts\["npm test"\]/],
      ['npm run test:kit', { kit: 45 }, /45 min, gateTimeouts\["kit"\]/],
      ['npm run test:kit', {}, /30 min, the built-in kit limit/],
    ];
    for (const [command, set, says] of cases) {
      const line = timedOutLine(commandLimit(command, set));
      assert.match(line, says);
      assert.ok(killedByTimeout(`some output\n${line}`), line);
    }
  });
});
