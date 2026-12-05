import * as assert from 'assert';
import { failedSelection, planSelection, TestSelection } from '../../../dispatch/testSelection';

const counts = { host: 54, integration: 48, kit: 35, tooling: 80 };
const row = (tier: TestSelection['selected'][number]['tier'], file: string) => ({ file, tier, reasons: ['because'] });

suite('planSelection (bw-qhkb.5): the commands and the sentence a handoff check shows', () => {
  test('nothing selected: no commands, and the detail says every tier was skipped and why', () => {
    const p = planSelection({ everything: false, everythingBecause: [], selected: [], counts });
    assert.deepStrictEqual(p.commands, []);
    assert.strictEqual(p.detail, 'no integration tests selected: no changed file reaches them (skipped host 54, integration 48, tooling 80, kit 35)');
  });

  test('selected files become one command per tier, in host, integration, tooling, kit order; the rest are counted as skipped', () => {
    const p = planSelection({
      everything: false,
      everythingBecause: [],
      selected: [row('kit', 'kit/test/test-a.js'), row('host', 'src/test/suite/views/a.test.ts'), row('host', 'src/test/suite/b.test.ts'), row('integration', 'src/test/integration/c.test.ts')],
      counts,
    });
    assert.deepStrictEqual(p.commands, [
      'node scripts/run-selected.js host src/test/suite/views/a.test.ts src/test/suite/b.test.ts',
      'node scripts/run-selected.js integration src/test/integration/c.test.ts',
      'node scripts/run-selected.js kit kit/test/test-a.js',
    ]);
    assert.strictEqual(
      p.detail,
      'integration tests selected by what the change reaches, ran host 2 of 54 (a.test.ts, b.test.ts); integration 1 of 48 (c.test.ts); kit 1 of 35 (test-a.js); skipped host 52, integration 47, tooling 80, kit 34 (no changed file reaches them)',
    );
  });

  test('everything: the four whole-tier commands, with the first reasons', () => {
    const p = planSelection({ everything: true, everythingBecause: ['package.json: not placeable'], selected: [], counts });
    assert.deepStrictEqual(p.commands, ['npm run test:integration-host', 'npm run test:integration', 'npm run test:scripts', 'npm run test:kit']);
    assert.match(p.detail, /^every integration test ran, because the change could not be placed: package\.json: not placeable$/);
  });

  test('bw-fubm: a command the base list already ran is not planned again, and the other tiers still are', () => {
    const p = planSelection({ everything: true, everythingBecause: ['package.json: not placeable'], selected: [], counts }, ['npm run compile', 'npm test', 'npm run test:integration-host']);
    assert.deepStrictEqual(p.commands, ['npm run test:integration', 'npm run test:scripts', 'npm run test:kit']);
    assert.match(p.detail, /^every integration test ran, because the change could not be placed: package\.json: not placeable$/);
  });

  test('bw-fubm: a base list that names none of the planned commands changes nothing', () => {
    const p = planSelection({ everything: true, everythingBecause: ['x'], selected: [], counts }, ['npm run compile', 'npm test']);
    assert.strictEqual(p.commands.length, 4);
  });

  test('a selector that failed selects everything, naming the failure', () => {
    const p = planSelection(failedSelection('boom', counts));
    assert.strictEqual(p.commands.length, 4);
    assert.match(p.detail, /the selector failed: boom/);
  });
});
