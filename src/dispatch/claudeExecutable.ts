/**
 * Resolves the absolute path to the user's installed `claude` native binary, for the Agent SDK's
 * `pathToClaudeCodeExecutable` (bw-cmys). The SDK spawns that path directly with no shell (sdk.mjs's
 * `spawnLocalProcess`), so it must be the real executable, not a package-manager shim: a Windows
 * `claude.cmd` fails with `spawn EINVAL` when passed to `pathToClaudeCodeExecutable` (confirmed live,
 * bw-cmys spike), and a POSIX `#!/bin/sh` wrapper would fare no better. The SDK's own fallback (when
 * `pathToClaudeCodeExecutable` is omitted) needs the vendored platform-native package this bead removes
 * from the VSIX, so resolution has to happen here instead.
 *
 * Both npm's generated shims (Windows `claude.cmd`, POSIX `claude`) exec a fixed relative path,
 * `node_modules/@anthropic-ai/claude-code/bin/claude(.exe)`, next to the shim itself; `shimTarget`
 * extracts that and joins it against the shim's own directory rather than parsing the shim's shell
 * syntax (`%dp0%`, `$basedir`) generically.
 *
 * No `vscode` import: testable without a real extension host, same as capacity.ts.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runText } from '../backend/gitAsync';

const WIN_EXT_PRIORITY = ['.exe', '.cmd', '.bat', '.com'];
const SHIM_TARGET_PATTERN = /node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]bin[\\/]claude(\.exe)?/;

/** `where claude` / `which claude`, off the host thread (bw-qmry): a PATH search on a slow disk or antivirus scan is seconds. */
async function defaultLookupOnPath(): Promise<string[]> {
  try {
    const output = await runText(process.platform === 'win32' ? 'where' : 'which', ['claude'], { timeoutMs: 10_000 });
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

function defaultReadHead(filePath: string, maxBytes = 4096): string {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString('utf8', 0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

/** Windows' `where claude` can list a POSIX shebang script (unusable here) alongside the real `.cmd` shim
 * (observed live, bw-cmys); prefer the extension that is actually spawnable, `.exe` first. */
function pickCandidate(candidates: string[], platform: NodeJS.Platform): string | undefined {
  if (candidates.length === 0) {
    return undefined;
  }
  if (platform !== 'win32') {
    return candidates[0];
  }
  for (const ext of WIN_EXT_PRIORITY) {
    const match = candidates.find((c) => c.toLowerCase().endsWith(ext));
    if (match) {
      return match;
    }
  }
  return candidates[0];
}

/** The real binary npm's shim execs, relative to the shim's own directory; undefined when `shimText`
 * does not contain the expected relative path (an unrecognized install layout). Uses `path.win32`/
 * `path.posix` explicitly rather than the host-dependent `path` import, so resolution for one platform
 * is testable on a host running the other (bw-cmys: CI is Linux, dev is Windows). */
function shimTarget(shimText: string, shimDir: string, platform: NodeJS.Platform): string | undefined {
  const match = shimText.match(SHIM_TARGET_PATTERN);
  if (!match) {
    return undefined;
  }
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(shimDir, ...match[0].split(/[\\/]/));
}

/** `v22.11.0` before `v9.0.0`: newest node first, so a stale old nvm/fnm version never shadows the current one. */
function byVersionDescending(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
}

/**
 * Where `claude` lands when it is installed but not on the PATH the extension host inherited (bw-hjrn.15):
 * VS Code launched from the macOS Dock or Finder gets launchd's PATH, not the login shell's, so `~/.local/bin`
 * and every nvm/fnm directory are missing from it. In order: Anthropic's native installer, its older
 * `claude migrate-installer` local install, Homebrew (Apple silicon, Intel/`/usr/local`, Linuxbrew), npm with a
 * user prefix, Volta, then each nvm and fnm node version, newest first.
 */
function wellKnownCandidates(home: string, listDir: (dir: string) => string[]): string[] {
  const p = path.posix;
  const versioned = (root: string, binUnder: string[]): string[] => {
    let versions: string[];
    try {
      versions = listDir(root);
    } catch {
      return [];
    }
    return [...versions].sort(byVersionDescending).map((v) => p.join(root, v, ...binUnder, 'claude'));
  };
  return [
    p.join(home, '.local', 'bin', 'claude'),
    p.join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    '/home/linuxbrew/.linuxbrew/bin/claude',
    p.join(home, '.npm-global', 'bin', 'claude'),
    p.join(home, '.volta', 'bin', 'claude'),
    ...versioned(p.join(home, '.nvm', 'versions', 'node'), ['bin']),
    ...versioned(p.join(home, '.local', 'share', 'fnm', 'node-versions'), ['installation', 'bin']),
    ...versioned(p.join(home, 'Library', 'Application Support', 'fnm', 'node-versions'), ['installation', 'bin']),
  ];
}

export interface ClaudeExecutableDeps {
  platform?: NodeJS.Platform;
  lookupOnPath?: () => string[];
  readHead?: (filePath: string) => string;
  exists?: (filePath: string) => boolean;
  /** POSIX only (bw-hjrn.15): the base for the well-known install locations. */
  homeDir?: string;
  /** POSIX only (bw-hjrn.15): resolves a symlink, so an npm global link is followed into its package. */
  realpath?: (filePath: string) => string;
  /** POSIX only (bw-hjrn.15): the version directories under an nvm/fnm root. */
  listDir?: (dir: string) => string[];
}

/**
 * Never throws: any failure along the way (claude not on PATH, an unreadable or unrecognized shim, a
 * vanished real binary) returns the best candidate found, or undefined if there was none -- the capacity
 * probe already treats a missing/wrong executable as a degraded reading, not a crash (bw-cmys AC1).
 *
 * On POSIX (bw-hjrn.15), a PATH lookup that finds nothing falls back to `wellKnownCandidates`, and a
 * symlink is followed only when it lands in npm's `@anthropic-ai/claude-code` package (npm global, nvm,
 * fnm): that path is stable across updates. The native installer's and Homebrew's links point into a
 * versioned directory an update replaces, so the link itself is kept -- spawning a symlink to a real
 * binary works, and it survives the update. Windows resolution is PATH-only, unchanged from bw-cmys.
 */
export function resolveClaudeExecutable(deps: ClaudeExecutableDeps & { lookupOnPath: () => string[] }): string | undefined {
  const platform = deps.platform ?? process.platform;
  const lookupOnPath = deps.lookupOnPath;
  const readHead = deps.readHead ?? defaultReadHead;
  const exists = deps.exists ?? ((p: string) => fs.existsSync(p));

  let candidates: string[];
  try {
    candidates = lookupOnPath();
  } catch {
    candidates = [];
  }
  if (candidates.length === 0 && platform !== 'win32') {
    const listDir = deps.listDir ?? ((dir: string) => fs.readdirSync(dir));
    const found = wellKnownCandidates(deps.homeDir ?? os.homedir(), listDir).find((c) => exists(c));
    candidates = found ? [found] : [];
  }
  const candidate = pickCandidate(candidates, platform);
  if (!candidate) {
    return undefined;
  }
  if (platform === 'win32' && candidate.toLowerCase().endsWith('.exe')) {
    return candidate;
  }
  if (platform !== 'win32') {
    const realpath = deps.realpath ?? ((p: string) => fs.realpathSync(p));
    try {
      const real = realpath(candidate);
      if (real !== candidate && SHIM_TARGET_PATTERN.test(real)) {
        return real;
      }
    } catch {
      // unresolvable link: judge the candidate itself below
    }
  }

  let head: string;
  try {
    head = readHead(candidate);
  } catch {
    return candidate;
  }
  if (platform !== 'win32' && !head.startsWith('#!')) {
    return candidate; // not a shebang script: already the real binary
  }

  const p = platform === 'win32' ? path.win32 : path.posix;
  const target = shimTarget(head, p.dirname(candidate), platform);
  return target && exists(target) ? target : candidate;
}

/**
 * {@link resolveClaudeExecutable} with the PATH search run as an async child process (bw-qmry): the search is the only
 * step that spawns, so it is done first and handed to the same resolution as its `lookupOnPath`. The cockpit's callers use this one.
 */
export async function resolveClaudeExecutableAsync(deps: ClaudeExecutableDeps & { lookupOnPathAsync?: () => Promise<string[]> } = {}): Promise<string | undefined> {
  let candidates: string[];
  try {
    candidates = await (deps.lookupOnPathAsync ?? defaultLookupOnPath)();
  } catch {
    candidates = [];
  }
  return resolveClaudeExecutable({ ...deps, lookupOnPath: () => candidates });
}
