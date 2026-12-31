/**
 * Claude Code's folder trust (bw-znky, docs/design/conventions.md "Folder trust"): a session started in a folder Claude
 * Code does not trust stops at its "Do you trust this folder?" dialog before any session file exists, so the bead
 * looked Running while nothing ran. The launcher checks first and asks the human; Beadweaver never runs a session in
 * an untrusted folder and never records trust without that explicit choice. No `vscode` import: the question is a port.
 *
 * Trust lives in Claude Code's global state file, `<CLAUDE_CONFIG_DIR>/.claude.json` when that variable is set, else
 * `~/.claude.json`: `projects[<path>].hasTrustDialogAccepted`.
 *
 * How Claude Code resolves it (bw-rjhq; its permissions page, and `scripts/hermetic-run/first-run.js` against 2.1.x):
 * inside a git repository the key is the repository's root, and for a linked worktree the MAIN CHECKOUT's root. A
 * trusted folder above the repository does not count: Claude Code asks again. Outside a repository a trusted folder
 * covers what is below it. The key is matched exactly, so `c:/repo` does not answer for `C:/repo`, and the spelling
 * Claude Code sees is its start folder's: trust is therefore written under both spellings of the drive letter.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export function claudeJsonPath(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const set = env.CLAUDE_CONFIG_DIR;
  return set && set !== '' ? path.join(set, '.claude.json') : path.join(home, '.claude.json');
}

/** Forward slashes, no trailing slash; case folded on Windows, whose paths compare case-insensitively. */
function normalize(p: string, platform: NodeJS.Platform = process.platform): string {
  let out = p.replace(/\\/g, '/');
  while (out.length > 1 && out.endsWith('/') && !/^[A-Za-z]:\/$/.test(out)) {
    out = out.slice(0, -1);
  }
  return platform === 'win32' ? out.toLowerCase() : out;
}

type ProjectsFile = { projects?: Record<string, { hasTrustDialogAccepted?: unknown } & Record<string, unknown>> } & Record<string, unknown>;

/** The parsed state file; `{}` when it does not exist yet. Throws when it exists but is not a JSON object (never overwritten). */
function readState(file: string): ProjectsFile {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw e;
  }
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} is not a JSON object`);
  }
  return parsed as ProjectsFile;
}

/** Written whole to a temp file and renamed over it. */
function writeState(file: string, state: ProjectsFile): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * The folder Claude Code keys `cwd`'s trust on: the main checkout's root for a linked worktree, the repository's root
 * for any other checkout (a submodule or a clone is its own), and `cwd` itself outside a repository. A path that is not
 * absolute on this OS (a `C:/` path on Linux) is not looked up: resolved, it would borrow the trust of whatever
 * repository the process runs in.
 */
export function trustRoot(cwd: string): { path: string; repo: boolean } {
  if (!path.isAbsolute(cwd)) {
    return { path: cwd, repo: false };
  }
  for (let dir = path.resolve(cwd); ; ) {
    const dotGit = path.join(dir, '.git');
    let stat: fs.Stats | undefined;
    try {
      stat = fs.statSync(dotGit);
    } catch {
      stat = undefined;
    }
    if (stat?.isDirectory()) {
      return { path: dir, repo: true };
    }
    if (stat?.isFile()) {
      return { path: mainCheckoutOf(dir, dotGit) ?? dir, repo: true };
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return { path: cwd, repo: false };
    }
    dir = parent;
  }
}

/** The main checkout a linked worktree's `.git` file leads to; undefined for any other `.git` file (a submodule's). */
function mainCheckoutOf(worktree: string, dotGit: string): string | undefined {
  try {
    const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1];
    const admin = gitdir === undefined ? undefined : path.resolve(worktree, gitdir);
    if (admin === undefined || path.basename(path.dirname(admin)) !== 'worktrees') {
      return undefined;
    }
    let common = path.dirname(path.dirname(admin));
    try {
      common = path.resolve(admin, fs.readFileSync(path.join(admin, 'commondir'), 'utf8').trim());
    } catch {
      // git's own layout: <common>/worktrees/<name>
    }
    return path.basename(common) === '.git' ? path.dirname(common) : undefined;
  } catch {
    return undefined;
  }
}

/** The keys Claude Code may look `dir` up under: forward slashes, and a drive letter in both cases. */
function spellings(dir: string): string[] {
  let out = dir.replace(/\\/g, '/');
  while (out.length > 1 && out.endsWith('/') && !/^[A-Za-z]:\/$/.test(out)) {
    out = out.slice(0, -1);
  }
  return /^[A-Za-z]:/.test(out) ? [out[0].toUpperCase() + out.slice(1), out[0].toLowerCase() + out.slice(1)] : [out];
}

function trustedKeys(file: string): string[] {
  let state: ProjectsFile;
  try {
    state = readState(file);
  } catch {
    return [];
  }
  const projects = state.projects;
  if (typeof projects !== 'object' || projects === null) {
    return [];
  }
  return Object.entries(projects)
    .filter(([, value]) => value && typeof value === 'object' && value.hasTrustDialogAccepted === true)
    .map(([key]) => key);
}

/**
 * Whether the user has trusted `cwd` in the state file at `file`, by Claude Code's own rule (see the head of this file):
 * in a repository only its root's entry counts, outside one the folder's or an ancestor's. The spelling is not compared
 * here (`trustFolder` writes the ones Claude Code matches). An unreadable file counts as not trusted.
 */
export function isFolderTrusted(cwd: string, file: string): boolean {
  const trusted = new Set(trustedKeys(file).map((key) => normalize(key)));
  const root = trustRoot(cwd);
  if (root.repo) {
    return trusted.has(normalize(root.path));
  }
  let dir = normalize(cwd);
  for (;;) {
    if (trusted.has(dir)) {
      return true;
    }
    const parent = normalize(path.posix.dirname(dir));
    if (parent === dir) {
      return false;
    }
    dir = parent;
  }
}

/** Whether every spelling Claude Code may look `cwd`'s root up under is recorded as trusted. */
function recordedExactly(cwd: string, file: string): boolean {
  const keys = new Set(trustedKeys(file));
  return spellings(trustRoot(cwd).path).every((key) => keys.has(key));
}

/**
 * Record trust for the folder Claude Code keys `cwd` on (`trustRoot`), under each spelling it may look up, keeping
 * everything else in the file.
 */
export function trustFolder(cwd: string, file: string): void {
  const state = readState(file);
  const projects = typeof state.projects === 'object' && state.projects !== null ? state.projects : {};
  for (const key of spellings(trustRoot(cwd).path)) {
    projects[key] = { ...projects[key], hasTrustDialogAccepted: true };
  }
  state.projects = projects;
  writeState(file, state);
  if (!recordedExactly(cwd, file)) {
    throw new Error(`trust for ${cwd} did not read back from ${file}`);
  }
}

/**
 * A folder the user already trusts is trusted for the confined sessions too (bw-dhns.6: they keep their own state file);
 * an untrusted one stays so. A failure leaves Claude Code to ask in the session's terminal.
 */
export function carryTrust(cwd: string, from: string, to: string): void {
  try {
    if (isFolderTrusted(cwd, from) && !recordedExactly(cwd, to)) {
      trustFolder(cwd, to);
    }
  } catch {
    // Claude Code asks
  }
}

/**
 * Marks Claude Code's first-run setup done in the state file at `file` (bw-rjhq), keeping everything else: without it
 * a config folder Claude Code has never run in opens on the theme and sign-in screens. `hasCompletedOnboarding` is the
 * one value that decides it (a `theme` setting does not; `scripts/hermetic-run/first-run.js`). It is Claude Code's own
 * key, not a documented one. Setup is also where Claude Code signs the user in, so the caller marks it only for a config
 * folder that already holds a sign-in.
 */
export function markOnboarded(file: string): void {
  const state = readState(file);
  if (state.hasCompletedOnboarding !== true) {
    state.hasCompletedOnboarding = true;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeState(file, state);
  }
}

export type TrustChoice = 'trust' | 'cancel';
export type FolderTrustResult = { ok: true } | { ok: false; message: string };

/**
 * Trusted: ok, no question. Untrusted: `ask` the human about the folder that would be trusted (`trustRoot`: the main
 * checkout for a worktree); Trust records it (read back) and is ok, anything else (Cancel, a dismissed dialog) is not ok
 * and writes nothing. A repository root the user trusted under another spelling of its drive letter is the same folder:
 * the missing spelling is added without a question, since Claude Code would otherwise ask in the session.
 */
export async function ensureFolderTrusted(cwd: string, file: string, ask: (cwd: string) => Promise<TrustChoice | undefined>): Promise<FolderTrustResult> {
  const root = trustRoot(cwd);
  if (isFolderTrusted(cwd, file)) {
    if (root.repo && !recordedExactly(cwd, file)) {
      try {
        trustFolder(cwd, file);
      } catch {
        // Claude Code asks
      }
    }
    return { ok: true };
  }
  if ((await ask(root.path)) !== 'trust') {
    return { ok: false, message: `Claude Code does not trust ${root.path}, and trust was not given, so no session was started` };
  }
  try {
    trustFolder(cwd, file);
  } catch (e) {
    return { ok: false, message: `Could not record trust for ${root.path} in ${file}: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { ok: true };
}
