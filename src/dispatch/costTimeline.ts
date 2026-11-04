/**
 * Per-call cost timeline reader (bw-uzkw.1): one entry per API call in a bead's transcript(s)
 * (`views/sessionOutput.ts` `transcriptPath`), plus the session-level aggregates the investigation's Why
 * section needs. Row parsing follows the same tolerant pattern as `capacity.ts`'s `usageFromTranscript` and
 * `sessionActivity.ts`'s `parseActivity` (JSON-parse each line, skip what does not parse), but reads the
 * per-call `usage` on each assistant row rather than the session-level `cost-state` line; `capacity.ts` itself
 * is not edited (bw-jbnb.8 owns it). No `vscode` import.
 *
 * **Grouping multi-block calls.** One API call can write several transcript lines (a `thinking` block and a
 * `tool_use` block of the same turn arrive as separate assistant rows): they share one `message.id` and
 * carry identical `usage`, so entries are built per `message.id`, not per row.
 *
 * **Linking a tool result back to its call.** A `tool_result` row's `sourceToolAssistantUUID` names the
 * *row* (not the call) that issued the tool, via that row's own `uuid`. A row-uuid -> call-id index built
 * up front resolves it regardless of row order.
 *
 * **Idle time, without double-counting.** Walking the transcript in chronological order, each row has a
 * "previous row" (any type). A call's own API time is charged from the previous row up to the call's last
 * row; a tool's run time is charged from its `tool_use` row to its matching `tool_result` row. Because the
 * *next* call's "previous row" is that same `tool_result` row, every inter-row gap is covered by exactly one
 * bucket (API or tool), never both — any session time left over after both totals is `idleMs`.
 */

import { ModelPrice, priceFor } from './costPrices';

export interface CostTimelineEntry {
  /** The call's first transcript row's timestamp (ISO 8601). */
  timestamp: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  /** `cache_creation_input_tokens`: tokens written to cache (5-minute and 1-hour writes combined). */
  cacheCreationTokens: number;
  /** `undefined` when `model` has no entry in the price table ("no price", never $0). */
  costUsd: number | undefined;
  /** The tool this call issued, if any (the first `tool_use` block found, in row then block order). */
  toolName: string | undefined;
  stopReason: string | undefined;
  /** `true` when every row of this call carried `isSidechain: true` (a subagent, not the top-level session). */
  isSubagent: boolean;
  /** The character length of the linked tool result's content, when a `tool_result` row named this call. */
  toolResultSize: number | undefined;
}

export interface SessionAggregates {
  /** Sum of every priced entry's `costUsd`; unpriced entries are excluded, not treated as $0. */
  reconstructedTotalUsd: number;
  /** The transcript's own `cost-state` row total, when one exists; `undefined` otherwise. */
  reportedTotalUsd: number | undefined;
  /** How many entries were excluded from {@link reconstructedTotalUsd} for having no price. */
  unpricedCallCount: number;
  /**
   * Session span minus API time minus tool time; only computed when a `cost-state` row closes out the
   * session's own accounting (otherwise the session may still be running and "total span" is not yet final).
   */
  idleMs: number | undefined;
}

export interface CostTimeline {
  kind: 'ok';
  entries: CostTimelineEntry[];
  aggregates: SessionAggregates;
}

/** An unparseable transcript version or row shape: a different future (or, if this build is old, past) format. */
export interface UnreadableCostTimeline {
  kind: 'unreadable';
  version: string;
}

export type CostTimelineResult = CostTimeline | UnreadableCostTimeline;

interface RawCacheCreation {
  ephemeral_1h_input_tokens?: number;
  ephemeral_5m_input_tokens?: number;
}
interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens_details?: { thinking_tokens?: number };
  cache_creation?: RawCacheCreation;
}
interface RawBlock {
  type?: string;
  name?: string;
}
interface RawMessage {
  id?: string;
  model?: string;
  stop_reason?: string;
  usage?: RawUsage;
  content?: RawBlock[];
}
interface RawRow {
  type?: string;
  uuid?: string;
  timestamp?: string;
  isSidechain?: boolean;
  message?: RawMessage;
  toolUseResult?: unknown;
  sourceToolAssistantUUID?: string;
  version?: string;
}

interface ParsedRow {
  raw: RawRow;
  ts: number;
}

function hasKnownAssistantShape(raw: RawRow): boolean {
  return (
    typeof raw.timestamp === 'string' &&
    typeof raw.message === 'object' &&
    raw.message !== null &&
    typeof raw.message.id === 'string' &&
    typeof raw.message.model === 'string' &&
    typeof raw.message.usage === 'object' &&
    raw.message.usage !== null
  );
}

/** Mirrors `sessionOutput.ts`'s `resultText`, kept local since that file is a view and not in this bead's footprint. */
function toolResultContentText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((c) => (typeof (c as { text?: unknown })?.text === 'string' ? ((c as { text: string }).text) : '')).join(' ');
  }
  return '';
}

function toolResultSizeOf(raw: RawRow): number | undefined {
  const m = raw.message as { content?: unknown } | undefined;
  const blocks = Array.isArray(m?.content) ? (m?.content as Array<{ type?: string; content?: unknown } | null>) : [];
  const block = blocks.find((b) => b?.type === 'tool_result');
  return block === undefined || block === null ? undefined : toolResultContentText(block.content).length;
}

interface OpenGroup {
  id: string;
  model: string;
  isSubagent: boolean;
  firstTimestamp: string;
  startPrevTs: number | undefined;
  lastTs: number;
  usage: RawUsage;
  stopReason: string | undefined;
  toolName: string | undefined;
}

function entryCost(usage: RawUsage, price: ModelPrice | undefined): number | undefined {
  if (price === undefined) {
    return undefined;
  }
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const split = usage.cache_creation;
  const write1h = split?.ephemeral_1h_input_tokens;
  const write5m = split?.ephemeral_5m_input_tokens;
  const cacheWriteCost =
    write1h !== undefined || write5m !== undefined
      ? ((write1h ?? 0) / 1_000_000) * price.cacheWrite1hPerMTok + ((write5m ?? 0) / 1_000_000) * price.cacheWrite5mPerMTok
      : ((usage.cache_creation_input_tokens ?? 0) / 1_000_000) * price.cacheWrite5mPerMTok;
  return (input / 1_000_000) * price.inputPerMTok + (output / 1_000_000) * price.outputPerMTok + (cacheRead / 1_000_000) * price.cacheReadPerMTok + cacheWriteCost;
}

/**
 * The transcript as a per-call timeline plus session aggregates, or {@link UnreadableCostTimeline} when a row
 * this build cannot interpret shows up. A malformed JSON line (blank, or a trailing line still being written)
 * is skipped, same as every other transcript reader in this directory; a row that parses but has an assistant
 * shape this build does not recognise is a different matter — it means the format itself has moved on, so the
 * whole read is reported unreadable rather than silently producing partial numbers.
 */
export function readCostTimeline(text: string, priceLookup: (model: string) => ModelPrice | undefined = priceFor): CostTimelineResult {
  const rows: ParsedRow[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let raw: RawRow;
    try {
      raw = JSON.parse(line) as RawRow;
    } catch {
      continue;
    }
    if (typeof raw !== 'object' || raw === null) {
      continue; // `null`, a number, a string: valid JSON but not a row (bw-jztx.13)
    }
    if (raw.type === 'assistant') {
      if (!hasKnownAssistantShape(raw)) {
        return { kind: 'unreadable', version: typeof raw.version === 'string' ? raw.version : 'unknown' };
      }
      const ts = Date.parse(raw.timestamp as string);
      if (Number.isNaN(ts)) {
        return { kind: 'unreadable', version: typeof raw.version === 'string' ? raw.version : 'unknown' };
      }
      rows.push({ raw, ts });
    } else if (raw.type === 'user' || raw.type === 'cost-state') {
      const ts = raw.type === 'user' && typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : undefined;
      rows.push({ raw, ts: ts !== undefined && !Number.isNaN(ts) ? ts : -Infinity });
    }
  }

  const reportedTotalUsd = lastCostStateTotal(rows.map((r) => r.raw));
  const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort((a, b) => a.ts - b.ts || 0);

  const rowUuidToGroupId = new Map<string, string>();
  const rowUuidToTs = new Map<string, number>();
  for (const { raw, ts } of timed) {
    if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typeof raw.message?.id === 'string') {
      rowUuidToGroupId.set(raw.uuid, raw.message.id);
      rowUuidToTs.set(raw.uuid, ts);
    }
  }

  const toolResultSizeByGroup = new Map<string, number>();
  let toolDurationMs = 0;
  for (const { raw, ts } of timed) {
    if (raw.type === 'user' && raw.toolUseResult !== undefined && typeof raw.sourceToolAssistantUUID === 'string') {
      const groupId = rowUuidToGroupId.get(raw.sourceToolAssistantUUID);
      const useTs = rowUuidToTs.get(raw.sourceToolAssistantUUID);
      const size = toolResultSizeOf(raw);
      if (groupId !== undefined && size !== undefined) {
        toolResultSizeByGroup.set(groupId, size);
      }
      if (useTs !== undefined) {
        toolDurationMs += Math.max(0, ts - useTs);
      }
    }
  }

  const entries: CostTimelineEntry[] = [];
  let apiDurationMs = 0;
  let unpricedCallCount = 0;
  let prevTs: number | undefined;
  let open: OpenGroup | undefined;

  const flush = () => {
    if (open === undefined) {
      return;
    }
    if (open.startPrevTs !== undefined) {
      apiDurationMs += Math.max(0, open.lastTs - open.startPrevTs);
    }
    const price = priceLookup(open.model);
    const costUsd = entryCost(open.usage, price);
    if (costUsd === undefined) {
      unpricedCallCount += 1;
    }
    entries.push({
      timestamp: open.firstTimestamp,
      model: open.model,
      inputTokens: open.usage.input_tokens ?? 0,
      outputTokens: open.usage.output_tokens ?? 0,
      thinkingTokens: open.usage.output_tokens_details?.thinking_tokens ?? 0,
      cacheReadTokens: open.usage.cache_read_input_tokens ?? 0,
      cacheCreationTokens: open.usage.cache_creation_input_tokens ?? 0,
      costUsd,
      toolName: open.toolName,
      stopReason: open.stopReason,
      isSubagent: open.isSubagent,
      toolResultSize: toolResultSizeByGroup.get(open.id),
    });
    open = undefined;
  };

  for (const { raw, ts } of timed) {
    if (raw.type === 'assistant') {
      const gid = raw.message?.id as string;
      if (open === undefined || open.id !== gid) {
        flush();
        open = {
          id: gid,
          model: raw.message?.model as string,
          isSubagent: raw.isSidechain === true,
          firstTimestamp: raw.timestamp as string,
          startPrevTs: prevTs,
          lastTs: ts,
          usage: raw.message?.usage as RawUsage,
          stopReason: raw.message?.stop_reason,
          toolName: undefined,
        };
      }
      open.lastTs = ts;
      open.usage = raw.message?.usage as RawUsage;
      open.stopReason = raw.message?.stop_reason ?? open.stopReason;
      if (open.toolName === undefined) {
        const content: unknown = raw.message?.content;
        open.toolName = (Array.isArray(content) ? (content as Array<RawBlock | null>) : []).find((b) => b?.type === 'tool_use')?.name;
      }
    }
    prevTs = ts;
  }
  flush();

  const idleMs = (() => {
    if (reportedTotalUsd === undefined || timed.length === 0) {
      return undefined;
    }
    const totalMs = timed[timed.length - 1].ts - timed[0].ts;
    return Math.max(0, totalMs - apiDurationMs - toolDurationMs);
  })();

  const reconstructedTotalUsd = entries.reduce((sum, e) => sum + (e.costUsd ?? 0), 0);

  return {
    kind: 'ok',
    entries,
    aggregates: { reconstructedTotalUsd, reportedTotalUsd, unpricedCallCount, idleMs },
  };
}

interface CostStateRow {
  type?: string;
  totalCostUSD?: number;
}

/** The last `cost-state` row's `totalCostUSD`, same selection rule as `capacity.ts`'s `usageFromTranscript`. */
function lastCostStateTotal(rows: RawRow[]): number | undefined {
  let last: number | undefined;
  for (const row of rows as unknown as CostStateRow[]) {
    if (row.type === 'cost-state' && typeof row.totalCostUSD === 'number') {
      last = row.totalCostUSD;
    }
  }
  return last;
}
