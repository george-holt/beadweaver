/**
 * Reading the gate policy (bw-uvke.4): the one function every consumer calls. It reads the `gates` and `areas` keys from the
 * three settings layers -- user, project (from the landed tree, never a working tree, bw-mjzh.9) and local -- plus the bead's
 * `gate_override` metadata, and hands them to the pure resolver (policy.ts). No other module reads these keys.
 *
 * Pure of `vscode`: the extension and the `bw` CLI read identical values.
 *
 * Areas (G3's name for a part of the product): `areas` maps a name to path prefixes (`"src/dispatch/"`) or exact paths. The
 * same name in several layers is taken from the most specific layer (local, project, user); a bead is in an area when any of
 * `files` (its changed paths) falls under one of the area's paths.
 */

import type { Issue } from '../backend/types';
import { readRawLayers, type ReadSettingsInput } from '../settings/settingsLayers';
import { entryProblem, GATE_NAMES, layerName, modeProblem, resolveGateLoop, resolveGatePolicy, type ResolvedLoop, type BeadFacts, type GateEntry, type GateLayers, type GateName, type GateSettings, type ResolvedGatePolicy } from './policy';

/** The three settings files' layers (the `bead` layer is metadata, not a file), by their internal identifiers: `layerName` is what is shown. */
type FileLayer = 'global' | 'repo' | 'local';

/** One configured entry limited to some areas (`when.areas`), with the layer that wrote it (bw-yswa). */
export interface AreaRule {
  entry: GateEntry;
  layer: FileLayer;
  areas: string[];
}

/** The resolved policy plus what the readers noticed on the way. */
export interface EffectiveGates {
  policy: ResolvedGatePolicy;
  /** Each gate's loop settings with the layer each came from (bw-tfwx.8). */
  loops?: Record<GateName, ResolvedLoop>;
  /**
   * Every well-formed area-scoped entry each gate's layers configure, in layer order (global, repo, local) then written
   * order, unresolved: the whole-project view lists these because `policy` holds only what applies with no bead facts.
   */
  areaRules?: Record<GateName, AreaRule[]>;
  /** The whole-project scope (no bead, no area): the page then lists `areaRules` beneath each gate's effective policy. */
  wholeProject?: boolean;
  /** Each configured area with the layer that defined it. */
  areas: Record<string, { paths: string[]; layer: FileLayer }>;
  /** The areas this bead is in (from `files`). */
  beadAreas: string[];
  /** Layers or overrides that could not be read, one line each. */
  warnings: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One layer's `gates` value: only the known gate names, each kept as written for the resolver to judge. */
function gatesOf(raw: unknown, label: string, warnings: string[]): GateSettings | undefined {
  if (!isRecord(raw) || raw.gates === undefined) { return undefined; }
  if (!isRecord(raw.gates)) {
    warnings.push(`${label} settings: gates must be an object, ignored`);
    return undefined;
  }
  const out: GateSettings = {};
  for (const gate of GATE_NAMES) {
    const v = raw.gates[gate];
    if (v === undefined) { continue; }
    if (isRecord(v)) { out[gate] = v as GateSettings[typeof gate]; } else { warnings.push(`${label} settings: gates.${gate} must be an object, ignored`); }
  }
  return out;
}

function areasOf(raw: unknown, label: string, warnings: string[]): Record<string, string[]> {
  if (!isRecord(raw) || raw.areas === undefined) { return {}; }
  if (!isRecord(raw.areas)) {
    warnings.push(`${label} settings: areas must be an object, ignored`);
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const [name, paths] of Object.entries(raw.areas)) {
    if (Array.isArray(paths) && paths.every((p) => typeof p === 'string' && p.trim() !== '') && paths.length > 0) {
      out[name] = paths as string[];
    } else {
      warnings.push(`${label} settings: area ${name} must be a non-empty list of paths, ignored`);
    }
  }
  return out;
}

/** The bead's `gate_override` metadata (an object, or JSON text of one), as a layer of gate settings. */
export function beadGateOverride(bead: Issue | undefined, warnings: string[]): GateSettings | undefined {
  let raw = bead?.metadata?.gate_override;
  if (raw === undefined || raw === null || raw === '') { return undefined; }
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) as unknown; } catch {
      warnings.push(`${bead?.id ?? 'bead'}: gate_override is not valid JSON, ignored`);
      return undefined;
    }
  }
  if (!isRecord(raw)) {
    warnings.push(`${bead?.id ?? 'bead'}: gate_override must be an object, ignored`);
    return undefined;
  }
  return gatesOf({ gates: raw }, `${bead?.id ?? 'bead'} gate_override`, warnings);
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

export function inArea(file: string, paths: readonly string[]): boolean {
  const f = norm(file);
  return paths.some((p) => { const a = norm(p); return a.endsWith('/') ? f.startsWith(a) : f === a || f.startsWith(`${a}/`); });
}

const hasReviewCriteria = (bead?: Issue): boolean =>
  (bead?.acceptanceCriteria ?? '').split('\n').some((l) => /^\s*(?:\d+[.)]\s*)?\[review\]/i.test(l));

/**
 * The effective gate policy for `bead` (omitted: the policy with no bead facts) whose changes touch `files` (omitted: no areas).
 * `asAreas` (omitted: derived from `files`) states the areas outright, for the Gates page's "this area" view.
 * Never throws: a layer that cannot be read is a warning and no layer.
 */
export function effectiveGates(source: ReadSettingsInput, bead?: Issue, files: readonly string[] = [], asAreas?: readonly string[]): EffectiveGates {
  const raw = readRawLayers(source);
  const warnings = [...raw.warnings];
  const layers: GateLayers = {};
  const areas: EffectiveGates['areas'] = {};
  // Least specific first, so a more specific layer's area of the same name replaces it.
  for (const layer of ['global', 'repo', 'local'] as const) {
    const gates = gatesOf(raw[layer], layerName(layer), warnings);
    if (gates) { layers[layer] = gates; }
    for (const [name, paths] of Object.entries(areasOf(raw[layer], layerName(layer), warnings))) { areas[name] = { paths, layer }; }
  }
  const override = beadGateOverride(bead, warnings);
  if (override) { layers.bead = override; }

  const beadAreas = asAreas ? [...asAreas] : Object.entries(areas).filter(([, a]) => files.some((f) => inArea(f, a.paths))).map(([n]) => n);
  const facts: BeadFacts = {
    ...(bead ? { type: bead.issueType, labels: bead.labels ?? [], hasReview: hasReviewCriteria(bead) } : {}),
    areas: beadAreas,
  };
  const loops = {} as Record<GateName, ResolvedLoop>;
  for (const gate of GATE_NAMES) { loops[gate] = resolveGateLoop(layers, gate); }
  return { policy: resolveGatePolicy(layers, facts), loops, areaRules: areaRulesOf(layers), areas, beadAreas, warnings };
}

/** The area-scoped entries of each gate across the three settings layers (a malformed entry is the resolver's to report, not listed here). */
function areaRulesOf(layers: GateLayers): Record<GateName, AreaRule[]> {
  const out = {} as Record<GateName, AreaRule[]>;
  for (const gate of GATE_NAMES) {
    out[gate] = [];
    for (const layer of ['global', 'repo', 'local'] as const) {
      const entries = layers[layer]?.[gate]?.entries;
      if (!Array.isArray(entries)) { continue; }
      for (const raw of entries as unknown[]) {
        if (entryProblem(raw) !== undefined || modeProblem(gate, (raw as GateEntry).mode) !== undefined) { continue; }
        const areas = (raw as GateEntry).when?.areas;
        if (Array.isArray(areas) && areas.length > 0) { out[gate].push({ entry: raw as GateEntry, layer, areas: areas.filter((a) => typeof a === 'string') }); }
      }
    }
  }
  return out;
}

/** `bw settings show`'s gates and areas: one line per gate entry and per area, each with the layer it came from. */
export function formatGatesShow(eff: EffectiveGates): string {
  const lines: string[] = [];
  for (const gate of GATE_NAMES) {
    const g = eff.policy[gate];
    for (const e of g.entries) {
      const what = e.check ? `${e.type}:${e.check}` : e.type;
      const mode = e.mode === 'sampled' ? `sampled 1 in ${e.sample}` : e.mode;
      lines.push(`gates.${gate}  ${what} ${mode}  (${e.layer === 'default' ? 'default' : layerName(e.layer)})`);
    }
    if (g.lock) { lines.push(`gates.${gate}.lock  ${g.lock}  (${layerName('repo')})`); }
    for (const i of g.ignored) { lines.push(`warning: gates.${gate}: ${layerName(i.layer)} ignored -- ${i.reason}`); }
  }
  const names = Object.keys(eff.areas);
  if (names.length === 0) { lines.push('areas  {}  (default)'); }
  for (const n of names) { lines.push(`areas.${n}  ${JSON.stringify(eff.areas[n].paths)}  (${layerName(eff.areas[n].layer)})`); }
  for (const w of eff.warnings) { lines.push(`warning: ${w}`); }
  return lines.join('\n') + '\n';
}
