'use strict';

const assert = require('node:assert');
const { test } = require('node:test');
const { SCENARIOS, takeScenario } = require('./capture-scenarios.js');

test('a scenario name is taken out of the arguments and names its script, output and builds', () => {
  const { scenario, argv } = takeScenario(['main-authority', '--keep']);
  assert.strictEqual(scenario.name, 'main-authority');
  assert.strictEqual(scenario.script, 'out/demo/capture-main-authority.js');
  assert.strictEqual(scenario.out, 'docs/demos/bw-mjzh');
  assert.deepStrictEqual(argv, ['--keep']);
});

test('compile:tests (which wipes out/) comes before compile:demo', () => {
  const { prepare } = SCENARIOS['main-authority'];
  assert.ok(prepare.indexOf('compile:tests') < prepare.indexOf('compile:demo'));
});

test('no name, or a workspace path, leaves the arguments alone (the cockpit capture)', () => {
  assert.deepStrictEqual(takeScenario([]), { scenario: undefined, argv: [] });
  assert.deepStrictEqual(takeScenario(['/some/bw-demo', '--keep']), { scenario: undefined, argv: ['/some/bw-demo', '--keep'] });
  assert.strictEqual(takeScenario(['toString']).scenario, undefined, 'a property of Object is not a scenario');
});
