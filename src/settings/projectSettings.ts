/**
 * Per-project settings kept outside every repo (docs/decisions.md, "Tool and workpiece": a project's
 * gate commands, allowed commands, merge path and id prefix belong to the tool install, not
 * the workpiece; the session cap is VS Code's user-scope `beadweaver.lite.maxSessions`, bw-yava): `~/.beadweaver/projects/<name>-<code>/settings.json` (bw-egej.5). Pure, no `vscode` import, so the extension and the
 * `bw` command-line tool (bw-smgt.2) share this one implementation and read identical values.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { ShadowTier } from '../dispatch/shadowRuns';
import { EVENT_MERGE_GATE, gateCommandsOf, parseValidation, resolveValidations, type Validation } from '../dispatch/validations';

export type MergePath = 'queue' | 'pr';

/** How Beadweaver lives in a repo (bw-dfsv.1, docs/design/stealth.md): committed and shared with the team, or invisible. */
export type RepoMode = 'stealthOff' | 'stealthOn';

/**
 * A recorded `mode`, read: the current values, and the pre-bw-gmwb ones (`shared` was Stealth off, `stealth` was Stealth on) so a
 * project file written before the rename keeps working. Anything else is unrecorded. Files are never rewritten for this: the next
 * choice writes the new value.
 */
export function parseRepoMode(v: unknown): RepoMode | undefined {
  switch (v) {
    case 'stealthOff':
    case 'shared':
      return 'stealthOff';
    case 'stealthOn':
    case 'stealth':
      return 'stealthOn';
    default:
      return undefined;
  }
}
/** Where a Stealth repo's bead store lives: in the checkout (excluded via .git/info/exclude) or under ~/.beadweaver/stores/. */
export type StoreLocation = 'checkout' | 'home';

export interface ProjectSettings {
  /** Build and test commands the gate reruns during verify (was `beadweaver.lite.verifyCommands`). */
  gateCommands: string[];
  /** Path filters for gate commands (bw-zgdn): `{ "<a gateCommands entry>": ["kit/", "!kit/test/"] }`. The merge queue's
   * rerun runs such a command only when the bead's diff touches one of its paths; a command not named always runs. */
  gatePaths: Record<string, string[]>;
  /** Time limits in minutes (bw-nfrt): `{ "<a command, or kit | integration>": 45 }`, read by verify and the merge queue's
   * re-check (`commandLimit`, verifyWorkspace.ts). A command not covered keeps its tier's built-in limit, else 10 minutes.
   * Absent until set. */
  gateTimeouts?: Record<string, number>;
  /** The gate commands the project's committed file names (bw-fwqv), set only by the layered read (`settingsLayers.ts`): no
   * local setting removes them from the merge gate. Never read from or written to a settings file. */
  committedGateCommands?: string[];
  /** Extra commands a dispatched session may run beyond the defaults (was `beadweaver.lite.allowedCommands`). */
  allowedCommands: string[];
  /** How a bead reaches `main`: Beadweaver's merge queue, or a plain GitHub PR. */
  mergePath: MergePath;
  /** The bead-id prefix this project enforces (the kit's `idFormat`), or '' for none. */
  idPrefix: string;
  /** Commands interval checks run against main's tip when it has moved (bw-ebra, src/dispatch/intervalChecks.ts);
   * empty, the default, turns them off. Set only in this file: never migrated from a repo's settings. */
  intervalCommands: string[];
  /** Minutes between interval-check runs. */
  intervalMinutes: number;
  /** Heavy tiers the merge queue runs, non-blocking, after each merge whose changes touch their paths (bw-atnb,
   * src/dispatch/shadowRuns.ts); empty, the default, turns them off. Like intervalCommands, set only in this file. */
  shadowTiers: ShadowTier[];
  /** What a red post-merge gate does once its culprit bead is known (bw-zwmx): `revert` (the default) reverts the
   * culprit through the merge queue; `fixForward` makes the red-main bead the fix bead instead. Like
   * intervalCommands, set only in this file: never migrated from a repo's settings. */
  onPostMergeFailure: PostMergeFailure;
  /** True only when the file names `onPostMergeFailure` itself (bw-unfy.2): `queueRerun: never` needs a chosen response to a
   * red main, not the default one. Present only when recorded. */
  onPostMergeFailureSet?: true;
  /** Whether the merge queue reruns the gate after merging (bw-unfy.1): `whenChanged` (the default) skips the rerun when
   * the merged tree is the tree verify already passed; `always` reruns every time; `never` (bw-unfy.2) lands without it
   * when the interval checks cover every gate command, onPostMergeFailure is set and main's last interval run was green
   * (else it acts as `whenChanged`). Set only in this file. */
  queueRerun: QueueRerun;
  /** How many of the machine's test slots (machine.json `testSlots`) this project's runs may hold at once (bw-unfy.6): a
   * ceiling, not a reservation, and capped at the machine total. scripts/test-slot.js reads the same key. Set only in this file. */
  testSlotLimit: number;
  /** Who waits first for a test slot within this project (bw-unfy.7): `sessions` or `merging` favours that class, each
   * bounded so the other still gets a slot; `balanced` is first come, first served. `merging` is the default (bw-hmmn): a merge's
   * verification, then a session's, then background runs. scripts/test-slot.js reads the same key. */
  testPriority: TestPriority;
  /** Repo-relative folders where verify lets a bead branch add media (bw-vbsy.4, scripts/media-rule.js), beyond the built-in list
   * (docs/images, docs/design, resources, media, fixtures, the film sources). Local and global only: a branch must not widen its own rule. */
  mediaFolders: string[];
  /** The declared validations table (bw-djaj, docs/design/conventions.md "Validations"): name, commands, trigger. The
   * keys above are read as aliases into it (`resolveValidations`); an entry here of the same name replaces its alias. */
  validations: Validation[];
  /** Local-time windows (`"22:00-06:00"`) inside which a cron or condition validation never starts. */
  quietWindows: string[];
  /** How many beads one scheduled check (the full pass) covers before a bead that lands no longer stops it and restarts it
   * on the new tip (bw-jxjg.2); default 5. A bead that lands during a run of this size starts the next group. */
  passGroupSize: number;
  /** What verify does when a session wrote outside its worktree (bw-dhns.11): `list` names the paths at Merge, `sendBack`
   * fails the check and returns the bead to its session, `hold` (the default, bw-dhns.12) fails it and waits on the user. */
  onOutsideWrite: OutsideReaction;
  /** Whether a session starts when the OS boundary cannot be set up (bw-dhns.11): `detectOnly` (the default) or `refuse`. */
  onNoBoundary: NoBoundaryLaunch;
  /** The user's switch for the OS boundary (bw-dhns.6): `off` starts new sessions without it; writes outside are then only detected. */
  sessionBoundary: 'on' | 'off';
  /** Folders a sandboxed session cannot read, so that no socket in them answers (bw-dhns.7): Docker, systemd, WSL. */
  sandboxHiddenPaths: string[];
  /** The user's recorded choice for this repo (bw-dfsv.1); absent until they choose, and absent means today's (Shared) behaviour. */
  mode?: RepoMode;
  /** Where a Stealth repo's store lives; absent until chosen. Read through src/backend/stealth.ts. */
  storeLocation?: StoreLocation;
  /** The user said "Don't ask again, just me" to the snapshot-reads prompt for this repo (bw-dfsv.1); absent until they do. */
  snapshotPromptDismissed?: boolean;
  /** Stealth only (bw-dfsv.3): the `.beads` folder Select Repository chose, kept here instead of in the committed `.vscode/settings.json`. Keyed by the workspace folder's name. */
  repositoryPath?: string;
  /** Stealth only (bw-dfsv.3): the ranking mode Toggle Ranking Mode chose, kept here instead of in `.vscode/settings.json`. */
  rankMode?: 'epicFirst' | 'priorityFirst';
  /** The branch beads land on when it is not the repo's default branch (bw-rjqy); absent means the default branch. Read by
   * kit/hooks/lib/main-branch.js, the one resolver, straight from this file; recorded here so nothing enters a Stealth repo's tree. */
  targetBranch?: string;
  /** Stealth only (bw-perw): how Merge lands a bead, `pullRequest` (push a neutral branch, open a PR) or `local` (squash onto the
   * local target branch, push nothing). Absent until chosen: `stealthLanding` (src/backend/stealth.ts) then decides from origin. */
  landing?: StealthLanding;
  /** bw-vbsy.11: the merge queue pushes each land to a staging branch and advances `main` only once GitHub's checks on that
   * commit pass (src/dispatch/landChecks.ts). Absent (the default) means it pushes `main` straight, as before. Local layer only,
   * like `mode`: it is how this machine's queue behaves, not something a landed change should be able to turn off. */
  requireChecks?: true;
  /** bw-skty: Merge is offered only when GitHub CI on the bead branch's tip is green (src/dispatch/ciGate.ts). Absent (the
   * default) keeps today's behaviour, for a project with no free CI. Local layer only, like `requireChecks`. */
  githubCi?: true;
  /** Minutes the queue waits for those checks before it gives the bead back; absent means `DEFAULT_CHECKS_TIMEOUT_MINUTES`. */
  checksTimeoutMinutes?: number;
  /** Where a command writes its JUnit XML results (bw-nabw): `{ "<command>": "<path relative to the checkout>" }`. A command
   * not named is looked for at the usual places (`DEFAULT_RESULT_PATHS`). Absent until set; local and global layers only. */
  testResultsPaths?: Record<string, string>;
  /** bw-aztk: the user switched Beadweaver off for this project. Local only, like `mode`, and kept beside it: re-enabling removes
   * this key and nothing else, so the mode, store location and every other choice come back as they were. Absent means enabled. */
  disabled?: true;
}

/** How a Stealth repo's beads land (bw-perw, docs/design/stealth.md). */
export type StealthLanding = 'pullRequest' | 'local';

export type PostMergeFailure = 'revert' | 'fixForward';

export type OutsideReaction = 'list' | 'sendBack' | 'hold';

export type NoBoundaryLaunch = 'detectOnly' | 'refuse';

/** `never` (bw-unfy.2) lands without the rerun, but only while `neverRerunFallback` (intervalChecks.ts) finds nothing against it. */
export type QueueRerun = 'always' | 'whenChanged' | 'never';

export type TestPriority = 'sessions' | 'balanced' | 'merging';

export const DEFAULT_INTERVAL_MINUTES = 30;
export const DEFAULT_TEST_SLOT_LIMIT = 2;
export const DEFAULT_PASS_GROUP_SIZE = 5;

export function defaultProjectSettings(): ProjectSettings {
  return { gateCommands: [], gatePaths: {}, allowedCommands: [], mergePath: 'queue', idPrefix: '', intervalCommands: [], intervalMinutes: DEFAULT_INTERVAL_MINUTES, shadowTiers: [], onPostMergeFailure: 'revert', queueRerun: 'whenChanged', testSlotLimit: DEFAULT_TEST_SLOT_LIMIT, testPriority: 'merging', mediaFolders: [], validations: [], quietWindows: [], passGroupSize: DEFAULT_PASS_GROUP_SIZE, onOutsideWrite: 'hold', onNoBoundary: 'detectOnly', sessionBoundary: 'on', sandboxHiddenPaths: ['/run'] };
}

// The one function that names a project's local-settings folder lives in the kit (node builtins, no git process), so the kit's
// resolver and this extension cannot disagree (bw-egej.5).
const projectKeys = require('../../kit/hooks/lib/project-key.js') as {
  beadweaverHome(): string;
  mainCheckoutOf(repoRoot: string): string | null;
  projectCode(mainRoot: string): string;
  projectKey(repoRoot: string): string;
  projectDir(home: string, key: string): string;
  projectSettingsFile(home: string, key: string): string;
  legacyProjectFile(home: string, folderName: string): string;
};

/** `BEADWEAVER_HOME`, else `~/.beadweaver`. A test passes its own fixture directory instead of calling this. */
export function beadweaverHome(): string {
  return projectKeys.beadweaverHome();
}

/**
 * The project key a settings folder is named by: `<main checkout's folder name>-<six hex digits of its full path>`. Any path in the
 * repo or one of its worktrees gives the same key, and two clones in same-named folders give different ones (bw-egej.5).
 */
export function projectName(repoRoot: string): string {
  return projectKeys.projectKey(repoRoot);
}

/** Where the project `name` (a key from `projectName`) keeps its local settings under `home`: `projects/<key>/settings.json`. */
export function projectSettingsPath(home: string, name: string): string {
  return projectKeys.projectSettingsFile(home, name);
}

/** The project's folder under `home`, which holds `settings.json` and the `location.json` that says which checkout it belongs to. */
export function projectFolderPath(home: string, name: string): string {
  return projectKeys.projectDir(home, name);
}

/** The main checkout `repoRoot` belongs to (a path under no repo is its own), as the key's code is made from it. */
export function mainCheckoutRoot(repoRoot: string): string {
  return projectKeys.mainCheckoutOf(repoRoot) ?? path.resolve(repoRoot);
}

/** The pre-bw-egej.5 settings file for a folder name, `projects/<name>.json`. Only the one-time move reads it. */
export function legacyProjectSettingsPath(home: string, folderName: string): string {
  return projectKeys.legacyProjectFile(home, folderName);
}

/** The code a main checkout's path gives (exported for the adoption check). */
export function projectCodeOf(mainRoot: string): string {
  return projectKeys.projectCode(mainRoot);
}

function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [];
}

/** `{ command: path }` with every blank command or path dropped (bw-nabw). */
export function resultsPaths(v: unknown): Record<string, string> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [command, p] of Object.entries(v)) {
    if (command.trim() !== '' && typeof p === 'string' && p.trim() !== '') {
      out[command] = p.trim();
    }
  }
  return out;
}

function gatePaths(v: unknown): Record<string, string[]> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const [command, paths] of Object.entries(v)) {
    const list = stringArray(paths);
    if (command.trim() !== '' && Array.isArray(paths) && list.length > 0) {
      out[command] = list;
    }
  }
  return out;
}

/** `{ key: minutes }` with every blank key or non-positive value dropped (bw-nfrt). */
function gateTimeouts(v: unknown): Record<string, number> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return {};
  }
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => e[0].trim() !== '' && typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0));
}

function shadowTiers(v: unknown): ShadowTier[] {
  if (!Array.isArray(v)) {
    return [];
  }
  return v.flatMap((t): ShadowTier[] => {
    if (t === null || typeof t !== 'object') {
      return [];
    }
    const { tier, command, paths } = t as Record<string, unknown>;
    return typeof tier === 'string' && tier.trim() !== '' && typeof command === 'string' && command.trim() !== '' && Array.isArray(paths)
      ? [{ tier, command, paths: stringArray(paths) }]
      : [];
  });
}

function positiveInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback;
}

/**
 * Reads `home`'s settings file for `name`. A missing file, unreadable JSON, a non-object, or any single
 * invalid field falls back to the default for that field (or the whole default, for a missing/bad file) --
 * never throws, so a bad file never takes the gate down.
 */
export function readProjectSettings(home: string, name: string): ProjectSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(projectSettingsPath(home, name), 'utf8'));
  } catch {
    return defaultProjectSettings();
  }
  return parseProjectSettings(raw);
}

/** One parsed layer's worth of fields (bw-mjzh.9): every invalid or missing field takes its default; a non-object is all defaults. */
export function parseProjectSettings(raw: unknown): ProjectSettings {
  const defaults = defaultProjectSettings();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const r = raw as Record<string, unknown>;
  return {
    gateCommands: stringArray(r.gateCommands),
    gatePaths: gatePaths(r.gatePaths),
    allowedCommands: stringArray(r.allowedCommands),
    mergePath: r.mergePath === 'pr' ? 'pr' : 'queue',
    idPrefix: typeof r.idPrefix === 'string' ? r.idPrefix : '',
    intervalCommands: stringArray(r.intervalCommands),
    intervalMinutes: positiveInt(r.intervalMinutes, DEFAULT_INTERVAL_MINUTES),
    shadowTiers: shadowTiers(r.shadowTiers),
    onPostMergeFailure: r.onPostMergeFailure === 'fixForward' ? 'fixForward' : 'revert',
    queueRerun: r.queueRerun === 'always' || r.queueRerun === 'never' ? r.queueRerun : 'whenChanged',
    testSlotLimit: positiveInt(r.testSlotLimit, DEFAULT_TEST_SLOT_LIMIT),
    testPriority: r.testPriority === 'sessions' || r.testPriority === 'balanced' ? r.testPriority : 'merging',
    mediaFolders: stringArray(r.mediaFolders),
    validations: Array.isArray(r.validations) ? r.validations.flatMap((v) => parseValidation(v) ?? []) : [],
    quietWindows: stringArray(r.quietWindows),
    passGroupSize: positiveInt(r.passGroupSize, DEFAULT_PASS_GROUP_SIZE),
    onOutsideWrite: r.onOutsideWrite === 'sendBack' || r.onOutsideWrite === 'list' ? r.onOutsideWrite : 'hold',
    onNoBoundary: r.onNoBoundary === 'refuse' ? 'refuse' : 'detectOnly',
    sessionBoundary: r.sessionBoundary === 'off' ? 'off' : 'on',
    // An empty list is a choice (hide nothing); only an absent or malformed one takes the default.
    sandboxHiddenPaths: Array.isArray(r.sandboxHiddenPaths) ? stringArray(r.sandboxHiddenPaths) : ['/run'],
    // Present only when recorded, so an unset repo reads exactly as the defaults do.
    ...(r.onPostMergeFailure === 'revert' || r.onPostMergeFailure === 'fixForward' ? { onPostMergeFailureSet: true as const } : {}),
    ...(parseRepoMode(r.mode) ? { mode: parseRepoMode(r.mode) } : {}),
    ...(r.storeLocation === 'checkout' || r.storeLocation === 'home' ? { storeLocation: r.storeLocation } : {}),
    ...(r.snapshotPromptDismissed === true ? { snapshotPromptDismissed: true } : {}),
    ...(typeof r.repositoryPath === 'string' && r.repositoryPath.trim() !== '' ? { repositoryPath: r.repositoryPath } : {}),
    ...(typeof r.targetBranch === 'string' && r.targetBranch.trim() !== '' ? { targetBranch: r.targetBranch.trim() } : {}),
    ...(r.rankMode === 'epicFirst' || r.rankMode === 'priorityFirst' ? { rankMode: r.rankMode } : {}),
    ...(r.landing === 'pullRequest' || r.landing === 'local' ? { landing: r.landing } : {}),
    ...(Object.keys(resultsPaths(r.testResultsPaths)).length > 0 ? { testResultsPaths: resultsPaths(r.testResultsPaths) } : {}),
    ...(Object.keys(gateTimeouts(r.gateTimeouts)).length > 0 ? { gateTimeouts: gateTimeouts(r.gateTimeouts) } : {}),
    ...(r.requireChecks === true ? { requireChecks: true as const } : {}),
    ...(r.githubCi === true ? { githubCi: true as const } : {}),
    ...(r.disabled === true ? { disabled: true as const } : {}),
    ...(typeof r.checksTimeoutMinutes === 'number' && Number.isInteger(r.checksTimeoutMinutes) && r.checksTimeoutMinutes >= 1 ? { checksTimeoutMinutes: r.checksTimeoutMinutes } : {}),
  };
}

/**
 * The defaults a new settings file is seeded with: without `onOutsideWrite`, `onNoBoundary` (bw-dhns.11),
 * `sessionBoundary` and `sandboxHiddenPaths`. A key
 * written here is a local-layer choice, which would outrank the user's own file and survive a change of default.
 */
function seedSettings(): Record<string, unknown> {
  const { onOutsideWrite: _write, onNoBoundary: _boundary, sessionBoundary: _switch, sandboxHiddenPaths: _hidden, ...rest } = defaultProjectSettings();
  return rest;
}

/** Reads `name`'s settings file as a loose object for a keep-unknown-keys update; an unreadable one becomes the defaults. */
function readLoose(dest: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(fs.readFileSync(dest, 'utf8')) as unknown;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
  } catch {
    // fall through to the defaults
  }
  return seedSettings();
}

let settingsGeneration = 0;

/** Counts the settings-file writes made through this module (bw-caec): a memo keyed on it (rootMemo.ts) is invalid after any of them. */
export function projectSettingsGeneration(): number {
  return settingsGeneration;
}

type WriteNote = (file: string, write: () => void) => void;
const unnoted: WriteNote = (_file, write) => write();
let noteWrite = unnoted;

/** Has every settings write noted (ownWrites.ts, the extension only); `undefined` stops. */
export function noteSettingsWrites(note: WriteNote | undefined): void {
  noteWrite = note ?? unnoted;
}

/** The one way a settings file is written; `flag` as `fs.writeFileSync` takes it. */
export function writeSettingsFile(dest: string, text: string, flag = 'w'): void {
  noteWrite(dest, () => fs.writeFileSync(dest, text, { flag }));
  settingsGeneration += 1;
}

/** Records one boolean flag for `name` in `home`'s settings file, keeping every other key. Writes only under `home`. */
export function writeProjectFlag(home: string, name: string, flag: 'snapshotPromptDismissed', value: boolean): void {
  const dest = projectSettingsPath(home, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify({ ...readLoose(dest), [flag]: value }, null, 2) + '\n');
}

/** Records `repositoryPath` or `rankMode` for `name` in `home`'s settings file (bw-dfsv.3), keeping every other key. Writes only under `home`. */
export function writeProjectValue(home: string, name: string, key: 'repositoryPath' | 'rankMode', value: string): void {
  const dest = projectSettingsPath(home, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify({ ...readLoose(dest), [key]: value }, null, 2) + '\n');
}

/**
 * Records the user's mode choice for `name` in `home`'s settings file, keeping every other key the file holds
 * (including ones this version does not know). Creates the file when missing; an unreadable one is replaced by
 * the defaults plus the choice. Writes only under `home`, never into a repo.
 */
export function writeProjectMode(home: string, name: string, mode: RepoMode, storeLocation?: StoreLocation): void {
  const dest = projectSettingsPath(home, name);
  let existing: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(dest, 'utf8')) as unknown;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      existing = raw as Record<string, unknown>;
    }
  } catch {
    existing = seedSettings();
  }
  const next: Record<string, unknown> = { ...existing, mode };
  if (mode === 'stealthOn' && storeLocation) {
    next.storeLocation = storeLocation;
  } else {
    delete next.storeLocation;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify(next, null, 2) + '\n');
}

/**
 * Switches Beadweaver off (or back on) for `name` (bw-aztk), keeping every other key, so re-enabling restores the recorded mode and
 * choices. Writes only under `home`, never into a repo; the bead store is not touched.
 */
export function writeProjectDisabled(home: string, name: string, disabled: boolean): void {
  const dest = projectSettingsPath(home, name);
  const next: Record<string, unknown> = { ...readLoose(dest) };
  if (disabled) {
    next.disabled = true;
  } else {
    delete next.disabled;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify(next, null, 2) + '\n');
}

/** Whether the user switched Beadweaver off for the project at `repoRoot` (bw-aztk). Reads one file under `home`; never throws. */
export function isProjectDisabled(home: string, repoRoot: string): boolean {
  return readProjectSettings(home, projectName(repoRoot)).disabled === true;
}

/** Records (or, with `undefined`, clears) how a Stealth repo's beads land (bw-perw), keeping every other key. Writes only under `home`. */
export function writeProjectLanding(home: string, name: string, landing: StealthLanding | undefined): void {
  const dest = projectSettingsPath(home, name);
  const next: Record<string, unknown> = { ...readLoose(dest) };
  if (landing === undefined) {
    delete next.landing;
  } else {
    next.landing = landing;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify(next, null, 2) + '\n');
}

/**
 * Records (or, with a blank `branch`, clears) the repo's target branch (bw-rjqy) in the project's settings file, keeping every
 * other key. The one writer behind the setup page and the Set Target Branch command; the kit's resolver reads the key back.
 */
export function writeProjectTargetBranch(home: string, name: string, branch: string | undefined): void {
  const dest = projectSettingsPath(home, name);
  let existing: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(dest, 'utf8')) as unknown;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      existing = raw as Record<string, unknown>;
    }
  } catch {
    // no file yet (or an unreadable one): start from an empty object, so only this key is written
  }
  const next: Record<string, unknown> = { ...existing };
  const trimmed = branch?.trim() ?? '';
  if (trimmed === '') {
    delete next.targetBranch;
  } else {
    next.targetBranch = trimmed;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify(next, null, 2) + '\n');
}

/**
 * Migrates the `beadweaver.lite.*` values out of the repo's committed `vscodeSettingsPath` (its
 * `.vscode/settings.json`) into `home`'s settings file for `name`, once: if that file already exists, this
 * reads nothing and returns `migrated: false`. The source file is only ever read here, never written, so a
 * later edit to it -- on this branch or any other -- changes nothing the gate runs. A source with none of
 * of the two keys set also leaves no settings file (nothing to migrate).
 */
export function migrateProjectSettings(home: string, name: string, vscodeSettingsPath: string): { migrated: boolean } {
  const dest = projectSettingsPath(home, name);
  if (fs.existsSync(dest)) {
    return { migrated: false };
  }
  let vscodeSettings: unknown;
  try {
    vscodeSettings = JSON.parse(fs.readFileSync(vscodeSettingsPath, 'utf8'));
  } catch {
    return { migrated: false };
  }
  if (vscodeSettings === null || typeof vscodeSettings !== 'object' || Array.isArray(vscodeSettings)) {
    return { migrated: false };
  }
  const v = vscodeSettings as Record<string, unknown>;
  const gateCommands = stringArray(v['beadweaver.lite.verifyCommands']);
  const allowedCommands = stringArray(v['beadweaver.lite.allowedCommands']);
  // `beadweaver.lite.maxSessions` is not migrated: the cap stays in VS Code Settings (user scope, bw-yava).
  if (gateCommands.length === 0 && allowedCommands.length === 0) {
    return { migrated: false };
  }
  const settings = { ...seedSettings(), gateCommands, allowedCommands };
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify(settings, null, 2) + '\n');
  return { migrated: true };
}

/**
 * The one notice shown when `migrateProjectSettings` copied the workspace's commands out of `.vscode/settings.json`
 * (bw-egej.6): what was copied, where it now lives (outside the repo, so an agent's branch cannot change commands
 * Beadweaver runs unattended) and how to open it.
 */
export function migrationNotice(home: string, name: string): string {
  return `Beadweaver copied this workspace's verify and allowed commands into ${projectSettingsPath(home, name)}, outside the repo. ` +
    'That file is now the only one Beadweaver reads for them; the beadweaver.lite settings no longer do anything. ' +
    'Run "Beadweaver: Open Project Settings" to change them.';
}

/**
 * Adds `entries` to the explicit `validations` table of `name`'s settings file under `home`, keeping every other key.
 * An entry whose name the table already holds is left exactly as the human wrote it (`kept`), so an install never
 * overwrites an edit; an entry that is not a usable validation is skipped. Writes only under `home`, never a repo.
 */
export function addProjectValidations(home: string, name: string, entries: readonly Validation[]): { added: string[]; kept: string[] } {
  const dest = projectSettingsPath(home, name);
  const existing = readLoose(dest);
  const table = Array.isArray(existing.validations) ? [...(existing.validations as unknown[])] : [];
  const have = new Set(table.map((v) => (v !== null && typeof v === 'object' ? (v as { name?: unknown }).name : undefined)));
  const added: string[] = [];
  const kept: string[] = [];
  for (const e of entries) {
    if (!parseValidation(e)) {
      continue;
    }
    if (have.has(e.name)) {
      kept.push(e.name);
    } else {
      table.push(e);
      added.push(e.name);
    }
  }
  if (added.length > 0) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writeSettingsFile(dest, JSON.stringify({ ...existing, validations: table }, null, 2) + '\n');
  }
  return { added, kept };
}

/** Records `gateCommands` for `name` in `home`'s settings file (bw-thax.3), keeping every other key. Writes only under `home`, never a repo. */
export function writeProjectGateCommands(home: string, name: string, commands: readonly string[]): void {
  const dest = projectSettingsPath(home, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeSettingsFile(dest, JSON.stringify({ ...readLoose(dest), gateCommands: [...commands] }, null, 2) + '\n');
}

/** The effective validations table of `settings`: the three older keys as aliases, then the explicit table. */
export function validationsOf(settings: ProjectSettings): Validation[] {
  const table = resolveValidations(settings);
  // bw-fwqv: an explicit `gate` entry replaces the alias, which must not take the committed commands with it.
  const gate = gateCommandsOf(table);
  const dropped = (settings.committedGateCommands ?? []).filter((c) => !gate.includes(c));
  return dropped.length === 0 ? table : [{ name: 'committed-gate', commands: dropped, trigger: 'event', on: EVENT_MERGE_GATE }, ...table];
}
