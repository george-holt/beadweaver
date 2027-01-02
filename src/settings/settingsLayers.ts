/**
 * Settings in three layers (docs/design/main-authority.md 4.11, bw-mjzh.9), over projectSettings.ts: local
 * (`~/.beadweaver/projects/<name>.json`), project (`.beadweaver/settings.json`) and user (`~/.beadweaver/settings.json`),
 * resolved per field -- local, then project, then user, then the built-in default (bw-egej.4: Claude Code's names; the
 * identifiers `repo` and `global` stay in `RawLayers` and the gate policy, never shown). A field that is present but
 * invalid in one layer falls back to the next. Gate commands are the exception: see `addCommittedGate`.
 *
 * The project layer is read from the landed tree, `git show refs/beadweaver/<main>:.beadweaver/settings.json`, never from a
 * working tree: a session that edits the file changes nothing until the edit lands through the queue, and the verify and
 * land of that very bead run under the settings of its base. A setting that constrains what a session may do is not
 * repo-settable (`REPO_FORBIDDEN`): a landed change to it would widen the next session with only the merge as review.
 *
 * Pure of `vscode`, so the extension and the `bw` CLI read identical values.
 */

import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { FALLBACK_MAIN, findMainRef, resolveMainRefAsync } from '../dispatch/mainBranch';
import { checkValidation } from '../dispatch/validations';
import { parseProjectSettings, projectSettingsPath, type ProjectSettings } from './projectSettings';

/** The layers as shown (bw-egej.4, Claude Code's words): `project` is `RawLayers.repo`, `user` is `RawLayers.global`. */
export type Layer = 'local' | 'project' | 'user' | 'default';
export type LandStrategy = 'squash' | 'merge';

export const DEFAULT_CATCH_UP_MINUTES = 5;
const execFileAsync = promisify(execFile);
const REPO_SETTINGS_FILE ='.beadweaver/settings.json';

/** The project settings plus the two fields the integration-ref design declares through the layers. */
export type LayeredSettings = ProjectSettings & { landStrategy: LandStrategy; catchUpMinutes: number };

interface Field {
  key: keyof LayeredSettings;
  /** False: a session-constraining or host-unattended setting, local and user only. */
  repo: boolean;
  valid(raw: unknown): boolean;
}

const isStrings = (v: unknown): boolean => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isPosInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const oneOf =
  (...values: string[]) =>
  (v: unknown): boolean =>
    typeof v === 'string' && values.includes(v);
const isObject = (v: unknown): boolean => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every layered field, in the order `bw settings show` prints them. */
export const FIELDS: readonly Field[] = [
  { key: 'landStrategy', repo: true, valid: oneOf('squash', 'merge') },
  { key: 'catchUpMinutes', repo: true, valid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 },
  { key: 'mergePath', repo: true, valid: oneOf('queue', 'pr') },
  { key: 'onPostMergeFailure', repo: true, valid: oneOf('revert', 'fixForward') },
  { key: 'idPrefix', repo: true, valid: (v) => typeof v === 'string' },
  { key: 'gateCommands', repo: true, valid: isStrings },
  { key: 'gatePaths', repo: true, valid: (v) => isObject(v) && Object.values(v as object).every(isStrings) },
  { key: 'gateTimeouts', repo: true, valid: (v) => isObject(v) && Object.values(v as object).every((n) => typeof n === 'number' && n > 0) },
  { key: 'intervalMinutes', repo: true, valid: isPosInt },
  { key: 'quietWindows', repo: true, valid: isStrings },
  { key: 'passGroupSize', repo: true, valid: isPosInt },
  // Constrain a session, or run on the host unattended: local and user only.
  { key: 'allowedCommands', repo: false, valid: isStrings },
  { key: 'intervalCommands', repo: false, valid: isStrings },
  { key: 'shadowTiers', repo: false, valid: Array.isArray },
  { key: 'queueRerun', repo: false, valid: oneOf('always', 'whenChanged', 'never') },
  { key: 'testSlotLimit', repo: false, valid: isPosInt },
  { key: 'testPriority', repo: false, valid: oneOf('sessions', 'balanced', 'merging') },
  { key: 'validations', repo: false, valid: Array.isArray },
  { key: 'mediaFolders', repo: false, valid: isStrings },
  { key: 'testResultsPaths', repo: false, valid: (v) => isObject(v) && Object.values(v as object).every((p) => typeof p === 'string') },
  { key: 'onOutsideWrite', repo: false, valid: oneOf('list', 'sendBack', 'hold') },
  { key: 'onNoBoundary', repo: false, valid: oneOf('detectOnly', 'refuse') },
  { key: 'sessionBoundary', repo: false, valid: oneOf('on', 'off') },
  { key: 'sandboxHiddenPaths', repo: false, valid: isStrings },
];

/** Keys a repo file may not set that are not (or no longer) fields above: the session cap is VS Code's `beadweaver.lite.maxSessions` (bw-yava). */
const REPO_FORBIDDEN_EXTRA = ['sessionCap'];

export interface RawLayers {
  local?: unknown;
  repo?: unknown;
  global?: unknown;
}

export interface SettingsReport {
  settings: LayeredSettings;
  /** Which layer each field's value came from. */
  sources: Record<string, Layer>;
  /** Ignored or fallen-back values, one line each; the caller logs them. */
  warnings: string[];
}

const asObject = (raw: unknown): Record<string, unknown> => (isObject(raw) ? (raw as Record<string, unknown>) : {});

/** Parses one field's value out of a layer that holds a valid raw value for it. */
function valueOf(key: keyof LayeredSettings, raw: unknown): unknown {
  switch (key) {
    case 'landStrategy':
      return raw === 'merge' ? 'merge' : 'squash';
    case 'catchUpMinutes':
      return raw;
    default:
      return (parseProjectSettings({ [key]: raw }) as unknown as Record<string, unknown>)[key];
  }
}

/** Resolves already-read layers per field. Pure: no file or git access. */
export function resolveSettings(layers: RawLayers): SettingsReport {
  const local = asObject(layers.local);
  const repo = asObject(layers.repo);
  const global = asObject(layers.global);
  const warnings: string[] = [];

  const forbidden = new Set<string>([...FIELDS.filter((f) => !f.repo).map((f) => f.key as string), ...REPO_FORBIDDEN_EXTRA]);
  for (const key of Object.keys(repo)) {
    if (forbidden.has(key)) {
      warnings.push(`project settings: ${key} ignored -- it constrains what a session may do (R12), so it is local and user only`);
    }
  }

  const base = parseProjectSettings(local) as LayeredSettings;
  const out = { ...base, landStrategy: 'squash', catchUpMinutes: DEFAULT_CATCH_UP_MINUTES } as LayeredSettings;
  const sources: Record<string, Layer> = {};
  const defaults = { ...parseProjectSettings({}), landStrategy: 'squash', catchUpMinutes: DEFAULT_CATCH_UP_MINUTES } as Record<string, unknown>;

  for (const field of FIELDS) {
    const key = field.key as string;
    const order: [Layer, Record<string, unknown>][] = [['local', local], ...(field.repo ? [['project', repo] as [Layer, Record<string, unknown>]] : []), ['user', global]];
    let found: Layer = 'default';
    let value: unknown = defaults[key];
    for (const [layer, obj] of order) {
      if (!(key in obj)) {
        continue;
      }
      if (field.valid(obj[key])) {
        if (key === 'validations') {
          // bw-tfwx.1: an entry that is not a usable validation is dropped by the parser; say which and why.
          (obj[key] as unknown[]).forEach((entry, i) => {
            const checked = checkValidation(entry);
            if (!checked.ok) {
              const label = isObject(entry) && typeof (entry as Record<string, unknown>).name === 'string' ? ` ${JSON.stringify((entry as Record<string, unknown>).name)}` : '';
              warnings.push(`${layer} settings: validations[${i}]${label} ignored (${checked.reason})`);
            }
          });
        }
        found = layer;
        value = valueOf(field.key, obj[key]);
        break;
      }
      warnings.push(`${layer} settings: ${key} is invalid (${JSON.stringify(obj[key])}), falling back to the next layer`);
    }
    (out as unknown as Record<string, unknown>)[key] = value;
    sources[key] = found;
  }
  addCommittedGate(out, sources, repo, local);
  // `queueRerun: never` needs a chosen response to a red main (bw-unfy.2): recorded when any layer names it validly.
  const named = [local, repo, global].some((l) => l.onPostMergeFailure === 'revert' || l.onPostMergeFailure === 'fixForward');
  if (named) {
    out.onPostMergeFailureSet = true;
  } else {
    delete out.onPostMergeFailureSet;
  }
  return { settings: out, sources, warnings };
}

/**
 * The one exception to per-field resolution (bw-fwqv): committed gate commands always run. The local layer adds commands,
 * with its own paths, and cannot drop a committed one or narrow when it runs -- a local list that replaced the committed
 * one let a bead pass verify without a check the project requires.
 */
function addCommittedGate(out: LayeredSettings, sources: Record<string, Layer>, repo: Record<string, unknown>, local: Record<string, unknown>): void {
  const project = parseProjectSettings(repo);
  const committed = project.gateCommands;
  if (committed.length === 0) {
    return;
  }
  const extra = parseProjectSettings(local).gateCommands.filter((c) => !committed.includes(c));
  const pick = (commands: readonly string[], paths: Record<string, string[]>): [string, string[]][] =>
    commands.filter((c) => paths[c]).map((c) => [c, paths[c]]);
  out.gatePaths = Object.fromEntries([...pick(committed, project.gatePaths), ...pick(extra, out.gatePaths)]);
  out.gateCommands = [...committed, ...extra];
  out.committedGateCommands = committed;
  sources.gateCommands = extra.length > 0 ? 'local' : 'project';
  sources.gatePaths = 'project';
}

function readJsonObject(file: string, label: string, warnings: string[]): unknown {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined; // no file is no layer
  }
  return parseLayer(text, label, warnings);
}

function parseLayer(text: string, label: string, warnings: string[]): unknown {
  try {
    const raw = JSON.parse(text) as unknown;
    if (!isObject(raw)) {
      warnings.push(`${label} settings: not a JSON object, ignored`);
      return undefined;
    }
    return raw;
  } catch (e) {
    warnings.push(`${label} settings: not valid JSON (${e instanceof Error ? e.message : String(e)}), ignored`);
    return undefined;
  }
}

/** `.beadweaver/settings.json` as the landed ref holds it; undefined when the ref or the file is absent. One local git call, no network. */
export function showRepoSettings(repoRoot: string, mainRef: string = findMainRef(repoRoot) ?? FALLBACK_MAIN): string | undefined {
  try {
    return execFileSync('git', ['show', `refs/beadweaver/${mainRef}:${REPO_SETTINGS_FILE}`], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, windowsHide: true });
  } catch {
    return undefined;
  }
}

/** `showRepoSettings` without blocking the thread (bw-btnm): async main-ref resolution and async `git show`. */
export async function showRepoSettingsAsync(repoRoot: string, mainRef?: string): Promise<string | undefined> {
  try {
    const ref = mainRef ?? (await resolveMainRefAsync(repoRoot));
    const { stdout } = await execFileAsync('git', ['show', `refs/beadweaver/${ref}:${REPO_SETTINGS_FILE}`], { cwd: repoRoot, encoding: 'utf8', timeout: 10_000, windowsHide: true });
    return stdout;
  } catch {
    return undefined;
  }
}

export interface RepoLayerCacheOptions {
  /** How long a read is served before a background refresh starts. */
  ttlMs?: number;
  now?: () => number;
  readSync?: (repoRoot: string) => string | undefined;
  readAsync?: (repoRoot: string) => Promise<string | undefined>;
}

/**
 * A `showRepo` for a caller that asks on every store refresh (bw-btnm: `prefs()` in the extension host). The first ask for a
 * repo reads synchronously, once; after `ttlMs` the cached text is still returned and an async read replaces it, so the
 * host thread never waits on git again. The landed ref moves only when the merge queue lands, so a few seconds' lag is
 * the whole cost.
 */
export function makeRepoLayerCache(o: RepoLayerCacheOptions = {}): (repoRoot: string) => string | undefined {
  const ttlMs = o.ttlMs ?? 5000;
  const now = o.now ?? Date.now;
  const readSync = o.readSync ?? ((root: string) => showRepoSettings(root));
  const readAsync = o.readAsync ?? ((root: string) => showRepoSettingsAsync(root));
  const entries = new Map<string, { text: string | undefined; at: number; refreshing: boolean }>();
  return (repoRoot) => {
    let e = entries.get(repoRoot);
    if (!e) {
      e = { text: readSync(repoRoot), at: now(), refreshing: false };
      entries.set(repoRoot, e);
      return e.text;
    }
    if (!e.refreshing && now() - e.at >= ttlMs) {
      const entry = e;
      entry.refreshing = true;
      void readAsync(repoRoot).then(
        (text) => { entry.text = text; entry.at = now(); entry.refreshing = false; },
        () => { entry.at = now(); entry.refreshing = false; },
      );
    }
    return e.text;
  };
}

export interface ReadSettingsInput {
  home: string;
  name: string;
  /** The repo whose landed tree supplies the repo layer; omitted, there is none. */
  repoRoot?: string;
  mainRef?: string;
  /** Reads the landed `.beadweaver/settings.json`; defaults to `git show` of the ref (a unit test, which may not start a process, injects it). */
  showRepo?: (repoRoot: string, mainRef?: string) => string | undefined;
  /** The async read `readRawLayersAsync` uses; defaults to `showRepoSettingsAsync`. */
  showRepoAsync?: (repoRoot: string, mainRef?: string) => Promise<string | undefined>;
  /** Layers already read (by `readRawLayersAsync`): `readRawLayers` returns them untouched, so a per-bead caller reads nothing. */
  layers?: RawLayers & { warnings: string[] };
}

/** Reads the three layers once, without a synchronous child process; the result goes in `layers` of a `ReadSettingsInput`. */
export async function readRawLayersAsync(i: ReadSettingsInput): Promise<RawLayers & { warnings: string[] }> {
  const warnings: string[] = [];
  const local = readJsonObject(projectSettingsPath(i.home, i.name), 'local', warnings);
  const global = readJsonObject(path.join(i.home, 'settings.json'), 'user', warnings);
  const repoText = i.repoRoot ? await (i.showRepoAsync ?? showRepoSettingsAsync)(i.repoRoot, i.mainRef) : undefined;
  const repo = repoText === undefined ? undefined : parseLayer(repoText, 'project', warnings);
  return { local, repo, global, warnings };
}

/**
 * The three layers as files hold them, unresolved (the repo one from the landed tree), for a reader whose setting does not
 * resolve per field -- the gate policy (src/gates/readPolicy.ts) resolves per gate. Never throws.
 */
export function readRawLayers(i: ReadSettingsInput): RawLayers & { warnings: string[] } {
  if (i.layers) {
    return i.layers;
  }
  const warnings: string[] = [];
  const local = readJsonObject(projectSettingsPath(i.home, i.name), 'local', warnings);
  const global = readJsonObject(path.join(i.home, 'settings.json'), 'user', warnings);
  const repoText = i.repoRoot ? (i.showRepo ?? showRepoSettings)(i.repoRoot, i.mainRef) : undefined;
  const repo = repoText === undefined ? undefined : parseLayer(repoText, 'project', warnings);
  return { local, repo, global, warnings };
}

/** Reads all three layers and resolves them. Never throws: a missing or broken layer is a warning and a fall-back. */
export function readSettings(i: ReadSettingsInput): SettingsReport {
  const { warnings, ...layers } = readRawLayers(i);
  const report = resolveSettings(layers);
  return { ...report, warnings: [...warnings, ...report.warnings] };
}

/** `bw settings show`: one line per field, its value and the layer it came from. */
export function formatSettingsShow(report: SettingsReport): string {
  const width = Math.max(...FIELDS.map((f) => f.key.length));
  const lines = FIELDS.map((f) => {
    const value = JSON.stringify((report.settings as unknown as Record<string, unknown>)[f.key]);
    return `${f.key.padEnd(width)}  ${value}  (${report.sources[f.key]})`;
  });
  return [...lines, ...report.warnings.map((w) => `warning: ${w}`), ''].join('\n');
}
