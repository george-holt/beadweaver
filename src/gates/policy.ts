/**
 * Gate policy (bw-uvke.2): the schema of the `gates` setting and a pure resolver that says, per
 * gate, which entries apply to a bead and which layer each came from.
 *
 * Pure: no VS Code, no fs, no clock. Reading the layers (global, repo from the landed tree,
 * local, bead metadata) is bw-uvke.4's job; this module is handed them.
 *
 * Rules (decisions D1 and D2, docs/decisions.md; schema in docs/design/gates.md):
 * - Per gate the most specific layer with a matching entry wins: bead > local > repo > global >
 *   built-in default. A layer's entries replace the value beneath it as a whole.
 * - A repo layer `lock: {minimum}` is a floor: any other layer whose matching entries include a
 *   mode looser than the floor is ignored, with a reason.
 * - A bead layer value that loosens (a stricter entry beneath is missing or made looser) counts
 *   only when it carries a human `by` and `at`; otherwise it is ignored, with a reason. A
 *   tightening needs none.
 * - Among matching entries with the same validation (type and check), the strictest mode wins.
 */

export const GATE_NAMES = ['plan', 'launch', 'merge', 'afterMerge', 'close'] as const;
export type GateName = (typeof GATE_NAMES)[number];

/** Strictest first: the index is the rank. */
export const MODES = ['human-before', 'human-after', 'sampled', 'automatic'] as const;
export type GateMode = (typeof MODES)[number];

export const VALIDATION_TYPES = ['check', 'human', 'ai-review', 'decision-review'] as const;
export type ValidationType = (typeof VALIDATION_TYPES)[number];

/** Layers that can declare gates, least specific first. */
export const LAYERS = ['global', 'repo', 'local', 'bead'] as const;
export type GateLayerName = (typeof LAYERS)[number];
/** Where a resolved value came from: a layer, or the built-in default. */
export type GateSource = GateLayerName | 'default';

/**
 * The name a reader sees for a layer (bw-egej.4): Claude Code's own words, user, project and local. The identifiers `global` and
 * `repo` stay inside the code; nothing shown uses them, so route every shown layer through here.
 */
export function layerName(layer: GateSource): string {
  return layer === 'global' ? 'user' : layer === 'repo' ? 'project' : layer === 'default' ? 'built-in default' : layer;
}

export interface GateWhen {
  /** Bead type, one or several. */
  type?: string | string[];
  /** Matches when the bead has any of these labels. */
  labels?: string[];
  /** Matches when the bead does (true) or does not (false) have `[review]` criteria. */
  hasReview?: boolean;
  /** Matches when the bead is in any of these areas (areas themselves are resolved by G3). */
  areas?: string[];
}

export interface GateEntry {
  type: ValidationType;
  mode: GateMode;
  /** Review 1 in N; required (integer >= 1) when mode is `sampled`. */
  sample?: number;
  /** Name of a `validations` table entry; only meaningful for type `check`. */
  check?: string;
  when?: GateWhen;
  /** `ai-review` only (bw-uvke.10): how hard the independent review looks (the code-review effort level). */
  effort?: string;
  /** `ai-review` only: a finding at or above this severity holds an automatic bead at Waiting on you. Default `high`. */
  holdAt?: 'low' | 'medium' | 'high';
}

/** One layer's value for one gate. `by`/`at` are the human record the bead layer needs to loosen. */
export interface GateValue {
  entries?: GateEntry[];
  /** Honoured in the repo layer only. */
  lock?: { minimum: GateMode };
  /** How the loop runs at this gate (bw-tfwx.8); resolved by `resolveGateLoop`, field by field. */
  loop?: GateLoop;
  by?: string;
  at?: string;
}

export type GateSettings = Partial<Record<GateName, GateValue>>;
export type GateLayers = Partial<Record<GateLayerName, GateSettings>>;

export interface BeadFacts {
  type?: string;
  labels?: readonly string[];
  hasReview?: boolean;
  areas?: readonly string[];
}

export interface ResolvedEntry extends GateEntry {
  /** The layer this entry came from. */
  layer: GateSource;
  /** The gate has a repo lock, so no layer can loosen it below the floor. */
  locked: boolean;
  /** A layer more specific than repo made this entry looser than the value beneath it. */
  loosened: boolean;
  /** When `loosened`: the stricter value beneath this one (its mode and the layer it came from). */
  loosenedFrom?: { mode: GateMode; layer: GateSource };
}

export interface IgnoredValue {
  layer: GateLayerName;
  /** The reason with raw mode ids; `bw settings show` prints it. */
  reason: string;
  /** The same reason in the spec's display words (bw-vvxf); the Gates page shows this, never `reason`. */
  shown: string;
}

/** The spec's display word for each mode, never the raw setting id. */
export const MODE_WORDS: Readonly<Record<GateMode, string>> = {
  'human-before': 'approval before',
  'human-after': 'review after',
  sampled: 'sampled review',
  automatic: 'automatic',
};

/** `text` with every raw mode id replaced by its display word. */
export function inDisplayWords(text: string): string {
  return text.replace(/\b(human-before|human-after|sampled|automatic)\b/g, (id) => MODE_WORDS[id as GateMode]);
}

function ignoredValue(layer: GateLayerName, reason: string, shown: string = inDisplayWords(reason)): IgnoredValue {
  return { layer, reason, shown };
}

export interface ResolvedGate {
  gate: GateName;
  /** The strictest mode among the effective entries. */
  mode: GateMode;
  entries: ResolvedEntry[];
  lock?: GateMode;
  ignored: IgnoredValue[];
}

export type ResolvedGatePolicy = Record<GateName, ResolvedGate>;

/** Lower is stricter. */
export function strictness(mode: GateMode): number {
  return MODES.indexOf(mode);
}

export function stricterMode(a: GateMode, b: GateMode): GateMode {
  return strictness(a) <= strictness(b) ? a : b;
}

/** Today's behaviour (docs/design/gates.md "Today"): a human at Plan and Merge, checks elsewhere. */
export const DEFAULT_GATES: Readonly<Record<GateName, readonly GateEntry[]>> = {
  plan: [{ type: 'human', mode: 'human-before' }],
  launch: [{ type: 'check', mode: 'automatic' }],
  merge: [{ type: 'human', mode: 'human-before' }],
  afterMerge: [{ type: 'check', mode: 'automatic' }],
  // An agent session's own `bd close` (bw-kcwr): `human-before` asks the user in the session's terminal, `automatic` lets
  // the session close a bead that needs no change. Either way the merge gate and close guard still refuse a close of a
  // bead with unmerged work, so this gate only decides who approves the closes they allow.
  close: [{ type: 'human', mode: 'human-before' }],
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMode = (v: unknown): v is GateMode => typeof v === 'string' && (MODES as readonly string[]).includes(v);
const isType = (v: unknown): v is ValidationType => typeof v === 'string' && (VALIDATION_TYPES as readonly string[]).includes(v);

/** Why `mode` cannot be used at `gate` (a launch cannot be reviewed after it ran), or undefined. */
export function modeProblem(gate: GateName, mode: GateMode): string | undefined {
  if (gate === 'close' && (mode === 'human-after' || mode === 'sampled')) {
    return `${mode} is not allowed at close: an agent's close is either asked first (human-before) or allowed (automatic)`;
  }
  return gate === 'launch' && mode === 'human-after'
    ? 'human-after is not allowed at launch: a launch cannot be reviewed after it ran without the after-merge gate'
    : undefined;
}

/** Why a raw entry is unusable, or undefined when it is a well-formed GateEntry. */
export function entryProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) { return 'an entry must be an object'; }
  if (!isType(raw.type)) { return `type must be one of ${VALIDATION_TYPES.join(', ')}`; }
  if (!isMode(raw.mode)) { return `mode must be one of ${MODES.join(', ')}`; }
  if (raw.mode === 'sampled' && !(typeof raw.sample === 'number' && Number.isInteger(raw.sample) && raw.sample >= 1)) {
    return 'sampled needs sample, an integer >= 1';
  }
  if (raw.check !== undefined && typeof raw.check !== 'string') { return 'check must be a string'; }
  if (raw.when !== undefined && !isRecord(raw.when)) { return 'when must be an object'; }
  if (raw.effort !== undefined && typeof raw.effort !== 'string') { return 'effort must be a string'; }
  if (raw.holdAt !== undefined && !(typeof raw.holdAt === 'string' && ['low', 'medium', 'high'].includes(raw.holdAt))) { return 'holdAt must be one of low, medium, high'; }
  return undefined;
}

function matches(when: GateWhen | undefined, facts: BeadFacts): boolean {
  if (!when) { return true; }
  if (when.type !== undefined) {
    const types = Array.isArray(when.type) ? when.type : [when.type];
    if (facts.type === undefined || !types.includes(facts.type)) { return false; }
  }
  if (when.labels !== undefined && !when.labels.some((l) => facts.labels?.includes(l))) { return false; }
  if (when.hasReview !== undefined && when.hasReview !== Boolean(facts.hasReview)) { return false; }
  if (when.areas !== undefined && !when.areas.some((a) => facts.areas?.includes(a))) { return false; }
  return true;
}

const keyOf = (e: GateEntry): string => `${e.type}:${e.check ?? ''}`;

/** Keep one entry per validation, the strictest. */
function dedupe(entries: readonly GateEntry[]): GateEntry[] {
  const best = new Map<string, GateEntry>();
  for (const e of entries) {
    const have = best.get(keyOf(e));
    if (!have || strictness(e.mode) < strictness(have.mode)) { best.set(keyOf(e), e); }
  }
  return [...best.values()];
}

/** `entries` is looser than `below` when some validation beneath is missing or made less strict. */
function loosens(entries: readonly GateEntry[], below: readonly GateEntry[]): boolean {
  return below.some((b) => !entries.some((e) => keyOf(e) === keyOf(b) && strictness(e.mode) <= strictness(b.mode)));
}

function hasHumanRecord(v: GateValue): boolean {
  return typeof v.by === 'string' && v.by.trim() !== '' && typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at));
}

function resolveGate(gate: GateName, layers: GateLayers, facts: BeadFacts): ResolvedGate {
  const ignored: IgnoredValue[] = [];
  const rawLock = layers.repo?.[gate]?.lock?.minimum;
  const lock = isMode(rawLock) ? rawLock : undefined;
  for (const layer of LAYERS) {
    if (layer !== 'repo' && layers[layer]?.[gate]?.lock !== undefined) {
      ignored.push(ignoredValue(layer, `a lock is honoured only in the project layer, not ${layerName(layer)}`, 'a lock counts only in the project settings'));
    }
  }
  if (layers.repo?.[gate]?.lock !== undefined && lock === undefined) {
    ignored.push(ignoredValue('repo', `lock.minimum must be one of ${MODES.join(', ')}`, `the lock’s minimum must be one of ${MODES.map((m) => MODE_WORDS[m]).join(', ')}`));
  }

  // The default, raised to the floor if a lock is stricter than today's behaviour.
  let current: { layer: GateSource; entries: GateEntry[] } = {
    layer: 'default',
    entries: DEFAULT_GATES[gate].map((e) => ({ ...e, mode: lock ? stricterMode(e.mode, lock) : e.mode })),
  };
  let winners: ResolvedEntry[] = current.entries.map((e) => ({ ...e, layer: 'default', locked: lock !== undefined, loosened: false }));

  for (const layer of LAYERS) {
    const value = layers[layer]?.[gate];
    if (!value || value.entries === undefined) { continue; }
    if (!Array.isArray(value.entries)) {
      ignored.push(ignoredValue(layer, 'entries must be a list'));
      continue;
    }
    const usable: GateEntry[] = [];
    for (const raw of value.entries as unknown[]) {
      const problem = entryProblem(raw);
      // The page already says the value "is ignored", so its wording drops the "entry ignored:" prefix the CLI line keeps.
      if (problem) { ignored.push(ignoredValue(layer, `entry ignored: ${problem}`, `an entry is unusable (${inDisplayWords(problem)})`)); continue; }
      const modeIssue = modeProblem(gate, (raw as GateEntry).mode);
      if (modeIssue) { ignored.push(ignoredValue(layer, `entry ignored: ${modeIssue}`, `an entry is unusable (${inDisplayWords(modeIssue)})`)); continue; }
      if (matches((raw as GateEntry).when, facts)) { usable.push(raw as GateEntry); }
    }
    if (usable.length === 0) { continue; }

    if (lock !== undefined && usable.some((e) => strictness(e.mode) > strictness(lock))) {
      ignored.push(ignoredValue(layer, `looser than the project lock (minimum ${lock})`, `it is looser than the project’s lock, which is ${MODE_WORDS[lock]}`));
      continue;
    }
    if (layer === 'bead' && loosens(usable, current.entries) && !hasHumanRecord(value)) {
      ignored.push(ignoredValue(layer, 'loosens the gate without a user by/at record', 'it loosens the gate without saying who allowed it and when'));
      continue;
    }
    const beneath = winners;
    const beyondRepo = layer === 'local' || layer === 'bead';
    winners = dedupe(usable).map((e) => {
      const below = beyondRepo ? beneath.find((b) => keyOf(b) === keyOf(e) && strictness(b.mode) < strictness(e.mode)) : undefined;
      return {
        ...e,
        layer,
        locked: lock !== undefined,
        loosened: below !== undefined,
        ...(below ? { loosenedFrom: { mode: below.mode, layer: below.layer } } : {}),
      };
    });
    current = { layer, entries: winners };
  }

  const mode = winners.reduce<GateMode>((m, e) => stricterMode(m, e.mode), 'automatic');
  return { gate, mode, entries: winners, ...(lock !== undefined ? { lock } : {}), ignored };
}

// ---- Loop settings (bw-tfwx.8): how long an agent may keep trying at a gate ----

/** What ends the loop and asks the user. */
export const LOOP_STOP_CONDITIONS = ['repeated-cause', 'rounds-spent', 'budget-used'] as const;
export type LoopStopCondition = (typeof LOOP_STOP_CONDITIONS)[number];
/** What cancels runs still going. */
export const LOOP_CANCEL_RULES = ['new-push', 'bead-closed', 'superseded'] as const;
export type LoopCancelRule = (typeof LOOP_CANCEL_RULES)[number];

/** One layer's loop settings for one gate, as written: every field optional, each judged on its own. */
export interface GateLoop {
  /** Failed rounds the agent may spend before it must stop (integer >= 0). */
  failedRounds?: number;
  stopOn?: LoopStopCondition[];
  cancelOn?: LoopCancelRule[];
  /** Runs allowed at once (integer >= 1). */
  runsAtOnce?: number;
  /** Optional runs the agent may spend (integer >= 0). */
  optionalRuns?: number;
  /** Honoured in the repo layer only: the project's values for the fields it sets cannot be changed by a more specific layer. */
  lock?: boolean;
}

export const LOOP_FIELDS = ['failedRounds', 'stopOn', 'cancelOn', 'runsAtOnce', 'optionalRuns'] as const;
export type LoopField = (typeof LOOP_FIELDS)[number];

/** With no loop settings anywhere: 3 failed rounds, 6 optional runs, stop on a repeated cause. */
export const DEFAULT_LOOP = {
  failedRounds: 3,
  stopOn: ['repeated-cause'] as LoopStopCondition[],
  cancelOn: ['new-push'] as LoopCancelRule[],
  runsAtOnce: 2,
  optionalRuns: 6,
} as const;

/** Each loop setting as a noun phrase for a sentence, never the setting's own name. */
export const LOOP_FIELD_WORDS: Readonly<Record<LoopField, string>> = {
  failedRounds: 'failed rounds',
  stopOn: 'stop conditions',
  cancelOn: 'cancel rules',
  runsAtOnce: 'runs at once',
  optionalRuns: 'optional runs',
};

export interface ResolvedLoop {
  gate: GateName;
  values: { failedRounds: number; stopOn: LoopStopCondition[]; cancelOn: LoopCancelRule[]; runsAtOnce: number; optionalRuns: number };
  /** The layer each field's value came from. */
  sources: Record<LoopField, GateSource>;
  /** True when the project layer's lock holds the field. */
  locked: Record<LoopField, boolean>;
  ignored: { layer: GateLayerName; field: LoopField | 'loop' | 'lock'; reason: string }[];
}

const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;
const listOf = (v: unknown, allowed: readonly string[]): boolean =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && allowed.includes(x));

/** Why a raw loop field value is unusable, or undefined. */
export function loopFieldProblem(field: LoopField, v: unknown): string | undefined {
  switch (field) {
    case 'failedRounds': return isInt(v, 0) ? undefined : 'failedRounds must be an integer >= 0';
    case 'runsAtOnce': return isInt(v, 1) ? undefined : 'runsAtOnce must be an integer >= 1';
    case 'optionalRuns': return isInt(v, 0) ? undefined : 'optionalRuns must be an integer >= 0';
    case 'stopOn': return listOf(v, LOOP_STOP_CONDITIONS) ? undefined : `stopOn must be a non-empty list of ${LOOP_STOP_CONDITIONS.join(', ')}`;
    case 'cancelOn': return listOf(v, LOOP_CANCEL_RULES) ? undefined : `cancelOn must be a non-empty list of ${LOOP_CANCEL_RULES.join(', ')}`;
  }
}

/**
 * The effective loop settings of one gate. Per field the most specific layer with a usable value wins (bead > local > repo >
 * global > default). A malformed field is ignored with a reason and the layer beneath answers; the gate still resolves. A
 * repo `loop.lock: true` holds the fields the repo sets: the same field from another layer is ignored with a reason.
 */
export function resolveGateLoop(layers: GateLayers, gate: GateName): ResolvedLoop {
  const ignored: ResolvedLoop['ignored'] = [];
  const values: Record<string, unknown> = { ...DEFAULT_LOOP };
  const sources = {} as Record<LoopField, GateSource>;
  const locked = {} as Record<LoopField, boolean>;
  for (const f of LOOP_FIELDS) { sources[f] = 'default'; locked[f] = false; }

  const rawLoops = LAYERS.map((layer) => ({ layer, raw: (layers[layer]?.[gate] as { loop?: unknown } | undefined)?.loop }));
  const repoLoop = rawLoops.find((l) => l.layer === 'repo')?.raw;
  const lockWanted = isRecord(repoLoop) && repoLoop.lock !== undefined;
  const lockOn = isRecord(repoLoop) && repoLoop.lock === true;
  if (lockWanted && !lockOn && isRecord(repoLoop) && typeof repoLoop.lock !== 'boolean') {
    ignored.push({ layer: 'repo', field: 'lock', reason: 'lock must be true or false' });
  }

  for (const { layer, raw } of rawLoops) {
    if (raw === undefined) { continue; }
    if (!isRecord(raw)) { ignored.push({ layer, field: 'loop', reason: 'loop must be an object' }); continue; }
    if (layer !== 'repo' && raw.lock !== undefined) {
      ignored.push({ layer, field: 'lock', reason: `a lock is honoured only in the project layer, not ${layerName(layer)}` });
    }
    for (const field of LOOP_FIELDS) {
      if (raw[field] === undefined) { continue; }
      const problem = loopFieldProblem(field, raw[field]);
      if (problem) { ignored.push({ layer, field, reason: problem }); continue; }
      if (lockOn && layer !== 'repo' && layer !== 'global' && locked[field]) {
        ignored.push({ layer, field, reason: `held by the project lock (${field} is set in the ${layerName('repo')} layer)` });
        continue;
      }
      values[field] = raw[field];
      sources[field] = layer;
      if (layer === 'repo' && lockOn) { locked[field] = true; }
    }
  }
  return { gate, values: values as ResolvedLoop['values'], sources, locked, ignored };
}

/** `bw gates show <gate> --loop`: one line per setting with the layer it came from, then one line per ignored value. */
export function formatLoopShow(loop: ResolvedLoop): string {
  const show = (f: LoopField): string => {
    const v = loop.values[f];
    return Array.isArray(v) ? v.join(', ') : String(v);
  };
  const lines = LOOP_FIELDS.map((f) => `loop.${f}  ${show(f)}  (${layerName(loop.sources[f])}${loop.locked[f] ? ', locked' : ''})`);
  for (const i of loop.ignored) { lines.push(`warning: gates.${loop.gate}.loop: ${layerName(i.layer)} ${i.field} ignored -- ${i.reason}`); }
  return lines.join('\n') + '\n';
}

/** The effective gate policy for one bead; with no layers, today's behaviour. */
export function resolveGatePolicy(layers: GateLayers, facts: BeadFacts = {}): ResolvedGatePolicy {
  const out = {} as ResolvedGatePolicy;
  for (const gate of GATE_NAMES) { out[gate] = resolveGate(gate, layers, facts); }
  return out;
}
