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

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const WIN_EXT_PRIORITY = ['.exe', '.cmd', '.bat', '.com'];
const SHIM_TARGET_PATTERN = /node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]bin[\\/]claude(\.exe)?/;

function defaultLookupOnPath(): string[] {
  try {
    const output =
      process.platform === 'win32' ? execFileSync('where', ['claude'], { encoding: 'utf8', windowsHide: true }) : execFileSync('which', ['claude'], { encoding: 'utf8', windowsHide: true });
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

export interface ClaudeExecutableDeps {
  platform?: NodeJS.Platform;
  lookupOnPath?: () => string[];
  readHead?: (filePath: string) => string;
  exists?: (filePath: string) => boolean;
}

/**
 * Never throws: any failure along the way (claude not on PATH, an unreadable or unrecognized shim, a
 * vanished real binary) returns the best candidate found, or undefined if there was none -- the capacity
 * probe already treats a missing/wrong executable as a degraded reading, not a crash (bw-cmys AC1).
 */
export function resolveClaudeExecutable(deps: ClaudeExecutableDeps = {}): string | undefined {
  const platform = deps.platform ?? process.platform;
  const lookupOnPath = deps.lookupOnPath ?? defaultLookupOnPath;
  const readHead = deps.readHead ?? defaultReadHead;
  const exists = deps.exists ?? ((p: string) => fs.existsSync(p));

  let candidates: string[];
  try {
    candidates = lookupOnPath();
  } catch {
    return undefined;
  }
  const candidate = pickCandidate(candidates, platform);
  if (!candidate) {
    return undefined;
  }
  if (platform === 'win32' && candidate.toLowerCase().endsWith('.exe')) {
    return candidate;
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
