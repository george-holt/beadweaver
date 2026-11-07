/**
 * Settings in three layers (docs/design/main-authority.md 4.11, bw-mjzh.9), over projectSettings.ts: local
 * (`~/.beadweaver/projects/<name>.json`), repo (`.beadweaver/settings.json`) and global (`~/.beadweaver/settings.json`),
 * resolved per field -- local, then repo, then global, then the built-in default. A field that is present but invalid in
 * one layer falls back to the next.
 *
 * The repo layer is read from the landed tree, `git show refs/beadweaver/<main>:.beadweaver/settings.json`, never from a
 * working tree: a session that edits the file changes nothing until the edit lands through the queue, and the verify and
 * land of that very bead run under the settings of its base. A setting that constrains what a session may do is not
 * repo-settable (`REPO_FORBIDDEN`): a landed change to it would widen the next session with only the merge as review.
 *
 * Pure of `vscode`, so the extension and the `bw` CLI read identical values.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { resolveMainRef } from '../dispatch/mainBranch';
import { parseProjectSettings, projectSettingsPath, type ProjectSettings } from './projectSettings';

export type Layer = 'local' | 'repo' | 'global' | 'default';
export type LandStrategy = 'squash' | 'merge';

export const DEFAULT_CATCH_UP_MINUTES = 5;
const REPO_SETTINGS_FILE = '.beadweaver/settings.json';

/** The project settings plus the two fields the integration-ref design declares through the layers. */
export type LayeredSettings = ProjectSettings & { landStrategy: LandStrategy; catchUpMinutes: number };

interface Field {
  key: keyof LayeredSettings;
  /** False: a session-constraining or host-unattended setting, local and global only. */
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
  { key: 'intervalMinutes', repo: true, valid: isPosInt },
  { key: 'quietWindows', repo: true, valid: isStrings },
  // Constrain a session, or run on the host unattended: local and global only.
  { key: 'allowedCommands', repo: false, valid: isStrings },
  { key: 'intervalCommands', repo: false, valid: isStrings },
  { key: 'shadowTiers', repo: false, valid: Array.isArray },
  { key: 'queueRerun', repo: false, valid: oneOf('always', 'whenChanged', 'never') },
  { key: 'testSlotLimit', repo: false, valid: isPosInt },
  { key: 'testPriority', repo: false, valid: oneOf('sessions', 'balanced', 'merging') },
  { key: 'validations', repo: false, valid: Array.isArray },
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
      warnings.push(`repo settings: ${key} ignored -- it constrains what a session may do (R12), so it is local and global only`);
    }
  }

  const base = parseProjectSettings(local) as LayeredSettings;
  const out = { ...base, landStrategy: 'squash', catchUpMinutes: DEFAULT_CATCH_UP_MINUTES } as LayeredSettings;
  const sources: Record<string, Layer> = {};
  const defaults = { ...parseProjectSettings({}), landStrategy: 'squash', catchUpMinutes: DEFAULT_CATCH_UP_MINUTES } as Record<string, unknown>;

  for (const field of FIELDS) {
    const key = field.key as string;
    const order: [Layer, Record<string, unknown>][] = [['local', local], ...(field.repo ? [['repo', repo] as [Layer, Record<string, unknown>]] : []), ['global', global]];
    let found: Layer = 'default';
    let value: unknown = defaults[key];
    for (const [layer, obj] of order) {
      if (!(key in obj)) {
        continue;
      }
      if (field.valid(obj[key])) {
        found = layer;
        value = valueOf(field.key, obj[key]);
        break;
      }
      warnings.push(`${layer} settings: ${key} is invalid (${JSON.stringify(obj[key])}), falling back to the next layer`);
    }
    (out as unknown as Record<string, unknown>)[key] = value;
    sources[key] = found;
  }
  // `queueRerun: never` needs a chosen response to a red main (bw-unfy.2): recorded when any layer names it validly.
  const named = [local, repo, global].some((l) => l.onPostMergeFailure === 'revert' || l.onPostMergeFailure === 'fixForward');
  if (named) {
    out.onPostMergeFailureSet = true;
  } else {
    delete out.onPostMergeFailureSet;
  }
  return { settings: out, sources, warnings };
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
export function showRepoSettings(repoRoot: string, mainRef: string = resolveMainRef(repoRoot)): string | undefined {
  try {
    return execFileSync('git', ['show', `refs/beadweaver/${mainRef}:${REPO_SETTINGS_FILE}`], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
  } catch {
    return undefined;
  }
}

export interface ReadSettingsInput {
  home: string;
  name: string;
  /** The repo whose landed tree supplies the repo layer; omitted, there is none. */
  repoRoot?: string;
  mainRef?: string;
  /** Reads the landed `.beadweaver/settings.json`; defaults to `git show` of the ref (a unit test, which may not start a process, injects it). */
  showRepo?: (repoRoot: string, mainRef?: string) => string | undefined;
}

/**
 * The three layers as files hold them, unresolved (the repo one from the landed tree), for a reader whose setting does not
 * resolve per field -- the gate policy (src/gates/readPolicy.ts) resolves per gate. Never throws.
 */
export function readRawLayers(i: ReadSettingsInput): RawLayers & { warnings: string[] } {
  const warnings: string[] = [];
  const local = readJsonObject(projectSettingsPath(i.home, i.name), 'local', warnings);
  const global = readJsonObject(path.join(i.home, 'settings.json'), 'global', warnings);
  const repoText = i.repoRoot ? (i.showRepo ?? showRepoSettings)(i.repoRoot, i.mainRef) : undefined;
  const repo = repoText === undefined ? undefined : parseLayer(repoText, 'repo', warnings);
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
