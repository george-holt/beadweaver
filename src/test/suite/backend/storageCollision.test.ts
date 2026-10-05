import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { findCollisions, readStorageProfile } from '../../../backend/storageCollision';
import { BackendError } from '../../../backend/types';

/** A folder with a `.beads` holding the given metadata.json and (optionally) config.yaml. */
function folder(metadata: Record<string, unknown> | undefined, config?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-collide-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  if (metadata) {
    fs.writeFileSync(path.join(dir, '.beads', 'metadata.json'), JSON.stringify(metadata));
  }
  if (config !== undefined) {
    fs.writeFileSync(path.join(dir, '.beads', 'config.yaml'), config);
  }
  return dir;
}

const SHARED = 'dolt.shared-server: true\n';
const shared = (project_id: string, dolt_database = 'aa') => folder({ dolt_mode: 'server', dolt_database, project_id }, SHARED);

suite('storage collision preflight', () => {
  test('two shared-server folders with one database and different project ids collide', () => {
    const g1 = shared('a422a0fd');
    const g3 = shared('ea20e7b9');
    const found = findCollisions([readStorageProfile(g1)!, readStorageProfile(g3)!]);
    assert.strictEqual(found.length, 1);
    assert.deepStrictEqual(found[0].folders, [g1, g3]);
    assert.strictEqual(found[0].database, 'aa');
    assert.match(found[0].message, /aa/);
    assert.match(found[0].message, /shared/i);
    assert.ok(found[0].message.includes(g1) && found[0].message.includes(g3));
  });

  test('a different database name on the shared server is not a collision', () => {
    const found = findCollisions([readStorageProfile(shared('a422a0fd'))!, readStorageProfile(shared('ea20e7b9', 'aa_g4'))!]);
    assert.deepStrictEqual(found, []);
  });

  test('the same project id twice (one project, two folders) is not a collision', () => {
    const found = findCollisions([readStorageProfile(shared('a422a0fd'))!, readStorageProfile(shared('a422a0fd'))!]);
    assert.deepStrictEqual(found, []);
  });

  test('embedded folders sharing a database name do not collide (separate data dirs)', () => {
    const a = folder({ dolt_mode: 'embedded', dolt_database: 'beads', project_id: 'p1' });
    const b = folder({ dolt_mode: 'embedded', dolt_database: 'beads', project_id: 'p2' });
    assert.deepStrictEqual(findCollisions([readStorageProfile(a)!, readStorageProfile(b)!]), []);
  });

  test('an explicit host and port is the server identity: same endpoint collides, different port does not', () => {
    const remote = (port: number, id: string) =>
      folder({ dolt_mode: 'server', dolt_server_host: '10.0.0.5', dolt_server_port: port, dolt_database: 'beads', project_id: id });
    assert.strictEqual(findCollisions([readStorageProfile(remote(3307, 'p1'))!, readStorageProfile(remote(3307, 'p2'))!]).length, 1);
    assert.deepStrictEqual(findCollisions([readStorageProfile(remote(3307, 'p1'))!, readStorageProfile(remote(3308, 'p2'))!]), []);
  });

  test('three folders in one collision are reported once, naming all three', () => {
    const dirs = [shared('p1'), shared('p2'), shared('p3')];
    const found = findCollisions(dirs.map((d) => readStorageProfile(d)!));
    assert.strictEqual(found.length, 1);
    assert.deepStrictEqual(found[0].folders, dirs);
  });

  test('readStorageProfile is undefined for a folder with no usable metadata.json', () => {
    assert.strictEqual(readStorageProfile(folder(undefined)), undefined);
    const bad = folder(undefined);
    fs.writeFileSync(path.join(bad, '.beads', 'metadata.json'), '{not json');
    assert.strictEqual(readStorageProfile(bad), undefined);
    assert.strictEqual(readStorageProfile(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'))), undefined);
  });

  test('config.yaml shared-server is read as a nested key and ignores a commented-out line', () => {
    const nested = folder({ dolt_mode: 'server', dolt_database: 'aa', project_id: 'p1' }, 'dolt:\n  shared-server: true\n');
    const commented = folder({ dolt_mode: 'server', dolt_database: 'aa', project_id: 'p2' }, '# dolt.shared-server: true\n');
    assert.strictEqual(readStorageProfile(nested)!.server, 'shared');
    assert.notStrictEqual(readStorageProfile(commented)!.server, 'shared');
  });
});

suite('PROJECT IDENTITY MISMATCH mapping', () => {
  test('bd stderr carrying the mismatch becomes identity-mismatch, not command-failed', async () => {
    const dir = folder({ dolt_database: 'aa', project_id: 'a' });
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('exit 1'), {
        code: 1,
        stderr: 'PROJECT IDENTITY MISMATCH — refusing to connect\n  local project ID: a422a0fd\n  database project ID: ea20e7b9',
      });
    };
    await assert.rejects(
      new BdBackend(dir, runner).list(),
      (e: BackendError) => e.kind === 'identity-mismatch' && /another project/i.test(e.message) && e.message.includes('ea20e7b9'),
    );
  });
});
