import * as assert from 'assert';
import * as path from 'path';
import { exeBesideLauncher, resolveBdCommand } from '../fakes/realBd';

/** bw-ecuc: the helper tests use to start the real bd without the npm launcher and its shell in front of it. */
suite('realBd helper (bw-ecuc)', () => {
  const LAUNCHER_DIR = 'C:/nvm/nodejs';
  /** What the scan returns: path.join of the launcher folder and the exe's place under it. */
  const SCANNED = path.join(LAUNCHER_DIR, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
  const env: NodeJS.ProcessEnv = { PATH: ['C:/other', LAUNCHER_DIR].join(path.delimiter) };
  const present = (...files: string[]) => {
    const set = new Set(files.map((f) => path.normalize(f)));
    return (p: string) => set.has(path.normalize(p));
  };

  test('AC1 on Windows the helper returns bd.exe itself, with no shell, found beside the launcher on PATH', () => {
    const exists = present(`${LAUNCHER_DIR}/bd.cmd`, SCANNED);
    assert.deepStrictEqual(resolveBdCommand('win32', env, exists), { command: SCANNED, shell: false });
    assert.strictEqual(exeBesideLauncher(LAUNCHER_DIR, exists), SCANNED);
  });

  test('AC1 a PATH folder with bd.exe but no launcher beside it is not taken', () => {
    assert.strictEqual(exeBesideLauncher(LAUNCHER_DIR, present(SCANNED)), undefined);
  });

  test('AC1 elsewhere the helper returns plain bd with no shell', () => {
    assert.deepStrictEqual(resolveBdCommand('linux', env, () => false), { command: 'bd', shell: false });
    assert.deepStrictEqual(resolveBdCommand('darwin', env, () => false), { command: 'bd', shell: false });
  });

  test('AC1 BW_BD_EXE wins when it exists, and is ignored when it does not', () => {
    const exists = present('D:/tools/bd.exe', `${LAUNCHER_DIR}/bd.cmd`, SCANNED);
    assert.deepStrictEqual(resolveBdCommand('win32', { ...env, BW_BD_EXE: 'D:/tools/bd.exe' }, exists), { command: 'D:/tools/bd.exe', shell: false });
    assert.deepStrictEqual(resolveBdCommand('win32', { ...env, BW_BD_EXE: 'D:/gone/bd.exe' }, exists), { command: SCANNED, shell: false });
  });

  test('AC2 where the exe cannot be found, tests fall back to the bd launcher through a shell', () => {
    assert.deepStrictEqual(resolveBdCommand('win32', env, () => false), { command: 'bd', shell: true });
    assert.deepStrictEqual(resolveBdCommand('win32', env, present(`${LAUNCHER_DIR}/bd.cmd`)), { command: 'bd', shell: true });
  });
});
