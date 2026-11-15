/**
 * AI review as a validation type (bw-uvke.10): an independent Claude review of the bead's diff against main, run during
 * verify when the Merge gate has an `ai-review` entry. The findings and what the review cost are recorded on the bead as
 * `ai_review`; the bead panel shows them; in automatic or sampled mode a finding at or above the entry's `holdAt` holds the
 * bead at Waiting on you (`waiting_reason: ai-review`) instead of queueing it (verify.ts).
 *
 * The runner starts `claude -p` in the bead's worktree with read-only tools and the prompt on stdin. The command is
 * injectable, so tests put `scripts/demo/fake-claude.js` there. A review that cannot run is recorded with `error` and never
 * holds the bead: a missing reviewer is not a finding.
 */

export const META_AI_REVIEW = 'ai_review';

export const SEVERITIES = ['low', 'medium', 'high'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const DEFAULT_HOLD_AT: Severity = 'high';
export const DEFAULT_EFFORT = 'medium';

export interface AiFinding {
  severity: Severity;
  summary: string;
  file?: string;
  line?: number;
}

/** What `ai_review` holds. */
export interface AiReviewRecord {
  findings: AiFinding[];
  /** The review session's own cost in USD (list price); 0 when the run reported none. */
  cost: number;
  at: string;
  effort: string;
  holdAt: Severity;
  /** The review could not run or its output could not be read: no findings, and the bead is not held for it. */
  error?: string;
}

/** What the Merge gate asks of a bead: review at `effort`; `run` is present when a reviewer is wired in. */
export interface AiReviewPlan {
  effort: string;
  holdAt: Severity;
  run?: () => Promise<AiReviewRecord>;
}

const rank = (s: Severity): number => SEVERITIES.indexOf(s);

/** The findings at or above `holdAt`. */
export function holdingFindings(findings: readonly AiFinding[], holdAt: Severity): AiFinding[] {
  return findings.filter((f) => rank(f.severity) >= rank(holdAt));
}

const isSeverity = (v: unknown): v is Severity => typeof v === 'string' && (SEVERITIES as readonly string[]).includes(v);

/** The findings in a review's text: the first JSON object with a `findings` list, tolerating prose or a code fence around it. */
export function parseFindings(text: string): AiFinding[] | undefined {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    for (let end = text.lastIndexOf('}'); end > start; end = text.lastIndexOf('}', end - 1)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text.slice(start, end + 1));
      } catch {
        continue;
      }
      const list = (parsed as { findings?: unknown } | null)?.findings;
      if (!Array.isArray(list)) {
        break;
      }
      const out: AiFinding[] = [];
      for (const f of list as Array<Record<string, unknown>>) {
        if (f && isSeverity(f.severity) && typeof f.summary === 'string') {
          out.push({
            severity: f.severity,
            summary: f.summary,
            ...(typeof f.file === 'string' ? { file: f.file } : {}),
            ...(typeof f.line === 'number' ? { line: f.line } : {}),
          });
        }
      }
      return out;
    }
  }
  return undefined;
}

/** `claude -p --output-format json` prints one object: the answer in `result`, the cost in `total_cost_usd`. */
export function parseReviewOutput(stdout: string): { findings: AiFinding[]; cost: number } | { error: string } {
  let outer: { result?: unknown; total_cost_usd?: unknown } = {};
  let text = stdout;
  try {
    outer = JSON.parse(stdout) as typeof outer;
    if (typeof outer.result === 'string') {
      text = outer.result;
    }
  } catch {
    // plain text: the review itself
  }
  const findings = parseFindings(text);
  if (!findings) {
    return { error: 'the review did not return findings as JSON' };
  }
  return { findings, cost: typeof outer.total_cost_usd === 'number' ? outer.total_cost_usd : 0 };
}

export function reviewPrompt(effort: string): string {
  return [
    'bw-ai-review',
    `Review the changes on this branch against main (git diff main...HEAD) as an independent code reviewer, at effort level ${effort}.`,
    'Look for correctness bugs, missed edge cases and broken contracts. Use read-only tools only; change nothing.',
    'Reply with only a JSON object: {"findings":[{"severity":"low|medium|high","file":"path","line":1,"summary":"what is wrong"}]}.',
    'An empty list means the agent found nothing.',
  ].join('\n');
}

/** `ai_review` as the store holds it (a JSON string), or undefined when absent or unreadable. */
export function readAiReview(raw: unknown): AiReviewRecord | undefined {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const r = v as Partial<AiReviewRecord> | null;
  if (!r || !Array.isArray(r.findings)) {
    return undefined;
  }
  const findings = parseFindings(JSON.stringify({ findings: r.findings })) ?? [];
  return {
    findings,
    cost: typeof r.cost === 'number' ? r.cost : 0,
    at: typeof r.at === 'string' ? r.at : '',
    effort: typeof r.effort === 'string' ? r.effort : DEFAULT_EFFORT,
    holdAt: isSeverity(r.holdAt) ? r.holdAt : DEFAULT_HOLD_AT,
    ...(typeof r.error === 'string' ? { error: r.error } : {}),
  };
}
