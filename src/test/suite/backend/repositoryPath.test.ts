import * as assert from 'assert';
import * as path from 'path';
import { resolveBeadsRoot } from '../../../backend/repositoryPath';

const FOLDER = path.resolve('/work/app');

suite('resolveBeadsRoot: beadweaver.repository.path', () => {
  test('unset, empty or blank: the workspace folder itself', () => {
    for (const v of [undefined, '', '   ']) {
      assert.strictEqual(resolveBeadsRoot(v, FOLDER), FOLDER);
    }
  });

  test('an absolute .beads folder resolves to the directory that holds it (where bd runs)', () => {
    const beads = path.resolve('/elsewhere/proj/.beads');
    assert.strictEqual(resolveBeadsRoot(beads, FOLDER), path.resolve('/elsewhere/proj'));
  });

  test('a relative .beads folder is relative to the workspace folder', () => {
    assert.strictEqual(resolveBeadsRoot('../other/.beads', FOLDER), path.resolve('/work/other'));
    assert.strictEqual(resolveBeadsRoot('.beads', FOLDER), FOLDER);
  });

  test('a trailing separator is ignored', () => {
    assert.strictEqual(resolveBeadsRoot(path.resolve('/p/.beads') + path.sep, FOLDER), path.resolve('/p'));
  });

  test('a path that is not a .beads folder is taken as the project directory', () => {
    assert.strictEqual(resolveBeadsRoot(path.resolve('/p/proj'), FOLDER), path.resolve('/p/proj'));
  });
});
