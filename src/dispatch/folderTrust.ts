/**
 * Claude Code's folder trust (bw-znky, docs/design/conventions.md "Folder trust"): a session started in a folder Claude
 * Code does not trust stops at its "Do you trust this folder?" dialog before any session file exists, so the bead
 * looked Running while nothing ran. The launcher checks first and asks the human; Beadweaver never runs a session in
 * an untrusted folder and never records trust without that explicit choice. No `vscode` import: the question is a port.
 *
 * Trust lives in Claude Code's global state file, `<CLAUDE_CONFIG_DIR>/.claude.json` when that variable is set, else
 * `~/.claude.json`: `projects[<path>].hasTrustDialogAccepted`. A folder is trusted when it or any ancestor has that
 * flag true (Claude Code walks up the same way).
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

/** Whether `cwd`, or an ancestor of it, is trusted in the state file at `file`. An unreadable file counts as not trusted. */
export function isFolderTrusted(cwd: string, file: string): boolean {
  let state: ProjectsFile;
  try {
    state = readState(file);
  } catch {
    return false;
  }
  const projects = state.projects;
  if (typeof projects !== 'object' || projects === null) {
    return false;
  }
  const trusted = new Set<string>();
  for (const [key, value] of Object.entries(projects)) {
    if (value && typeof value === 'object' && value.hasTrustDialogAccepted === true) {
      trusted.add(normalize(key));
    }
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

/** Record trust for exactly `cwd`, keeping everything else in the file. Written whole to a temp file and renamed over it. */
export function trustFolder(cwd: string, file: string): void {
  const state = readState(file);
  const projects = typeof state.projects === 'object' && state.projects !== null ? state.projects : {};
  const key = Object.keys(projects).find((k) => normalize(k) === normalize(cwd)) ?? cwd.replace(/\\/g, '/');
  projects[key] = { ...projects[key], hasTrustDialogAccepted: true };
  state.projects = projects;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  if (!isFolderTrusted(cwd, file)) {
    throw new Error(`trust for ${cwd} did not read back from ${file}`);
  }
}

/**
 * A folder the user already trusts is trusted for the confined sessions too (bw-dhns.6: they keep their own state file);
 * an untrusted one stays so. A failure leaves Claude Code to ask in the session's terminal.
 */
export function carryTrust(cwd: string, from: string, to: string): void {
  try {
    if (isFolderTrusted(cwd, from) && !isFolderTrusted(cwd, to)) {
      trustFolder(cwd, to);
    }
  } catch {
    // Claude Code asks
  }
}

export type TrustChoice = 'trust' | 'cancel';
export type FolderTrustResult = { ok: true } | { ok: false; message: string };

/**
 * Trusted: ok, no question. Untrusted: `ask` the human; Trust records it (read back) and is ok, anything else (Cancel,
 * a dismissed dialog) is not ok and writes nothing.
 */
export async function ensureFolderTrusted(cwd: string, file: string, ask: (cwd: string) => Promise<TrustChoice | undefined>): Promise<FolderTrustResult> {
  if (isFolderTrusted(cwd, file)) {
    return { ok: true };
  }
  if ((await ask(cwd)) !== 'trust') {
    return { ok: false, message: `Claude Code does not trust ${cwd}, and trust was not given, so no session was started` };
  }
  try {
    trustFolder(cwd, file);
  } catch (e) {
    return { ok: false, message: `Could not record trust for ${cwd} in ${file}: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { ok: true };
}
