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

// bw-hjrn.15: the POSIX install layouts users actually have, as fixtures. `realpath` stands in for the
// filesystem's symlinks; `exists` for what is on disk; `lookupOnPath` for what `which claude` printed.
const ELF = '\x7fELF\x02\x01\x01';
const HOME = '/home/user';

interface PosixFixture {
  onPath?: string[];
  links?: Record<string, string>;
  files?: Record<string, string>;
  dirs?: Record<string, string[]>;
  platform?: NodeJS.Platform;
}

function resolvePosix(f: PosixFixture): string | undefined {
  const links = f.links ?? {};
  const files = f.files ?? {};
  const real = (p: string): string => links[p] ?? p;
  return resolveClaudeExecutable({
    platform: f.platform ?? 'linux',
    homeDir: HOME,
    lookupOnPath: () => f.onPath ?? [],
    realpath: (p) => {
      if (!(real(p) in files)) {
        throw new Error(`ENOENT: ${p}`);
      }
      return real(p);
    },
    readHead: (p) => {
      const text = files[real(p)];
      if (text === undefined) {
        throw new Error(`ENOENT: ${p}`);
      }
      return text;
    },
    exists: (p) => real(p) in files,
    listDir: (dir) => {
      const entries = f.dirs?.[dir];
      if (!entries) {
        throw new Error(`ENOENT: ${dir}`);
      }
      return entries;
    },
  });
}

suite('resolveClaudeExecutable: POSIX install layouts (bw-hjrn.15)', () => {
  test('npm global symlink: /usr/local/bin/claude -> the package binary resolves to the package binary', () => {
    const target = '/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
    const resolved = resolvePosix({
      onPath: ['/usr/local/bin/claude'],
      links: { '/usr/local/bin/claude': target },
      files: { [target]: ELF },
    });
    assert.strictEqual(resolved, target);
  });

  test('npm #!/bin/sh shim: followed to the binary it execs', () => {
    const shim = '/usr/local/bin/claude';
    const target = '/usr/local/bin/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
    const resolved = resolvePosix({ onPath: [shim], files: { [shim]: POSIX_SHIM, [target]: ELF } });
    assert.strictEqual(resolved, target);
  });

  test('native installer: ~/.local/bin/claude (a symlink into a versioned dir) keeps the stable link, not the version it points at today', () => {
    const link = `${HOME}/.local/bin/claude`;
    const versioned = `${HOME}/.local/share/claude/versions/2.1.3`;
    const resolved = resolvePosix({ onPath: [link], links: { [link]: versioned }, files: { [versioned]: ELF } });
    assert.strictEqual(resolved, link);
  });

  test('Homebrew prefix: /opt/homebrew/bin/claude (a symlink into the Caskroom) keeps the stable link', () => {
    const link = '/opt/homebrew/bin/claude';
    const caskroom = '/opt/homebrew/Caskroom/claude-code/2.1.3/claude';
    const resolved = resolvePosix({ platform: 'darwin', onPath: [link], links: { [link]: caskroom }, files: { [caskroom]: ELF } });
    assert.strictEqual(resolved, link);
  });

  test('nvm-managed prefix: ~/.nvm/versions/node/<v>/bin/claude symlink resolves to the package binary', () => {
    const link = `${HOME}/.nvm/versions/node/v22.11.0/bin/claude`;
    const target = `${HOME}/.nvm/versions/node/v22.11.0/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe`;
    const resolved = resolvePosix({ onPath: [link], links: { [link]: target }, files: { [target]: ELF } });
    assert.strictEqual(resolved, target);
  });

  test('a symlink to the older JS entry point (cli.js) is kept as the link: it is no sh shim, and nothing better is known', () => {
    const link = '/usr/local/bin/claude';
    const target = '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js';
    const resolved = resolvePosix({ onPath: [link], links: { [link]: target }, files: { [target]: '#!/usr/bin/env node\nimport "./x.js";\n' } });
    assert.strictEqual(resolved, link);
  });
});

suite('resolveClaudeExecutable: claude not on PATH (Dock-launched macOS, bw-hjrn.15)', () => {
  test('nothing on PATH, native installer present at ~/.local/bin/claude: found there', () => {
    const resolved = resolvePosix({ platform: 'darwin', files: { [`${HOME}/.local/bin/claude`]: ELF } });
    assert.strictEqual(resolved, `${HOME}/.local/bin/claude`);
  });

  test('nothing on PATH, Homebrew on Apple silicon: found at /opt/homebrew/bin/claude', () => {
    const resolved = resolvePosix({ platform: 'darwin', files: { '/opt/homebrew/bin/claude': ELF } });
    assert.strictEqual(resolved, '/opt/homebrew/bin/claude');
  });

  test('nothing on PATH, nvm: the newest node version carrying claude wins, then resolves like any npm symlink', () => {
    const nvm = `${HOME}/.nvm/versions/node`;
    const link = `${nvm}/v22.11.0/bin/claude`;
    const target = `${nvm}/v22.11.0/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe`;
    const older = `${nvm}/v9.0.0/bin/claude`;
    const resolved = resolvePosix({
      platform: 'darwin',
      dirs: { [nvm]: ['v9.0.0', 'v22.11.0', 'v20.1.0'] },
      links: { [link]: target },
      files: { [target]: ELF, [older]: ELF },
    });
    assert.strictEqual(resolved, target);
  });

  test('the lookup itself throwing (no `which`) still falls through to the well-known locations', () => {
    const resolved = resolveClaudeExecutable({
      platform: 'linux',
      homeDir: HOME,
      lookupOnPath: () => {
        throw new Error('which: not found');
      },
      exists: (p) => p === `${HOME}/.local/bin/claude`,
      realpath: (p) => p,
      readHead: () => ELF,
      listDir: () => [],
    });
    assert.strictEqual(resolved, `${HOME}/.local/bin/claude`);
  });

  test('nothing on PATH and nothing in any well-known location: undefined', () => {
    const resolved = resolvePosix({ platform: 'darwin', dirs: { [`${HOME}/.nvm/versions/node`]: ['v22.11.0'] } });
    assert.strictEqual(resolved, undefined);
  });

  test('win32 keeps PATH-only resolution: nothing on PATH is undefined, no well-known search', () => {
    let searched = false;
    const resolved = resolveClaudeExecutable({
      platform: 'win32',
      homeDir: 'C:\\Users\\user',
      lookupOnPath: () => [],
      exists: () => {
        searched = true;
        return true;
      },
    });
    assert.strictEqual(resolved, undefined);
    assert.strictEqual(searched, false);
  });
});
