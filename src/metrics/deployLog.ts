/**
 * The deploy log (bw-rnja, docs/design/delivery-metrics.md#deploy): an append-only
 * `<home>/deploys.jsonl` line each time an installed build of the extension starts running, or
 * `npm run promote`/`--rollback` installs one (scripts/promote/lib.js writes those lines itself,
 * same file, same shape). The commit hash `esbuild.js` bakes into the bundle at build time is the
 * build's identity; `npm run promote` also stamps each installed build with its own version
 * (bw-tmhq). Pure, no `vscode` import, so a test can read it straight from `out/`.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface BuildIdentity {
  commit: string;
  dirty: boolean;
}

/**
 * Which running copy of the extension wrote a metrics line (bw-eguh): every VS Code window has its own extension host,
 * and all of them append to the same metrics files. `session` is that window's `vscode.env.sessionId` (new on each
 * reload); `version` is the extension's package.json version (per build when installed by `npm run promote`).
 */
export interface WriterIdentity {
  session: string;
  version: string;
  /** The window's first workspace folder (bw-fyuk), so a freeze in the event-loop record can be tied to a window; absent with no folder open. */
  workspace?: string;
}

/**
 * `esbuild.js`'s `define` replaces this identifier with the literal `{commit, dirty}` it baked
 * into the bundle at build time; referencing it anywhere else (ts-node, a test importing this
 * module straight from `out/`, which `tsc` alone never rewrites) leaves it undefined.
 */
declare const __BW_BUILD__: BuildIdentity | undefined;

/** The commit hash and dirty flag this bundle was built from, or undefined outside a real esbuild-produced bundle. */
export function buildIdentity(): BuildIdentity | undefined {
  return typeof __BW_BUILD__ !== 'undefined' ? __BW_BUILD__ : undefined;
}

export type DeploySource = 'activation' | 'promote' | 'rollback';

/** One line of `deploys.jsonl`. `dirty` is only ever set by an `activation` entry; `replaces` only by `promote`/`rollback` (scripts/promote/lib.js). */
export interface DeployEntry {
  at: string;
  commit: string;
  source: DeploySource;
  dirty?: boolean;
  replaces?: string;
}

function deployLogPath(home: string): string {
  return path.join(home, 'deploys.jsonl');
}

/** The log's last line, parsed; undefined if the file is missing, empty, or that line is not valid JSON. */
function lastEntry(home: string): DeployEntry | undefined {
  let text: string;
  try {
    text = fs.readFileSync(deployLogPath(home), 'utf8');
  } catch {
    return undefined;
  }
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const last = lines[lines.length - 1];
  if (last === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(last) as DeployEntry;
  } catch {
    return undefined;
  }
}

function append(home: string, entry: DeployEntry): void {
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(deployLogPath(home), `${JSON.stringify(entry)}\n`);
}

/**
 * Appends an `activation` entry for `identity` to `home`'s deploy log, unless `production` is
 * false (development/F5 never logs) or `identity.commit` matches the log's last line (the same
 * build starting again -- a reload, not a new deploy). Never throws: a write that fails (an
 * unwritable `home`) is reported through `log` and otherwise ignored, so activation always
 * continues.
 */
export function recordActivation(home: string, production: boolean, identity: BuildIdentity, now: () => string, log: (line: string) => void): void {
  if (!production) {
    return;
  }
  try {
    if (lastEntry(home)?.commit === identity.commit) {
      return;
    }
    append(home, { at: now(), commit: identity.commit, dirty: identity.dirty, source: 'activation' });
  } catch (err) {
    try {
      log(`deploy log: could not record activation: ${err instanceof Error ? err.message : String(err)}`);
    } catch {
      // Logging must not fail activation either.
    }
  }
}
