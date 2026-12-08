/**
 * The why-bar (bw-1wr.15, docs/design/dispatch-views.md §4.8 "The why-bar"): a bead's WSJF score drawn as
 * stacked contributions, one segment per term, plus the trust marks beside it. Pure: the Queue tooltip and
 * the Bead panel both render the one `WhyBar` the model derives, so they cannot disagree.
 */

export const WHY_TERMS = ['value', 'flywheel', 'unblocks', 'inflight', 'age'] as const;
export type WhyTerm = (typeof WHY_TERMS)[number];

/** One term's share of the score. `width` is its contribution over job size, so the widths sum to `score`. */
export interface WhySegment {
  term: WhyTerm;
  width: number;
  /** Hatched: the term is unjudged (value or flywheel unset, a 3 stood in). */
  hatched: boolean;
}

export interface WhyBar {
  score: number;
  segments: WhySegment[];
  /** `rank_value` or `rank_flywheel` is unset. */
  unjudged: boolean;
  /** The counting judgment's judged bead has gained or lost children since `judged_children`. */
  stale: boolean;
  /** The human set a judgment on this bead itself (not only inherited from its epic). */
  humanSet: boolean;
  /** Its queue position differs from the one the human last saw ("Planner moved this"). */
  moved: boolean;
}

export interface WhyMarks {
  unjudgedTerms: readonly WhyTerm[];
  stale: boolean;
  humanSet: boolean;
  moved: boolean;
}

/** `terms` are the undivided weighted contributions (`Score.terms`); `size` divides each into its segment. */
export function whyBarOf(terms: Readonly<Record<WhyTerm, number>>, size: number, marks: WhyMarks): WhyBar {
  const segments = WHY_TERMS.map((term): WhySegment => ({ term, width: terms[term] / size, hatched: marks.unjudgedTerms.includes(term) }));
  return {
    score: segments.reduce((sum, s) => sum + s.width, 0),
    segments,
    unjudged: marks.unjudgedTerms.length > 0,
    stale: marks.stale,
    humanSet: marks.humanSet,
    moved: marks.moved,
  };
}

/**
 * Whether a judgment is stale (conventions.md "Judgment keys"): the judged bead's current direct children,
 * sorted and comma-joined, differ from the `judged_children` recorded when it was judged. Unrecorded
 * (a leaf, or judged before the field existed) never counts as stale.
 */
export function judgmentStale(judgedChildren: unknown, currentChildIds: readonly string[]): boolean {
  if (typeof judgedChildren !== 'string') {
    return false;
  }
  return judgedChildren !== [...currentChildIds].sort().join(',');
}

const TERM_LABEL: Record<WhyTerm, string> = { value: 'value', flywheel: 'flywheel', unblocks: 'unblocks', inflight: 'in flight', age: 'age' };

/** The tooltip's lines for a why-bar: one per segment, then the marks. Same segments the panel draws. */
export function whyBarLines(w: WhyBar): string[] {
  const lines = [`Score ${w.score.toFixed(1)}: ` + w.segments.map((s) => `${TERM_LABEL[s.term]} ${s.width.toFixed(1)}${s.hatched ? '?' : ''}`).join(' · ')];
  const marks = [w.unjudged ? 'unjudged (hatched)' : '', w.stale ? 'judgment outdated' : '', w.humanSet ? 'user-set' : '', w.moved ? 'Planner moved this' : ''].filter((m) => m !== '');
  if (marks.length > 0) {
    lines.push(marks.join(' · '));
  }
  return lines;
}
