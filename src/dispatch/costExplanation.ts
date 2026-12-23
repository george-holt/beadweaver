/**
 * The reader side of `cost_explanation` (bw-uzkw.4, docs/design/conventions.md#cost-explanation-bw-uzkw3):
 * the investigation's judgment `/explain-cost` writes on a bead (kit/scripts/explain-cost-write.js, the only
 * writer), parsed for the Why section of the bead panel and the decision screen, plus the transcript reads that
 * section needs ({@link whyReadsOf}). Pure: no bd, and the disk only through the {@link TranscriptFs} port.
 *
 * Opinion, never a number: nothing here changes a figure of the Bill or the Why section's numbers.
 */

import * as path from 'path';
import { Issue } from '../backend/types';
import { projectDirs, transcriptPath } from './sessionTranscript';
import { META_FIRST_COMMIT_AT } from './conventions';
import { CostTimelineResult } from './costTimeline';

export const META_COST_EXPLANATION = 'cost_explanation';

export interface CostExplanationCause {
  summary: string;
  /** 1-based, inclusive, into the turns counted across `rowsCovered` in order (file 1's turns first). */
  turnRange: [number, number];
  toolCalls: number;
  tokens: number;
  usdEstimate: number;
}

export interface CostExplanation {
  text: string;
  causes: CostExplanationCause[];
  /** The investigation session's own id: whose judgment this is. */
  sessionId: string;
  writtenAt: string;
  rowsCovered: { session: string; rows: number }[];
}

export type CostExplanationRead = { kind: 'present'; explanation: CostExplanation } | { kind: 'missing' } | { kind: 'malformed' };

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function causeOf(c: unknown, total: number): CostExplanationCause | undefined {
  const r = c as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r)) {
    return undefined;
  }
  const tr = r.turn_range;
  if (!Array.isArray(tr) || tr.length !== 2 || !Number.isInteger(tr[0]) || !Number.isInteger(tr[1]) || tr[0] < 1 || tr[1] < tr[0] || tr[1] > total) {
    return undefined;
  }
  if (!isText(r.summary) || !isCount(r.tool_calls) || !isCount(r.tokens) || !isUsd(r.usd_estimate)) {
    return undefined;
  }
  return { summary: r.summary, turnRange: [tr[0], tr[1]], toolCalls: r.tool_calls, tokens: r.tokens, usdEstimate: r.usd_estimate };
}

/**
 * The bead's `cost_explanation`, checked with the same rules the writer enforces (kit/hooks/lib/explain-cost.js
 * `validateCostExplanation`): anything that would not have passed them -- including a hand edit -- is
 * `malformed`, shown as "no explanation" rather than trusted in part.
 */
export function costExplanationOf(issue: Pick<Issue, 'metadata'>): CostExplanationRead {
  const raw = issue.metadata?.[META_COST_EXPLANATION];
  if (raw === undefined || raw === null || raw === '') {
    return { kind: 'missing' };
  }
  let e: Record<string, unknown>;
  try {
    e = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>;
  } catch {
    return { kind: 'malformed' };
  }
  if (!e || typeof e !== 'object' || Array.isArray(e) || !isText(e.text) || !isText(e.session_id) || !isText(e.written_at) || Number.isNaN(Date.parse(e.written_at))) {
    return { kind: 'malformed' };
  }
  const rc = e.rows_covered;
  if (!Array.isArray(rc) || rc.length === 0 || !rc.every((x) => x && typeof x === 'object' && isText(x.session) && isCount(x.rows))) {
    return { kind: 'malformed' };
  }
  const rowsCovered = rc.map((x: { session: string; rows: number }) => ({ session: x.session, rows: x.rows }));
  const total = rowsCovered.reduce((s, x) => s + x.rows, 0);
  if (!Array.isArray(e.causes) || e.causes.length === 0) {
    return { kind: 'malformed' };
  }
  const causes = e.causes.map((c) => causeOf(c, total));
  if (causes.some((c) => c === undefined)) {
    return { kind: 'malformed' };
  }
  return { kind: 'present', explanation: { text: e.text, causes: causes as CostExplanationCause[], sessionId: e.session_id, writtenAt: e.written_at, rowsCovered } };
}

/** Where a turn of the concatenated `rowsCovered` lives: that file's session id and the 1-based turn inside it. */
export function locateTurn(rowsCovered: readonly { session: string; rows: number }[], turn: number): { session: string; turn: number } | undefined {
  let before = 0;
  for (const f of rowsCovered) {
    if (turn > before && turn <= before + f.rows) {
      return { session: f.session, turn: turn - before };
    }
    before += f.rows;
  }
  return undefined;
}

/**
 * Where the investigation's own transcript may be, most likely first: `/explain-cost` is launched in the bead's
 * worktree when one exists (Launcher.explainCost), else in the workspace root, so its `session_id` file sits
 * under one of those two project directories.
 */
export function investigationTranscripts(configDir: string, issue: Pick<Issue, 'metadata'>, root: string | undefined, sessionId: string): string[] {
  const dirs = [worktreeOf(issue), root].filter((d): d is string => d !== undefined);
  return [...new Set(dirs.map((d) => transcriptPath(configDir, d, sessionId)))];
}

const worktreeOf = (issue: Pick<Issue, 'metadata'>): string | undefined => {
  const w = issue.metadata?.git_worktree_path;
  return typeof w === 'string' && w !== '' ? w : undefined;
};

/** The few file reads the Why section needs, as a port so the readers below stay testable without a disk. */
export interface TranscriptFs {
  /** The `.jsonl` file names in `dir`, `[]` when it does not exist. */
  list(dir: string): string[];
  /** The file's text, undefined when it cannot be read. */
  read(file: string): string | undefined;
  /** Modification time in ms, for chronological order; 0 when unknown. */
  mtime(file: string): number;
}

/** Everything the Why section shows that is not on the bead itself, read once per render by the host panels. */
export interface WhyReads {
  costTimelines?: CostTimelineResult[];
  firstCommitAt?: string;
  investigation?: CostTimelineResult;
}

/**
 * The host-side reads behind the Why section (bw-uzkw.4; the numbers half, bw-uzkw.2, was rendered but never fed):
 * one cost timeline per transcript in the bead's worktree project directory, oldest first -- every session the bead
 * ever ran, retries and re-slings included (the same directory rule `/explain-cost` reads,
 * docs/design/conventions.md#cost-explanation-bw-uzkw3) -- minus the investigation's own transcript, which is
 * reported separately as {@link WhyReads.investigation} and never counted in the bead's own numbers.
 */
export function whyReadsOf(issue: Pick<Issue, 'metadata'>, configDir: string, root: string | undefined, fs: TranscriptFs, read: (text: string) => CostTimelineResult): WhyReads {
  const out: WhyReads = {};
  const explanation = costExplanationOf(issue);
  const investigationId = explanation.kind === 'present' ? explanation.explanation.sessionId : undefined;
  const worktree = worktreeOf(issue);
  if (worktree !== undefined) {
    const files = projectDirs(configDir, worktree)
      .flatMap((dir) =>
        fs
          .list(dir)
          .filter((f) => f.endsWith('.jsonl') && path.basename(f, '.jsonl') !== investigationId)
          .map((f) => path.join(dir, f)),
      )
      .sort((a, b) => fs.mtime(a) - fs.mtime(b));
    const timelines = files.flatMap((f) => {
      const text = fs.read(f);
      return text === undefined ? [] : [read(text)];
    });
    if (timelines.length > 0) {
      out.costTimelines = timelines;
    }
  }
  const first = issue.metadata?.[META_FIRST_COMMIT_AT];
  if (typeof first === 'string' && first !== '') {
    out.firstCommitAt = first;
  }
  if (investigationId !== undefined) {
    for (const file of investigationTranscripts(configDir, issue, root, investigationId)) {
      const text = fs.read(file);
      if (text !== undefined) {
        out.investigation = read(text);
        break;
      }
    }
  }
  return out;
}
