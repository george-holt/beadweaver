import * as assert from 'assert';
import { resolveClaudeExecutable } from '../../../dispatch/claudeExecutable';

// Windows npm shim content (captured live, bw-cmys spike): `where claude` resolved both this and a
// POSIX-shebang stand-in; the real binary lives one directory down, relative to the shim itself.
const WIN_CMD_SHIM = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';

// POSIX npm shim content (captured live, bw-cmys spike).
const POSIX_SHIM = '#!/bin/sh\nbasedir=$(dirname "$(echo "$0" | sed -e \'s,\\\\,/,g\')")\nexec "$basedir/node_modules/@anthropic-ai/claude-code/bin/claude.exe"   "$@"\n';

suite('resolveClaudeExecutable (bw-cmys)', () => {
  test('claude not found on PATH at all: undefined, no crash', () => {
    const resolved = resolveClaudeExecutable({ platform: 'win32', lookupOnPath: () => [] });
    assert.strictEqual(resolved, undefined);
  });

  test('a lookup that throws (where/which missing) resolves to undefined, not a throw', () => {
    assert.doesNotThrow(() => {
      const resolved = resolveClaudeExecutable({
        platform: 'win32',
        lookupOnPath: () => {
          throw new Error('where: command not found');
        },
      });
      assert.strictEqual(resolved, undefined);
    });
  });

  test('win32: a direct .exe candidate (a native install, no npm shim) is used as-is, no shim parsing', () => {
    let readHeadCalled = false;
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\Program Files\\Claude\\claude.exe'],
      readHead: () => {
        readHeadCalled = true;
        return '';
      },
    });
    assert.strictEqual(resolved, 'C:\\Program Files\\Claude\\claude.exe');
    assert.strictEqual(readHeadCalled, false);
  });

  test('win32: prefers the .cmd shim over a same-named extensionless POSIX stand-in from `where`', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\nvm\\nodejs\\claude', 'C:\\nvm\\nodejs\\claude.cmd'],
      readHead: (filePath) => {
        assert.strictEqual(filePath, 'C:\\nvm\\nodejs\\claude.cmd');
        return WIN_CMD_SHIM;
      },
      exists: () => true,
    });
    assert.strictEqual(resolved, 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe');
  });

  test('win32: follows the .cmd shim to the real binary when it exists', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\nvm\\nodejs\\claude.cmd'],
      readHead: () => WIN_CMD_SHIM,
      exists: (p) => p === 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
    });
    assert.strictEqual(resolved, 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe');
  });

  test('win32: shim target does not exist on disk falls back to the shim path itself', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\nvm\\nodejs\\claude.cmd'],
      readHead: () => WIN_CMD_SHIM,
      exists: () => false,
    });
    assert.strictEqual(resolved, 'C:\\nvm\\nodejs\\claude.cmd');
  });

  test('win32: an unrecognized shim (no known relative path in it) falls back to the shim path itself', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\nvm\\nodejs\\claude.cmd'],
      readHead: () => '@ECHO off\r\n"%dp0%\\some-other-tool.exe" %*\r\n',
    });
    assert.strictEqual(resolved, 'C:\\nvm\\nodejs\\claude.cmd');
  });

  test('win32: readHead throwing (unreadable shim) falls back to the shim path itself', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      lookupOnPath: () => ['C:\\nvm\\nodejs\\claude.cmd'],
      readHead: () => {
        throw new Error('EACCES');
      },
    });
    assert.strictEqual(resolved, 'C:\\nvm\\nodejs\\claude.cmd');
  });

  test('posix: a real binary (no shebang) is used as-is', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'linux',
      lookupOnPath: () => ['/usr/local/bin/claude'],
      readHead: () => '\x7fELF\x02\x01\x01',
    });
    assert.strictEqual(resolved, '/usr/local/bin/claude');
  });

  test('posix: follows a shebang shim to the real binary when it exists', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'linux',
      lookupOnPath: () => ['/home/user/.nvm/versions/node/v22/bin/claude'],
      readHead: () => POSIX_SHIM,
      exists: (p) => p === '/home/user/.nvm/versions/node/v22/bin/node_modules/@anthropic-ai/claude-code/bin/claude.exe',
    });
    assert.strictEqual(resolved, '/home/user/.nvm/versions/node/v22/bin/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
  });
});
