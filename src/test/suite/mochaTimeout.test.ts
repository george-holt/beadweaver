import * as assert from 'assert';

/**
 * bw-wxxb: the first run after a fresh install intermittently failed real-git suites on mocha's
 * default 2 s timeout (cold process spawn and disk). The runner (suite/index.ts) must give tests
 * a default that survives a cold, loaded machine; a genuine hang still fails, just later.
 */
suite('mocha runner defaults (bw-wxxb)', function () {
  test('default per-test timeout leaves headroom for cold real-git and real-bd tests', function () {
    assert.ok(this.timeout() >= 30000, `default timeout is ${this.timeout()} ms`);
  });
});
