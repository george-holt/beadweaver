import * as assert from 'assert';
import * as path from 'path';
import * as conventions from '../../../dispatch/conventions';

// bw-mhaj: the kit's hooks are plain JS and cannot import conventions.ts, so kit/hooks/lib/dispatch-labels.js spells
// the dispatch-* label names it needs once. Every entry there must equal the constant of the same name here.
const kitLabels = require(path.join(__dirname, '..', '..', '..', '..', 'kit', 'hooks', 'lib', 'dispatch-labels.js')) as {
  LABELS: Record<string, string>;
};

/** The names in `kit` whose value differs from (or is missing in) `source`: one message each. Pure. */
function mismatches(kit: Record<string, string>, source: Record<string, unknown>): string[] {
  return Object.entries(kit)
    .filter(([name, value]) => source[name] !== value)
    .map(([name, value]) => `${name}: kit has '${value}', conventions.ts has ${JSON.stringify(source[name])}`);
}

suite('labelParity: kit dispatch-labels.js equals conventions.ts (bw-mhaj)', () => {
  test('the kit names at least one label', () => {
    assert.ok(Object.keys(kitLabels.LABELS).length > 0);
  });

  test('every kit label equals its constant in conventions.ts', () => {
    assert.deepStrictEqual(mismatches(kitLabels.LABELS, conventions as unknown as Record<string, unknown>), []);
  });

  test('mismatch fixture: a drifted value and a name conventions.ts lacks are both reported', () => {
    const drifted = { ...kitLabels.LABELS, LABEL_RUNNING: 'dispatch-runing', LABEL_NO_SUCH: 'dispatch-no-such' };
    const found = mismatches(drifted, conventions as unknown as Record<string, unknown>);
    assert.strictEqual(found.length, 2);
    assert.ok(found.some((m) => m.startsWith('LABEL_RUNNING:')));
    assert.ok(found.some((m) => m.startsWith('LABEL_NO_SUCH:')));
  });
});
