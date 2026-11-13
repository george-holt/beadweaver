import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import * as vscode from 'vscode';
import { GUARD_MESSAGE } from './processGuard';

// bw-zfgy: the extension host shares child_process with VS Code's built-in extensions; JSON Language Features forks
// its server lazily, mid-suite. index.ts exempts vscode.env.appRoot so that fork is not refused.
suite('Unit tier process guard in the extension host (bw-zfgy)', () => {
  const callFrom = (file: string): unknown =>
    // spawnSync of a command that does not exist: no process starts, the result carries ENOENT.
    vm.runInThisContext(`(cp) => cp.spawnSync('bw-zfgy-no-such-command-xyz')`, { filename: file })(require('child_process'));

  test('code under vscode.env.appRoot (a built-in extension) may start a process during a unit suite', () => {
    const result = callFrom(path.join(vscode.env.appRoot, 'extensions', 'json-language-features', 'client.js')) as { error?: NodeJS.ErrnoException };
    assert.strictEqual(result.error?.code, 'ENOENT');
  });

  test('code outside vscode.env.appRoot is still refused', () => {
    assert.throws(() => callFrom(path.join(__dirname, 'not-a-builtin.js')), (e: Error) => e.message === GUARD_MESSAGE);
  });
});
