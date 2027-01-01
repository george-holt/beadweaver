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

  test('bw-rhme: a selection too large for one command becomes several per tier, each file in exactly one of them', () => {
    const kit = Array.from({ length: 60 }, (_, i) => `kit/test/test-${i}.js`);
    const integration = Array.from({ length: 80 }, (_, i) => `src/test/integration/f${i}.test.ts`);
    const p = planSelection({
      everything: false,
      everythingBecause: [],
      selected: [...kit.map((f) => row('kit', f)), ...integration.map((f) => row('integration', f))],
      counts: { host: 0, integration: 80, kit: 60, tooling: 0 },
    });
    for (const [tier, files] of [['kit', kit], ['integration', integration]] as const) {
      const commands = p.commands.filter((c) => c.startsWith(`node scripts/run-selected.js ${tier} `));
      assert.ok(commands.length > 1, `${tier} is split`);
      assert.deepStrictEqual(commands.flatMap((c) => c.split(' ').slice(3)).sort(), [...files].sort());
    }
    assert.match(p.detail, /integration 80 of 80 \(.*\) in \d commands/);
  });

  test('bw-vrcp AC1/AC2: a change that cannot be placed plans no command, and the detail says integration tests did not run and why', () => {
    const p = planSelection({ everything: true, everythingBecause: ['package.json: not placeable'], selected: [], counts });
    assert.deepStrictEqual(p.commands, []);
    assert.match(p.detail, /^integration tests not run \(only compile and the unit tests\): the change could not be placed: package\.json: not placeable; /);
    assert.match(p.detail, /after landing on main/);
  });

  test('bw-vrcp AC1/AC2: a selector that failed plans no command, naming the failure', () => {
    const p = planSelection(failedSelection('boom', counts));
    assert.deepStrictEqual(p.commands, []);
    assert.match(p.detail, /integration tests not run/);
    assert.match(p.detail, /the selector failed: boom/);
  });
});
