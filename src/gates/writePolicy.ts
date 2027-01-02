/**
 * Writing the gate policy (bw-uvke.6): what the Gates page's editor and the bead panel's "Gates for this bead..." call. The
 * read side is `effectiveGates` (readPolicy.ts); this is its inverse, one layer at a time:
 *
 * - **global / local**: a file the person owns (`~/.beadweaver/settings.json`, `~/.beadweaver/projects/<name>.json`). Written at
 *   once, keeping every other key, then read back; a mismatch throws.
 * - **team**: the repo layer is read from the *landed* tree only, so it is never written in place. `teamGateEdit` makes a bead
 *   and its branch `bead/<id>` whose one change is `.beadweaver/settings.json`, so the edit reaches `main` through the merge
 *   queue like any change and takes effect once it lands.
 * - **bead**: `gate_override` metadata with the human `by`/`at` the resolver needs to let it loosen (D2).
 *
 * A team lock is a floor (D1): a lower layer's edit below it is refused here with the reason, not left for the resolver to
 * ignore silently. Pure of `vscode`; git is a port, so the unit tier can use an in-memory one.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { IssueBackend, Issue } from '../backend/types';
import { projectSettingsPath, writeSettingsFile } from '../settings/projectSettings';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import { beadGateOverride, effectiveGates } from './readPolicy';
import { entryProblem, layerName, loopFieldProblem, LOOP_FIELD_WORDS, LOOP_FIELDS, modeProblem, strictness, GATE_NAMES, type GateLoop, type LoopField, type GateEntry, type GateMode, type GateName, type GateSettings, type GateValue } from './policy';

export const TEAM_SETTINGS_FILE = '.beadweaver/settings.json';
export const META_GATE_OVERRIDE = 'gate_override';

export type EditLayer = 'global' | 'local' | 'team';

export type EditRefusal = { ok: false; reason: string; offer?: 'team' };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Why `value` cannot be saved for `gate`, or undefined. Checks each entry the way the resolver would. */
export function valueProblem(gate: GateName, value: GateValue): string | undefined {
  if (!GATE_NAMES.includes(gate)) { return `${String(gate)} is not a gate`; }
  if (!Array.isArray(value.entries) || value.entries.length === 0) { return 'a gate needs at least one entry'; }
  for (const e of value.entries) {
    const p = entryProblem(e) ?? modeProblem(gate, e.mode);
    if (p) { return p; }
  }
  return undefined;
}

/** The loosest mode among `entries`. */
const loosest = (entries: readonly GateEntry[]): GateMode =>
  entries.reduce<GateMode>((m, e) => (strictness(e.mode) > strictness(m) ? e.mode : m), entries[0].mode);

/** The refusal for an edit below the team lock on `gate`, or undefined. `layer` is the layer being written. */
export function lockProblem(source: ReadSettingsInput, layer: 'global' | 'local' | 'bead', gate: GateName, value: GateValue): EditRefusal | undefined {
  const lock = effectiveGates(source).policy[gate].lock;
  if (lock === undefined || !value.entries?.length || strictness(loosest(value.entries)) <= strictness(lock)) { return undefined; }
  return {
    ok: false,
    offer: 'team',
    reason: `The ${gate} gate is locked by the project settings: nothing may go below "${lock}", and ${loosest(value.entries)} is looser. The ${layerName(layer)} layer cannot loosen it; use the project layer instead, which is reviewed and merged like any change.`,
  };
}

function readLooseFile(file: string): Record<string, unknown> {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    if (isRecord(raw)) { return raw; }
  } catch {
    // no file, or unreadable: start from nothing (an unreadable file is replaced, as the other project writers do)
  }
  return {};
}

/**
 * `gates` with `gate` set to `value`, every other key of `settings` kept. A value with no `loop` keeps the loop settings the
 * layer already holds for the gate (bw-tfwx.16): editing who checks does not discard how the loop runs.
 */
export function withGate(settings: Record<string, unknown>, gate: GateName, value: GateValue): Record<string, unknown> {
  const gates = isRecord(settings.gates) ? settings.gates : {};
  const existing = isRecord(gates[gate]) ? (gates[gate] as Record<string, unknown>) : {};
  const keep = value.loop === undefined && existing.loop !== undefined ? { loop: existing.loop } : {};
  return { ...settings, gates: { ...gates, [gate]: { ...value, ...keep } } };
}

/** Why `loop` cannot be saved, or undefined: each field is judged by the same rule the resolver applies. */
export function loopProblem(loop: GateLoop): string | undefined {
  if (!isRecord(loop) || Object.keys(loop).length === 0) { return 'there is no loop setting to change'; }
  for (const [k, v] of Object.entries(loop)) {
    if (!(LOOP_FIELDS as readonly string[]).includes(k)) { return `${k} is not a loop setting`; }
    const p = loopFieldProblem(k as LoopField, v);
    if (p) { return p; }
  }
  return undefined;
}

/** `gates.<gate>.loop` with the fields of `loop` set, every other field and key kept. */
export function withGateLoop(settings: Record<string, unknown>, gate: GateName, loop: GateLoop): Record<string, unknown> {
  const gates = isRecord(settings.gates) ? settings.gates : {};
  const existing = isRecord(gates[gate]) ? (gates[gate] as Record<string, unknown>) : {};
  const was = isRecord(existing.loop) ? existing.loop : {};
  return { ...settings, gates: { ...gates, [gate]: { ...existing, loop: { ...was, ...loop } } } };
}

/** The refusal for a loop field the project locks, written from a layer below the project, or undefined. */
export function loopLockProblem(source: ReadSettingsInput, layer: 'global' | 'local', gate: GateName, loop: GateLoop): EditRefusal | undefined {
  if (layer === 'global') { return undefined; }
  const held = LOOP_FIELDS.filter((f) => loop[f] !== undefined && effectiveGates(source).loops?.[gate].locked[f]);
  if (held.length === 0) { return undefined; }
  return {
    ok: false,
    offer: 'team',
    reason: `The ${gate} gate's ${held.map((f) => LOOP_FIELD_WORDS[f]).join(', ')} ${held.length === 1 ? 'is' : 'are'} locked by the project settings. The ${layerName(layer)} layer cannot change ${held.length === 1 ? 'it' : 'them'}; use the project layer instead, which is reviewed and merged like any change.`,
  };
}

/** Writes some of one gate's loop settings into the user or local file, keeping the rest, then reads the file back; throws if it differs. */
export function writeLoopLayer(source: ReadSettingsInput, layer: 'global' | 'local', gate: GateName, loop: GateLoop): WriteResult {
  const problem = loopProblem(loop);
  if (problem) { return { ok: false, reason: problem }; }
  const refused = loopLockProblem(source, layer, gate, loop);
  if (refused) { return refused; }
  const file = layer === 'global' ? path.join(source.home, 'settings.json') : projectSettingsPath(source.home, source.name);
  writeLayerFile(file, (cur) => withGateLoop(cur, gate, loop), (back) => {
    const got = ((back.gates as GateSettings | undefined)?.[gate]?.loop ?? {}) as Record<string, unknown>;
    return Object.entries(loop).every(([k, v]) => JSON.stringify(got[k]) === JSON.stringify(v));
  }, `${gate} loop in ${file}`);
  return { ok: true, layer, file };
}

/** `areas` replaced whole, every other key kept. */
export function withAreas(settings: Record<string, unknown>, areas: Record<string, string[]>): Record<string, unknown> {
  return { ...settings, areas };
}

/** Why `timeouts` cannot be saved as `gateTimeouts` (bw-nfrt), or undefined. */
export function timeoutsProblem(timeouts: Record<string, number>): string | undefined {
  for (const [key, minutes] of Object.entries(timeouts)) {
    if (key.trim() === '' || typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) { return `the time limit for "${key}" must be a number of minutes above 0`; }
  }
  return undefined;
}

/** `gateTimeouts` replaced whole (an empty list removes the key), every other key kept. */
export function withTimeouts(settings: Record<string, unknown>, timeouts: Record<string, number>): Record<string, unknown> {
  const { gateTimeouts: _was, ...rest } = settings;
  return Object.keys(timeouts).length > 0 ? { ...rest, gateTimeouts: timeouts } : rest;
}

export type WriteResult = { ok: true; layer: 'global' | 'local'; file: string } | EditRefusal;

/** Writes the time limits into the user or local file, then reads the file back; throws if it differs. */
export function writeTimeoutsLayer(source: ReadSettingsInput, layer: 'global' | 'local', timeouts: Record<string, number>): WriteResult {
  const problem = timeoutsProblem(timeouts);
  if (problem) { return { ok: false, reason: problem }; }
  const file = layer === 'global' ? path.join(source.home, 'settings.json') : projectSettingsPath(source.home, source.name);
  const want = JSON.stringify(withTimeouts({}, timeouts).gateTimeouts);
  writeLayerFile(file, (cur) => withTimeouts(cur, timeouts), (back) => JSON.stringify(back.gateTimeouts) === want, `time limits in ${file}`);
  return { ok: true, layer, file };
}

/** Writes one gate's value into the global or local file, then reads the file back; throws if the read-back differs. */
export function writeGateLayer(source: ReadSettingsInput, layer: 'global' | 'local', gate: GateName, value: GateValue): WriteResult {
  const problem = valueProblem(gate, value);
  if (problem) { return { ok: false, reason: problem }; }
  const refused = lockProblem(source, layer, gate, value);
  if (refused) { return refused; }
  const file = layer === 'global' ? path.join(source.home, 'settings.json') : projectSettingsPath(source.home, source.name);
  writeLayerFile(file, (cur) => withGate(cur, gate, value), (back) => {
    const { loop: _kept, ...got } = ((back.gates as GateSettings | undefined)?.[gate] ?? {}) as GateValue;
    const { loop: _own, ...want } = value;
    return JSON.stringify(got) === JSON.stringify(want) && (value.loop === undefined || JSON.stringify(_kept) === JSON.stringify(_own));
  }, `${gate} in ${file}`);
  return { ok: true, layer, file };
}

/** Writes the areas into the global or local file (areas are edited on the same page), read back. */
export function writeAreasLayer(source: ReadSettingsInput, layer: 'global' | 'local', areas: Record<string, string[]>): WriteResult {
  for (const [name, paths] of Object.entries(areas)) {
    if (name.trim() === '' || paths.length === 0 || paths.some((p) => p.trim() === '')) { return { ok: false, reason: `area "${name}" needs a name and at least one path` }; }
  }
  const file = layer === 'global' ? path.join(source.home, 'settings.json') : projectSettingsPath(source.home, source.name);
  writeLayerFile(file, (cur) => withAreas(cur, areas), (back) => JSON.stringify(back.areas) === JSON.stringify(areas), `areas in ${file}`);
  return { ok: true, layer, file };
}

function writeLayerFile(file: string, change: (cur: Record<string, unknown>) => Record<string, unknown>, same: (back: Record<string, unknown>) => boolean, what: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeSettingsFile(file, JSON.stringify(change(readLooseFile(file)), null, 2) + '\n');
  if (!same(readLooseFile(file))) { throw new Error(`${what} did not read back as written`); }
}

/** What a team edit needs from git; the extension host's is real git, the unit tier's in memory. */
export interface GitPort {
  /** The sha `ref` names, or undefined when it does not exist. */
  resolve(ref: string): Promise<string | undefined>;
  /** `file` as `ref` holds it, or undefined when absent. */
  show(ref: string, file: string): Promise<string | undefined>;
  /** Makes `branch` from `base` with `file` set to `content`, in one commit, touching no working tree. */
  commitFile(base: string, branch: string, file: string, content: string, message: string): Promise<void>;
  /** The paths `branch` changes against its base commit. */
  changedPaths(branch: string): Promise<string[]>;
}

export type TeamEditResult = { ok: true; beadId: string; branch: string } | EditRefusal;

export interface TeamEditInput {
  git: GitPort;
  backend: Pick<IssueBackend, 'create' | 'show'>;
  gate?: GateName;
  value?: GateValue;
  /** Or some of the gate's loop settings (bw-tfwx.16), merged into the landed gate. With `gate`, instead of `value`. */
  loop?: GateLoop;
  /** Or areas, edited on the same page. Exactly one of `gate` (with `value`, or `loop`), `areas` and `timeouts`. */
  areas?: Record<string, string[]>;
  /** Or the commands' time limits (bw-nfrt), replacing the landed `gateTimeouts` whole. */
  timeouts?: Record<string, number>;
  by: string;
  /** The landed ref the team layer is read from: `refs/beadweaver/<the repo's main branch>`. */
  baseRef: string;
}

/**
 * The team layer: creates a bead and its branch `bead/<id>` whose only change is `.beadweaver/settings.json` (the landed file
 * with this gate, or the areas, replaced). Nothing is written to a working tree and nothing reads the branch as policy, so the
 * live policy is unchanged until the merge queue lands it. Refuses, creating nothing, when the value is malformed or the
 * landed ref does not exist.
 */
export async function teamGateEdit(i: TeamEditInput): Promise<TeamEditResult> {
  const { git, backend } = i;
  const what = i.gate ? (i.loop && !i.value ? `${i.gate} gate's loop settings` : `${i.gate} gate`) : i.timeouts ? 'time limits' : 'areas';
  const badTimeouts = i.timeouts ? timeoutsProblem(i.timeouts) : undefined;
  if (badTimeouts) { return { ok: false, reason: badTimeouts }; }
  if (i.gate) {
    const problem = i.value ? valueProblem(i.gate, i.value) : i.loop ? loopProblem(i.loop) : 'no value to write';
    if (problem) { return { ok: false, reason: problem }; }
  }
  const ref = i.baseRef;
  const base = await git.resolve(ref);
  if (base === undefined) { return { ok: false, reason: `${ref} does not exist yet, so there is no landed project layer to change; land something first` }; }
  const landedText = await git.show(ref, TEAM_SETTINGS_FILE);
  let current: Record<string, unknown> = {};
  if (landedText !== undefined) {
    try { const raw = JSON.parse(landedText) as unknown; if (isRecord(raw)) { current = raw; } } catch { return { ok: false, reason: `${TEAM_SETTINGS_FILE} on ${ref} is not valid JSON; fix it first` }; }
  }
  const gated = i.gate && i.value ? withGate(current, i.gate, i.value) : current;
  const next = i.gate && i.loop ? withGateLoop(gated, i.gate, i.loop) : i.gate ? gated : i.timeouts ? withTimeouts(current, i.timeouts) : withAreas(current, i.areas ?? {});
  const created = await backend.create({
    title: `Project gate settings: change the ${what}`,
    issueType: 'task',
    priority: 2,
    description: `Requested by ${i.by} from the Gates page (project layer). Changes only ${TEAM_SETTINGS_FILE}; it takes effect once it lands through the merge queue.`,
    acceptanceCriteria: `1. The branch changes only ${TEAM_SETTINGS_FILE}.\n2. ${TEAM_SETTINGS_FILE} is valid JSON and keeps every other key it had.`,
    labels: ['gates-team-edit'],
  });
  const branch = `bead/${created.id}`;
  await git.commitFile(base, branch, TEAM_SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n', `Project gate settings: change the ${what} (${created.id})`);
  return { ok: true, beadId: created.id, branch };
}

/** The bead's `gate_override` as gate settings, or undefined when it has none. */
export function gateOverrideOf(bead: Issue): GateSettings | undefined {
  return beadGateOverride(bead, []);
}

export interface BeadOverrideInput {
  backend: Pick<IssueBackend, 'show' | 'setMetadata'>;
  id: string;
  gate: GateName;
  value: GateValue;
  by: string;
  now(): Date;
  /** Where the team lock is read from; omitted, no lock is checked. */
  source?: ReadSettingsInput;
}

/** "Gates for this bead...": writes `gate_override` with the person and the time, keeping the bead's other gates, and reads it back. */
export async function setBeadOverride(i: BeadOverrideInput): Promise<{ ok: true } | EditRefusal> {
  const problem = valueProblem(i.gate, i.value);
  if (problem) { return { ok: false, reason: problem }; }
  if (i.by.trim() === '') { return { ok: false, reason: 'a bead override needs the person who made it' }; }
  const refused = i.source ? lockProblem(i.source, 'bead', i.gate, i.value) : undefined;
  if (refused) { return refused; }
  const bead = await i.backend.show(i.id);
  const at = i.now().toISOString();
  const entry: GateValue = { ...i.value, by: i.by, at };
  const next = { ...(gateOverrideOf(bead) ?? {}), [i.gate]: entry };
  await i.backend.setMetadata(i.id, META_GATE_OVERRIDE, JSON.stringify(next));
  const back = gateOverrideOf(await i.backend.show(i.id))?.[i.gate];
  if (JSON.stringify(back) !== JSON.stringify(entry)) { throw new Error(`${i.id} has no matching ${META_GATE_OVERRIDE} for ${i.gate} when read back`); }
  return { ok: true };
}
