import * as assert from 'assert';
import * as path from 'path';
import { RepositoryPorts, chooseRepository } from '../../../views/selectRepository';

const FOLDER = path.resolve('/work/app');

function ports(picked: string | undefined, existing: string[] = [], folder: string | undefined = FOLDER) {
  const written: string[] = [];
  const warnings: string[] = [];
  const p: RepositoryPorts = {
    workspaceFolder: folder,
    pickFolder: async () => picked,
    exists: (candidate) => existing.map((e) => path.resolve(e)).includes(path.resolve(candidate)),
    save: async (value) => void written.push(value),
    warn: (m) => void warnings.push(m),
  };
  return { p, written, warnings };
}

suite('chooseRepository: Select Bead Repository…', () => {
  test('picking a .beads folder saves that folder', async () => {
    const beads = path.resolve('/other/proj/.beads');
    const { p, written } = ports(beads, [beads]);
    assert.strictEqual(await chooseRepository(p), beads);
    assert.deepStrictEqual(written, [beads]);
  });

  test('picking a project directory that holds a .beads folder saves the .beads folder', async () => {
    const proj = path.resolve('/other/proj');
    const { p, written } = ports(proj, [path.join(proj, '.beads')]);
    assert.strictEqual(await chooseRepository(p), path.join(proj, '.beads'));
    assert.deepStrictEqual(written, [path.join(proj, '.beads')]);
  });

  test('a folder with no .beads in it is refused with a warning and nothing is saved', async () => {
    const { p, written, warnings } = ports(path.resolve('/other/empty'));
    assert.strictEqual(await chooseRepository(p), undefined);
    assert.deepStrictEqual(written, []);
    assert.strictEqual(warnings.length, 1);
  });

  test('cancelling the dialog saves nothing and says nothing', async () => {
    const { p, written, warnings } = ports(undefined);
    assert.strictEqual(await chooseRepository(p), undefined);
    assert.deepStrictEqual(written, []);
    assert.deepStrictEqual(warnings, []);
  });

  test('with no workspace folder open there is nowhere to save: it warns', async () => {
    const { p, written, warnings } = ports(path.resolve('/x/.beads'), [], undefined);
    assert.strictEqual(await chooseRepository(p), undefined);
    assert.deepStrictEqual(written, []);
    assert.strictEqual(warnings.length, 1);
  });
});
