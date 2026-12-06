/**
 * Shared or Stealth: how Beadweaver lives in a repo (bw-dfsv.1, docs/design/stealth.md).
 *
 * The choice is the user's, made on the setup page and recorded in `~/.beadweaver/projects/<name>.json`
 * (src/settings/projectSettings.ts), never in the repo. {@link repoMode} is the one accessor every code path that
 * writes into a repo, its remote or its history consults. Unset reads as Shared, today's behaviour.
 *
 * This module owns the one source of the implications text ({@link MODE_OPTIONS}): the setup page and the
 * walkthrough's media panel (media/walkthrough/mode.md) are both rendered from it.
 *
 * Imports `child_process` for the git and bd helpers at the bottom; the pure part above runs anywhere.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitText } from './gitAsync';
import { outsideBeadsDir } from './repositoryPath';
import { projectName, readProjectSettings, writeProjectMode, type RepoMode, type StealthLanding, type StoreLocation } from '../settings/projectSettings';

export type { RepoMode, StealthLanding, StoreLocation };

export interface ModeOption {
  mode: RepoMode;
  title: string;
  /** One sentence: what choosing it means. */
  summary: string;
  /** What changes for the user. */
  forYou: string[];
  /** What a teammate would see in the repo, on the remote and in history. */
  teammateSees: string[];
}

/** The implications of each mode: the single source for the setup page and the walkthrough media (AC4). */
export const MODE_OPTIONS: readonly ModeOption[] = [
  {
    mode: 'stealthOff',
    title: 'Stealth off',
    summary: 'Beadweaver leaves visible traces in the project’s history. The bead store itself stays on the user’s machine.',
    forYou: [
      'The bead store is on this machine only: .beads/ is hidden with .git/info/exclude, has no remote and is never committed.',
      'Bead ids appear in commit subjects, which is how a merged bead is found again.',
      'Merge squashes onto main and pushes main for the user.',
    ],
    teammateSees: ['bead/* branches on the remote.', 'Commits whose subjects end in a bead id.', 'No .beads/ folder and no bead data.'],
  },
  {
    mode: 'stealthOn',
    title: 'Stealth on',
    summary: 'Beadweaver is the user’s alone: nothing of it is in the project, on its remote or in its history.',
    forYou: [
      'Nothing is added to the working tree: .beads/ is hidden with .git/info/exclude (a file inside .git, not shared).',
      'No git hooks are installed and no git config is changed.',
      'Merge opens a pull request instead of pushing main; the pull request carries no bead id.',
      'Backups of the user’s beads stay on the user’s machine.',
    ],
    teammateSees: ['An ordinary pull request from the user.', 'No .beads/ folder, no tool files, no bead branches, no bead ids.'],
  },
];

/** Where Stealth keeps the bead store, with what each costs (the page offers both). */
export const STORE_OPTIONS: readonly { location: StoreLocation; title: string; detail: string; available: boolean }[] = [
  {
    location: 'checkout',
    title: 'In this checkout',
    detail: 'The store sits in .beads/, hidden by .git/info/exclude. Warning: git clean -fdx deletes it, beads and all.',
    available: true,
  },
  {
    location: 'home',
    title: 'In the user’s home folder',
    detail: 'The store lives in ~/.beadweaver/stores/<project>/, outside the checkout: it survives git clean -fdx and leaves nothing in the tree.',
    available: true,
  },
];

/** Shown when Stealth is chosen in a repo that already tracks `.beads/` (AC3). */
export const TRACKED_BEADS_WARNING =
  'This repository already tracks .beads/, so the user’s teammates already see it. Stealth cannot hide files that are committed: they stay visible and Beadweaver will not remove them. Stealth off is usually the better fit here.';

/** Whether the repo tracks `.beads/` only pre-selects the recommendation; it never decides the mode. */
export function recommendedMode(beadsTracked: boolean): RepoMode {
  return beadsTracked ? 'stealthOff' : 'stealthOn';
}

/** The warning to show for `mode` in a repo that does (or does not) track `.beads/`, or undefined. */
export function modeWarning(mode: RepoMode, beadsTracked: boolean): string | undefined {
  return mode === 'stealthOn' && beadsTracked ? TRACKED_BEADS_WARNING : undefined;
}

/** The walkthrough step's media panel (media/walkthrough/mode.md), rendered from {@link MODE_OPTIONS}. */
export function modeMarkdown(): string {
  const bullets = (items: readonly string[]): string => items.map((i) => `- ${i}`).join('\n');
  const sections = MODE_OPTIONS.map(
    (o) => `## ${o.title}\n\n${o.summary}\n\n${bullets(o.forYou)}\n\n**A teammate would see:**\n\n${bullets(o.teammateSees)}\n`,
  );
  return [
    '# Choose how Beadweaver lives in this repo',
    '',
    'Pick once per repository. The choice is saved in the user’s home folder, never in the repo, and the user can change it later from the same page.',
    '',
    ...sections,
    'Select **Choose Setup…** to read the comparison and make a choice. Nothing changes until the user does.',
    '',
  ].join('\n');
}

export interface RepoModeRead {
  /** What the code should act on: the recorded mode, or `stealthOff` when none is recorded. */
  mode: RepoMode;
  /** Whether the user has recorded a choice (false: the setup page still has to be shown). */
  recorded: boolean;
  storeLocation?: StoreLocation;
}

/** The one mode accessor (bw-dfsv.1): every later child consults this. Unset = Shared, today's behaviour. */
export function repoMode(home: string, repoRoot: string): RepoModeRead {
  const s = readProjectSettings(home, projectName(repoRoot));
  return { mode: s.mode ?? 'stealthOff', recorded: s.mode !== undefined, ...(s.storeLocation ? { storeLocation: s.storeLocation } : {}) };
}

export function isStealth(home: string, repoRoot: string): boolean {
  return repoMode(home, repoRoot).mode === 'stealthOn';
}

/** Whether `url` is a GitHub remote (github.com over https, ssh or scp-like syntax). */
export function isGitHubUrl(url: string): boolean {
  return /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|git@)github\.com[:/]/i.test(url.trim());
}

/**
 * How a Stealth repo's beads land (bw-perw): the recorded choice, else from origin. A GitHub origin keeps pull-request
 * landing (today's behaviour); anything else, including no origin, cannot open a GitHub PR, so it lands locally.
 */
export function stealthLanding(home: string, repoRoot: string, originUrl: string | undefined): StealthLanding {
  const chosen = readProjectSettings(home, projectName(repoRoot)).landing;
  if (chosen !== undefined) {
    return chosen;
  }
  return originUrl !== undefined && isGitHubUrl(originUrl) ? 'pullRequest' : 'local';
}

/**
 * What a Stealth repo changes about the settings and the launch command (bw-dfsv.3). All take the workspace folder's own
 * path, the key the project file uses; none touches the repo.
 */

/** The `beadweaver.repository.path` value in force: in Stealth the one kept in the project file wins over a workspace setting. */
export function configuredRepositoryPath(home: string, workspaceFolder: string, workspaceSetting: string | undefined): string | undefined {
  return isStealth(home, workspaceFolder) ? (readProjectSettings(home, projectName(workspaceFolder)).repositoryPath ?? workspaceSetting) : workspaceSetting;
}

/** Records the user's pick under `home`. Touches nothing in the repo. */
export function recordMode(home: string, repoRoot: string, mode: RepoMode, storeLocation?: StoreLocation): void {
  writeProjectMode(home, projectName(repoRoot), mode, mode === 'stealthOn' ? (storeLocation ?? 'checkout') : undefined);
}

/**
 * The `.beads` folder of the outside store (bw-dfsv.2) when this repo is Stealth with its store under the home
 * folder; undefined otherwise (the store is the checkout's own `.beads/`).
 */
export function outsideStoreDir(home: string, repoRoot: string): string | undefined {
  const r = repoMode(home, repoRoot);
  return r.mode === 'stealthOn' && r.storeLocation === 'home' ? outsideBeadsDir(home, repoRoot) : undefined;
}

/** `BEADS_DIR` for every bd the extension, a bead worktree or a launched session runs against this repo; empty unless the store is outside. */
export function storeEnv(home: string, repoRoot: string): Record<string, string> {
  const dir = outsideStoreDir(home, repoRoot);
  return dir ? { BEADS_DIR: dir } : {};
}

/**
 * bw-dfsv.5: a store whose `sync.remote` is the repo's own origin pushes `refs/dolt/data` there, which a teammate can see.
 * Stealth backups stay on this machine, so that is worth one warning with the command that clears it.
 */
export const CLEAR_SYNC_REMOTE_COMMAND = 'bd config unset sync.remote';

/** `sync.remote` from a bd config.yaml, flat (`sync.remote: x`) or nested (`sync:` / `  remote: x`). */
export function readSyncRemote(configYaml: string): string | undefined {
  const unquote = (s: string): string => s.trim().replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
  const flat = /^sync\.remote:\s*(\S.*)$/m.exec(configYaml);
  if (flat) {
    return unquote(flat[1]) || undefined;
  }
  const nested = /^sync:\s*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+remote:\s*(\S.*)$/m.exec(configYaml);
  return nested ? unquote(nested[1]) || undefined : undefined;
}

/** A remote URL reduced to `host/path` so `git+https://h/a/b.git`, `git@h:a/b` and `https://h/a/b/` compare equal. */
export function remoteIdentity(url: string): string {
  return url
    .trim()
    .replace(/^git\+/, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d+\/)/, '$1/')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}

/**
 * The warning for a Stealth repo whose store syncs to its own origin, or undefined: not Stealth, no `sync.remote`, or one
 * that is not origin. `reported` makes it once per repo and remote for as long as the caller keeps the set.
 */
export function stealthSyncRemoteWarning(home: string, repoRoot: string, originUrl: string | undefined, reported: Set<string> = new Set()): string | undefined {
  if (!originUrl || !isStealth(home, repoRoot)) {
    return undefined;
  }
  const beads = outsideStoreDir(home, repoRoot) ?? path.join(repoRoot, '.beads');
  let remote: string | undefined;
  try {
    remote = readSyncRemote(fs.readFileSync(path.join(beads, 'config.yaml'), 'utf8'));
  } catch {
    return undefined;
  }
  if (!remote || remoteIdentity(remote) !== remoteIdentity(originUrl)) {
    return undefined;
  }
  const key = `${repoRoot}\n${remote}`;
  if (reported.has(key)) {
    return undefined;
  }
  reported.add(key);
  const where = outsideStoreDir(home, repoRoot) ? `BEADS_DIR=${beads} ` : '';
  return (
    `This Stealth repo's bead store syncs to its origin (sync.remote ${remote}), so its data is pushed to refs/dolt/data on the team's remote. ` +
    `Stealth keeps backups on the user’s machine. To stop it, run: ${where}${CLEAR_SYNC_REMOTE_COMMAND}`
  );
}

// ---- git and bd (real processes; never called from the unit tier) ----

/** origin's URL per repo, as last read. It changes only when the user edits the remote, so one read serves a session. */
const originUrls = new Map<string, string | undefined>();

/** Reads origin's URL off the host thread and remembers it ({@link originUrlOf} serves the memo). Never rejects (bw-qmry). */
export async function refreshOriginUrl(repoRoot: string): Promise<string | undefined> {
  let url: string | undefined;
  try {
    url = (await gitText(repoRoot, ['remote', 'get-url', 'origin'])) || undefined;
  } catch {
    url = undefined;
  }
  originUrls.set(repoRoot, url);
  return url;
}

/**
 * The URL of `origin`, or undefined when there is none. Served from the memo {@link refreshOriginUrl} fills (the extension
 * primes it at activation and re-reads it on a timer); only a repo never read yet falls back to one synchronous `git` call.
 */
export function originUrlOf(repoRoot: string): string | undefined {
  if (originUrls.has(repoRoot)) {
    return originUrls.get(repoRoot);
  }
  let url: string | undefined;
  try {
    url = gitSync(repoRoot, ['remote', 'get-url', 'origin']) || undefined;
  } catch {
    url = undefined;
  }
  originUrls.set(repoRoot, url);
  return url;
}

/** Forgets what {@link originUrlOf} remembered (tests, and a repo whose remote was just changed). */
export function forgetOriginUrls(): void {
  originUrls.clear();
}

// Synchronous git, kept for three listed exceptions (src/test/suite/dispatch/noSyncProcess.test.ts): the cold read in
// originUrlOf above, the setup page's beadsTracked, and the stealth-init steps, all user-initiated and once per repo.
function gitSync(repoRoot: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true, env: env ?? process.env }).trim();
}

/** Whether git tracks anything under `.beads/` in `repoRoot`, off the host thread. False when it is not a git repo. */
export async function beadsTrackedAsync(repoRoot: string, env?: NodeJS.ProcessEnv): Promise<boolean> {
  try {
    return (await gitText(repoRoot, ['ls-files', '--', '.beads'], { env })) !== '';
  } catch {
    return false;
  }
}

/** Whether git tracks anything under `.beads/` in `repoRoot`. False when it is not a git repo. Synchronous: the setup page's model is (see {@link beadsTrackedAsync}). */
export function beadsTracked(repoRoot: string, env?: NodeJS.ProcessEnv): boolean {
  try {
    return gitSync(repoRoot, ['ls-files', '--', '.beads'], env) !== '';
  } catch {
    return false;
  }
}

/** The common `.git/info/exclude`: shared by every worktree of the repo. */
export function commonExcludePath(repoRoot: string, env?: NodeJS.ProcessEnv): string {
  const common = gitSync(repoRoot,['rev-parse', '--path-format=absolute', '--git-common-dir'], env);
  return path.join(common, 'info', 'exclude');
}

/**
 * What Stealth keeps out of the working tree: the bead store, and `test-results/`, the run log the merge queue appends to in
 * the checkout (`test-results/runs.jsonl`, bw-unfy.1). Without the second, the first Merge leaves an untracked folder of ours
 * in the developer's `git status` (found by the bw-dfsv.8 demo).
 */
export const STEALTH_EXCLUDES: readonly { line: string; alternatives: readonly string[] }[] = [
  { line: '.beads/', alternatives: ['.beads/', '.beads'] },
  { line: 'test-results/', alternatives: ['test-results/', 'test-results'] },
];

/** Adds each of {@link STEALTH_EXCLUDES} to the common `.git/info/exclude` unless a line already says so. Returns whether it wrote. */
export function excludeBeads(repoRoot: string, env?: NodeJS.ProcessEnv): boolean {
  const file = commonExcludePath(repoRoot, env);
  let current = '';
  try {
    current = fs.readFileSync(file, 'utf8');
  } catch {
    // no exclude file yet
  }
  const present = current.split(/\r?\n/).map((l) => l.trim());
  const missing = STEALTH_EXCLUDES.filter((e) => !e.alternatives.some((a) => present.includes(a))).map((e) => e.line);
  if (missing.length === 0) {
    return false;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${current}${current === '' || current.endsWith('\n') ? '' : '\n'}# Beadweaver (Stealth): keep the bead store and its run log out of the project\n${missing.join('\n')}\n`);
  return true;
}

/**
 * The `bd init` flags Stealth uses, verified on bd 1.3.1 in a temp repo with a temp HOME and GIT_CONFIG_GLOBAL
 * (docs/design/stealth.md): with `--stealth` the run left `git status` empty, made no commit, left the global git
 * config byte-identical, wrote no global gitignore or gitattributes and left `core.hooksPath` unset. Without it
 * `bd init` committed ("bd init: initialize beads issue tracking") or left an untracked root .gitignore. bd's help
 * says `--stealth` edits the global gitignore/gitattributes, which the epic forbids; the stealth-init test asserts
 * that it did not, so a bd upgrade that starts to is caught. It does rewrite bd's own user-level config
 * (`~/.beads/config.yaml`), which {@link initializeBeadsStealth} puts back.
 */
export const STEALTH_INIT_ARGS: readonly string[] = ['init', '--stealth', '--non-interactive', '--skip-hooks', '--skip-agents'];

/** bd's own user-level config. `bd init --stealth` rewrites it (verified on bd 1.3.1: it set `no-git-ops` for every repo the user has), and bd finds it through the OS account, so a temp HOME does not redirect it. */
export function globalBdConfigPath(): string {
  return path.join(os.homedir(), '.beads', 'config.yaml');
}

function snapshotFile(file: string): Buffer | null {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

/** Puts `file` back to `before`, (deleting it when it did not exist), if bd changed its bytes. Returns whether it had to. */
function restoreFile(file: string, before: Buffer | null): boolean {
  const after = snapshotFile(file);
  if ((before === null && after === null) || (before !== null && after !== null && before.equals(after))) {
    return false;
  }
  if (before === null) {
    fs.rmSync(file, { force: true });
  } else {
    fs.writeFileSync(file, before);
  }
  return true;
}

/**
 * The environment `bd init --stealth` runs in: a throwaway home, so the user-level config it rewrites (and any other
 * file it keeps under the home folder) lands there and is deleted, never in the real one. Windows programs find the home
 * through USERPROFILE and HOMEDRIVE/HOMEPATH as well as HOME, so all of them move. Git keeps its identity: its global
 * config is pointed at the real one, read-only.
 */
export function isolatedHomeEnv(base: NodeJS.ProcessEnv, home: string, realHome: string = os.homedir()): NodeJS.ProcessEnv {
  const realGitConfig = path.join(realHome, '.gitconfig');
  return {
    ...base,
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: path.parse(home).root.replace(/[\\/]+$/, ''),
    HOMEPATH: home.slice(path.parse(home).root.length - 1),
    ...(base.GIT_CONFIG_GLOBAL === undefined && fs.existsSync(realGitConfig) ? { GIT_CONFIG_GLOBAL: realGitConfig } : {}),
  };
}

/**
 * bw-egej.7: setup makes ONE kind of store whatever the Stealth choice: on this machine, no Dolt remote, no bd git hooks,
 * nothing about it tracked in the repo. Initialize Beads in `repoRoot`: exclude `.beads/` first, then `bd init` with {@link STEALTH_INIT_ARGS}
 * in an isolated home ({@link isolatedHomeEnv}), then put bd's user-level config back if it changed anyway. `--stealth`
 * is the only flag that keeps `bd init` from editing the tracked .gitignore or committing, but it also rewrites that
 * config (docs/design/stealth.md). Returns whether it had to restore.
 */
export function initializeBeadStore(repoRoot: string, options: { prefix?: string; env?: NodeJS.ProcessEnv; globalConfig?: string; storeDir?: string } = {}): { restoredGlobalConfig: boolean } {
  if (options.prefix !== undefined && !/^[A-Za-z][A-Za-z0-9-]*$/.test(options.prefix)) {
    throw new Error(`Not a usable bead prefix:${options.prefix}`);
  }
  excludeBeads(repoRoot, options.env);
  if (options.storeDir) {
    fs.mkdirSync(path.dirname(options.storeDir), { recursive: true });
  }
  const globalConfig = options.globalConfig ?? globalBdConfigPath();
  const before = snapshotFile(globalConfig);
  const args = [...STEALTH_INIT_ARGS, ...(options.prefix ? ['--prefix', options.prefix] : [])];
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stealth-home-'));
  // bd finds its user-level config through the OS account, which no environment variable redirects (verified on Windows),
  // so the file is made read-only while bd runs: its rewrite fails instead of moving the file's modification time.
  const mode = before ? fs.statSync(globalConfig).mode : undefined;
  if (before) {
    fs.chmodSync(globalConfig, 0o444);
  }
  let restored = false;
  try {
    const env = isolatedHomeEnv({ ...(options.env ?? process.env), ...(options.storeDir ? { BEADS_DIR: options.storeDir } : {}) }, tmpHome);
    execFileSync('bd', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true, env, stdio: 'pipe', shell: process.platform === 'win32' });
  } finally {
    if (before && mode !== undefined) {
      fs.chmodSync(globalConfig, mode & 0o777);
    }
    restored = restoreFile(globalConfig, before);
    try {
      fs.rmSync(tmpHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a lingering Dolt handle on Windows; the OS reaps the temp folder
    }
  }
  return { restoredGlobalConfig: restored };
}

/** The earlier name, from when only Stealth repos were set up this way (bw-egej.7: every repo is). */
export const initializeBeadsStealth = initializeBeadStore;
