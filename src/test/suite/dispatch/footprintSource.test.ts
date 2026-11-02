import * as assert from 'assert';
import { footprintOf } from '../../../dispatch/footprintSource';

const DESC = 'Do the thing.\n\nFootprint: src/a.ts, src/b/**, docs/x.md. No src/ changes.\n';

suite('footprintSource', () => {
  test('metadata only', () => {
    assert.deepStrictEqual(footprintOf({ metadata: { footprint: '["src/m.ts"]' } }), ['src/m.ts']);
    assert.deepStrictEqual(footprintOf({ metadata: { footprint: ['src/m.ts'] } }), ['src/m.ts']);
  });

  test('description line only; trailing prose ignored', () => {
    assert.deepStrictEqual(footprintOf({ description: DESC }), ['src/a.ts', 'src/b/**', 'docs/x.md']);
    assert.deepStrictEqual(footprintOf({ description: 'Footprint: src/only.ts.' }), ['src/only.ts']);
  });

  test('both: metadata wins', () => {
    assert.deepStrictEqual(footprintOf({ description: DESC, metadata: { footprint: '["src/m.ts"]' } }), ['src/m.ts']);
  });

  test('branch files replace both', () => {
    assert.deepStrictEqual(
      footprintOf({ description: DESC, metadata: { footprint: '["src/m.ts"]' } }, ['src/real.ts', 'README.md']),
      ['src/real.ts', 'README.md'],
    );
  });

  test('none: empty list, not an error', () => {
    assert.deepStrictEqual(footprintOf({}), []);
    assert.deepStrictEqual(footprintOf({ description: 'no line here' }, []), []);
    assert.deepStrictEqual(footprintOf({ metadata: { footprint: 'garbage' } }), []);
  });
});
