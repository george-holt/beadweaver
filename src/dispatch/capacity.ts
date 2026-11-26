/**
 * Capacity (window/week rate-limit utilization) and per-bead spend (bw-hjrn.1). Dispatched sessions
 * moved to visible interactive terminals (bw-zfkb), so there is no headless `claude -p
 * --output-format stream-json` stdout left to parse `rate_limit_event` from; a spike (docs/decisions/process.md)
 * found no replacement for that in any session transcript or `~/.claude` file. Two independent sources instead:
 *
 * - **Spend** (`usageFromTranscript`): `claude` appends a `cost-state` line to
 *   `<configDir>/projects/<worktree>/<session>.jsonl` (views/sessionOutput.ts `transcriptPath`) each time it
 *   recomputes cumulative cost; the last one in a bead's own transcript is that session's total.
 * - **Capacity** (`probeCapacity`/`CapacityStore`): the Agent SDK's `Query` has an
 *   EXPERIMENTAL control-request method, `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`,
 *   that returns the claude.ai plan's current five_hour/seven_day rate-limit utilization and reset times --
 *   the same two tiers this bead called "window" and "week" -- independent of any dispatched session.
 *   Opening a `Query` with a never-yielding prompt (streaming input, so control requests are enabled, but no
 *   turn is ever sent and no tokens are spent) reaches the method without running a real conversation.
 *   The method's own name is Anthropic's warning that this is unstable: never assume the response shape
 *   survives an SDK upgrade, and never let a probe failure affect anything else (see `probeCapacity`).
 *
 * No `vscode` import.
 */

import * as crypto from 'crypto';
import * as path from 'path';
import type { CapacityHistory } from './capacityHistory';

export interface DispatchUsagePerModel {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  cost_usd: number;
}

/** Per-bead spend recorded as the `dispatch_usage` metadata JSON (docs/design/conventions.md). */
export interface DispatchUsage {
  total_cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  per_model: Record<string, DispatchUsagePerModel>;
}

/**
 * What `dispatch_usage` carries beyond `DispatchUsage` once it is cumulative (bw-zasd): the session whose spend was
 * last added, and that spend, so recording the same session again (its transcript grew) replaces its own share
 * rather than adding it twice. Absent on a record that predates the change.
 */
export interface DispatchUsageRecord extends DispatchUsage {
  last_session?: { id: string; usage: DispatchUsage };
}

function addUsage(a: DispatchUsage, b: DispatchUsage, sign: 1 | -1): DispatchUsage {
  const perModel: Record<string, DispatchUsagePerModel> = {};
  for (const [model, m] of Object.entries(a.per_model)) {
    perModel[model] = { ...m };
  }
  for (const [model, m] of Object.entries(b.per_model)) {
    const p = perModel[model] ?? { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cost_usd: 0 };
    perModel[model] = {
      input_tokens: p.input_tokens + sign * m.input_tokens,
      output_tokens: p.output_tokens + sign * m.output_tokens,
      cache_read_input_tokens: p.cache_read_input_tokens + sign * m.cache_read_input_tokens,
      cache_creation_input_tokens: p.cache_creation_input_tokens + sign * m.cache_creation_input_tokens,
      cost_usd: p.cost_usd + sign * m.cost_usd,
    };
  }
  return {
    total_cost_usd: a.total_cost_usd + sign * b.total_cost_usd,
    input_tokens: a.input_tokens + sign * b.input_tokens,
    output_tokens: a.output_tokens + sign * b.output_tokens,
    cache_read_input_tokens: a.cache_read_input_tokens + sign * b.cache_read_input_tokens,
    cache_creation_input_tokens: a.cache_creation_input_tokens + sign * b.cache_creation_input_tokens,
    per_model: perModel,
  };
}

/**
 * The bead's cumulative `dispatch_usage` after `sessionId`'s spend (`current`, that session's transcript total) is
 * recorded over `existing` (the stored JSON string, if any). A record from before this change (no `last_session`) is
 * kept whole and the session added to it; a repeat of the same session swaps its earlier share for the new one.
 * An unparsable `existing` is treated as absent.
 */
export function accumulateUsage(existing: string | undefined, sessionId: string, current: DispatchUsage): DispatchUsageRecord {
  let prior: DispatchUsageRecord | undefined;
  try {
    const parsed = existing === undefined || existing === '' ? undefined : (JSON.parse(existing) as DispatchUsageRecord | null);
    if (parsed && typeof parsed === 'object' && typeof parsed.total_cost_usd === 'number' && typeof parsed.per_model === 'object' && parsed.per_model !== null) {
      prior = parsed;
    }
  } catch {
    prior = undefined;
  }
  const { last_session: last, ...rest } = prior ?? ({} as DispatchUsageRecord);
  let base: DispatchUsage | undefined = prior === undefined ? undefined : (rest as DispatchUsage);
  if (base && last && last.id === sessionId) {
    base = addUsage(base, last.usage, -1);
  }
  const total = base ? addUsage(base, current, 1) : current;
  return { ...total, last_session: { id: sessionId, usage: current } };
}

interface ModelUsageRaw {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  costUSD?: number;
}
interface CostStateRow {
  type?: string;
  totalCostUSD?: number;
  modelUsage?: Record<string, ModelUsageRaw>;
}

/**
 * The last `cost-state` line in a session transcript, as a `DispatchUsage`; undefined when the text has none
 * (a session that ended before its first cost-state write, or a transcript this build cannot parse). Never throws:
 * an unparsable line is skipped rather than failing the whole read.
 */
export function usageFromTranscript(text: string): DispatchUsage | undefined {
  let last: CostStateRow | undefined;
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') {
      continue;
    }
    let row: CostStateRow;
    try {
      row = JSON.parse(raw) as CostStateRow;
    } catch {
      continue;
    }
    if (typeof row !== 'object' || row === null) {
      continue; // `null`, a number, a string: valid JSON but not a row (bw-jztx.13)
    }
    if (row.type === 'cost-state' && typeof row.totalCostUSD === 'number') {
      last = row;
    }
  }
  if (last === undefined || last.totalCostUSD === undefined) {
    return undefined;
  }
  const perModel: Record<string, DispatchUsagePerModel> = {};
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadInputTokens = 0;
  let cacheCreationInputTokens = 0;
  const modelUsage = typeof last.modelUsage === 'object' && last.modelUsage !== null ? last.modelUsage : {};
  for (const [model, u] of Object.entries(modelUsage)) {
    if (typeof u !== 'object' || u === null) {
      continue; // a model entry that is not an object carries no usage (bw-jztx.13)
    }
    const m: DispatchUsagePerModel = {
      input_tokens: u.inputTokens ?? 0,
      output_tokens: u.outputTokens ?? 0,
      cache_read_input_tokens: u.cacheReadInputTokens ?? 0,
      cache_creation_input_tokens: u.cacheCreationInputTokens ?? 0,
      cost_usd: u.costUSD ?? 0,
    };
    perModel[model] = m;
    inputTokens += m.input_tokens;
    outputTokens += m.output_tokens;
    cacheReadInputTokens += m.cache_read_input_tokens;
    cacheCreationInputTokens += m.cache_creation_input_tokens;
  }
  return {
    total_cost_usd: last.totalCostUSD,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_read_input_tokens: cacheReadInputTokens,
    cache_creation_input_tokens: cacheCreationInputTokens,
    per_model: perModel,
  };
}

export interface CapacityWindow {
  /** Percentage of the window used, 0-100. */
  utilization: number;
  /** ISO 8601 timestamp when the window resets. */
  resetsAt: string;
}

/** One capacity reading: the claude.ai plan's rolling 5-hour window and 7-day week, as of `observedAt`. */
export interface CapacityReading {
  /** The rolling 5-hour rate-limit window; undefined when the SDK did not report one. */
  window: CapacityWindow | undefined;
  /** The rolling 7-day rate-limit window; undefined when the SDK did not report one. */
  week: CapacityWindow | undefined;
  observedAt: string;
  /** The probe's own ephemeral SDK session id (not a dispatched bead's session: the probe is independent of any bead). */
  sessionId: string;
  /** Per-model weekly windows (bw-stxq.1); absent when the response lists none or does not carry the field. */
  modelScoped?: ModelScopedWindow[];
  /** Extra usage (overage) state (bw-stxq.1); absent when the response does not carry it. */
  extraUsage?: ExtraUsage;
}

/** One per-model weekly window, e.g. `displayName: 'Fable'`; `utilization`/`resetsAt` are undefined when the server sent null. */
export interface ModelScopedWindow {
  displayName: string;
  utilization: number | undefined;
  resetsAt: string | undefined;
}

/**
 * The plan's extra-usage (overage) state. `usedCredits` and `monthlyLimit` are in minor units of `currency` per the SDK's
 * comment on a sibling type (cents for USD); the unit and period are documented, not observed on a live response
 * (docs/design/conventions.md "Extra usage: used_credits").
 */
export interface ExtraUsage {
  isEnabled: boolean;
  monthlyLimit: number | undefined;
  usedCredits: number | undefined;
  utilization: number | undefined;
  currency: string | undefined;
}

interface RawCapacityWindow {
  utilization?: number | null;
  resets_at?: string | null;
}

interface RawModelScoped extends RawCapacityWindow {
  display_name?: string;
}

interface RawExtraUsage {
  is_enabled?: boolean;
  monthly_limit?: number | null;
  used_credits?: number | null;
  utilization?: number | null;
  currency?: string | null;
}

/** The shape this build reads from `SDKControlGetUsageResponse`; every field is optional, since the API is explicitly unstable. */
export interface RawUsageResponse {
  rate_limits_available?: boolean;
  rate_limits?: {
    five_hour?: RawCapacityWindow | null;
    seven_day?: RawCapacityWindow | null;
    model_scoped?: RawModelScoped[] | null;
    extra_usage?: RawExtraUsage | null;
  } | null;
}

const numberOrUndefined = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

function toModelScoped(raw: RawModelScoped[] | null | undefined): ModelScopedWindow[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  return raw
    .filter((w) => w && typeof w.display_name === 'string')
    .map((w) => ({
      displayName: w.display_name as string,
      utilization: numberOrUndefined(w.utilization),
      resetsAt: typeof w.resets_at === 'string' ? w.resets_at : undefined,
    }));
}

function toExtraUsage(raw: RawExtraUsage | null | undefined): ExtraUsage | undefined {
  if (!raw || typeof raw.is_enabled !== 'boolean') {
    return undefined;
  }
  return {
    isEnabled: raw.is_enabled,
    monthlyLimit: numberOrUndefined(raw.monthly_limit),
    usedCredits: numberOrUndefined(raw.used_credits),
    utilization: numberOrUndefined(raw.utilization),
    currency: typeof raw.currency === 'string' ? raw.currency : undefined,
  };
}

function toWindow(raw: RawCapacityWindow | null | undefined): CapacityWindow | undefined {
  if (!raw || typeof raw.utilization !== 'number' || typeof raw.resets_at !== 'string') {
    return undefined;
  }
  return { utilization: raw.utilization, resetsAt: raw.resets_at };
}

/**
 * A raw `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()` response as a `CapacityReading`; undefined
 * when plan rate limits do not apply (API key/Bedrock/Vertex sessions: `rate_limits_available` is false) or the
 * response is not the shape this build expects (a future SDK changed it). Never throws.
 */
export function toCapacityReading(raw: RawUsageResponse | undefined, observedAt: string, sessionId: string): CapacityReading | undefined {
  if (!raw || raw.rate_limits_available !== true || !raw.rate_limits) {
    return undefined;
  }
  const modelScoped = toModelScoped(raw.rate_limits.model_scoped);
  const extraUsage = toExtraUsage(raw.rate_limits.extra_usage);
  return {
    window: toWindow(raw.rate_limits.five_hour),
    week: toWindow(raw.rate_limits.seven_day),
    observedAt,
    sessionId,
    ...(modelScoped !== undefined ? { modelScoped } : {}),
    ...(extraUsage !== undefined ? { extraUsage } : {}),
  };
}

/**
 * The minimal shape `probeCapacity` needs from the Agent SDK's `Query` (a real `Query` from
 * `@anthropic-ai/claude-agent-sdk`'s `query()` satisfies this structurally; the adapter lives in
 * extension.ts, not here, so this file never imports the SDK and stays testable without it installed).
 */
export interface CapacityQuery {
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(opts: { skipBehaviors: boolean }): Promise<unknown>;
  close(): void;
}

const PROBE_TIMEOUT_MS = 20_000;

/**
 * One capacity reading via the Agent SDK's experimental `/usage` control request. `openQuery` opens a `Query`
 * with no prompt (a never-yielding streaming-input generator: control requests need streaming input, but
 * nothing ever sends a turn, so no tokens are spent and no transcript is written); always closed afterward,
 * success or failure. Never throws: a missing method, a changed response shape, a timeout, or `openQuery`
 * itself returning undefined (the SDK could not be loaded) all resolve to undefined rather than reject, so a
 * bad reading never fails a launch (this bead's own acceptance criteria).
 */
export async function probeCapacity(openQuery: () => CapacityQuery | undefined, now: () => Date = () => new Date(), timeoutMs: number = PROBE_TIMEOUT_MS): Promise<CapacityReading | undefined> {
  let q: CapacityQuery | undefined;
  try {
    q = openQuery();
    if (!q) {
      return undefined;
    }
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('capacity probe timed out')), timeoutMs);
    });
    const raw = await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), timeout]);
    return toCapacityReading(raw as RawUsageResponse, now().toISOString(), crypto.randomUUID());
  } catch {
    return undefined;
  } finally {
    q?.close();
  }
}

/**
 * Where `CapacityStore` takes each reading from (bw-tgnf): the live probe (`liveCapacitySource`) normally, a
 * reading a test or demo sets (demoCapacity.ts) otherwise. The one seam between the two: everything downstream
 * of the store (model.capacity, `buildCapacityMeters`, the webview's meters) is shared, so a set reading draws
 * exactly the control a real one does. Never rejects (`probeCapacity`'s own contract).
 */
export type CapacitySource = () => Promise<CapacityReading | undefined>;

/** The real reading: one `probeCapacity` per call, through `openQuery` (`makeCapacityQueryOpener`). */
export function liveCapacitySource(openQuery: () => CapacityQuery | undefined, now: () => Date = () => new Date()): CapacitySource {
  return () => probeCapacity(openQuery, now);
}

/**
 * Why there is no reading, when it is known (bw-hjrn.15), so the meters can name the cause and the next step
 * instead of a bare "No reading": `claude-not-found` is `resolveClaudeExecutable` finding no `claude` on PATH or
 * in any well-known install location, so the probe has nothing to spawn.
 */
export type CapacityUnavailable = 'claude-not-found';

/**
 * The latest capacity reading, refreshed by calling `refresh()` (extension.ts, on a timer). A failed probe keeps the last good reading rather than clearing it.
 * Each new reading is also recorded to `history` (bw-hjrn.8, capacityHistory.ts) when one is given; extension.ts
 * gives none to a demo source (`capacityHistoryFor`), so `history()` is then empty.
 */
export class CapacityStore {
  private current: CapacityReading | undefined;

  constructor(
    private readonly read: CapacitySource,
    private readonly recorded?: CapacityHistory,
    private readonly reason: () => CapacityUnavailable | undefined = () => undefined,
  ) {}

  latest(): CapacityReading | undefined {
    return this.current;
  }

  /** Why there is no reading (bw-hjrn.15); undefined once there is one, or when the cause is not known. */
  unavailable(): CapacityUnavailable | undefined {
    return this.current ? undefined : this.reason();
  }

  /** The kept readings (about 8 days, across reloads), oldest first; empty without a history. */
  history(): readonly CapacityReading[] {
    return this.recorded?.readings() ?? [];
  }

  async refresh(): Promise<void> {
    const reading = await this.read();
    if (reading) {
      this.current = reading;
      this.recorded?.record(reading);
    }
  }
}

/** The minimal shape this file needs from the Agent SDK module (`query()` returning a `CapacityQuery`). */
export interface CapacityQueryModule {
  query(opts: { prompt: AsyncGenerator<unknown>; options?: { pathToClaudeCodeExecutable?: string } }): CapacityQuery;
}

/**
 * Builds the `openQuery` function `CapacityStore` polls through, from a dynamic `require` of the Agent SDK
 * rather than a static import (bw-jeuj): a VSIX built by `npm run package` ships no `node_modules`
 * (`.vscodeignore`), so a static top-level import throws at module load and blocks activation entirely.
 * `require` inside this returned closure throws only when a probe actually runs, caught here, so a missing or
 * broken SDK degrades only the capacity reading.
 *
 * `extensionRoot` (bw-etns) is `context.extensionUri.fsPath` in a real activation, passed in rather than
 * resolved via `__dirname` so this stays testable without a real extension layout on disk. The packaged VSIX
 * vendors the SDK's exact runtime dependency closure into `<extensionRoot>/vendor/node_modules/` (`npm run
 * package`'s `vendor:sdk` step, `scripts/vendor-sdk/run.js`) -- bw-jeuj's fix made the missing-module case
 * degrade gracefully, but `.vscodeignore` still excluded the SDK from every installed build outright, so the
 * meters never got a real reading there (bw-etns). `loadSdk` tries that vendored copy first (what any
 * installed VSIX has), then falls back to the bare specifier (what a dev/F5 extension host's own
 * `node_modules` has, where nothing is vendored). `loadSdk` is injected so this is testable with a failing
 * "module" with no need for either copy to really exist.
 *
 * `claudeExecutablePath` (bw-cmys, `resolveClaudeExecutable`) is passed through as the SDK's
 * `pathToClaudeCodeExecutable`, so the probe spawns the user's own installed `claude` instead of the
 * SDK's bundled platform-native binary -- the vendored closure no longer ships one. Undefined (claude not
 * found on PATH) omits the option, same as before this bead: the SDK's own fallback resolution runs, finds
 * nothing vendored, and the probe degrades (caught below), never crashing activation.
 */
export function makeCapacityQueryOpener(
  prompt: () => AsyncGenerator<unknown>,
  extensionRoot: string,
  claudeExecutablePath: string | undefined,
  loadSdk: () => CapacityQueryModule = () => {
    try {
      return require(path.join(extensionRoot, 'vendor', 'node_modules', '@anthropic-ai', 'claude-agent-sdk'));
    } catch {
      return require('@anthropic-ai/claude-agent-sdk');
    }
  },
): () => CapacityQuery | undefined {
  return () => {
    try {
      return loadSdk().query({
        prompt: prompt(),
        options: claudeExecutablePath ? { pathToClaudeCodeExecutable: claudeExecutablePath } : undefined,
      });
    } catch {
      return undefined;
    }
  };
}
