import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { STATE_LABEL } from '../../../views/dispatchPanelModel';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/** Every non-test source file under `dir`, relative to ROOT. */
function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) {
      return rel === path.join('src', 'test') ? [] : sources(rel);
    }
    return e.name.endsWith('.ts') ? [rel] : [];
  });
}

// dispatch-needs-merge has one name everywhere it is shown: "Ready to merge" (bw-vcua).
suite('the dispatch-needs-merge state is called Ready to merge', () => {
  test('the panel tile label', () => {
    assert.strictEqual(STATE_LABEL['awaiting-merge'], 'Ready to merge');
  });

  test('no source file or package.json says "awaiting merge"', () => {
    const hits = [...sources('src'), 'package.json'].filter((f) => /awaiting merge/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    assert.deepStrictEqual(hits, []);
  });
});
