import * as assert from 'assert';
import { INTEGRATION_TIER_TIMEOUT_MS, KIT_TIER_TIMEOUT_MS, timeoutForCommand } from '../../../dispatch/verifyWorkspace';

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
