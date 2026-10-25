/**
 * The host side of the Why section (bw-uzkw.4), shared by the bead panel and the decision screen: what each render
 * reads beyond the bead itself, and the two messages the section's page script posts (`explainCost`, `openCause`).
 * No `vscode` import: the extension supplies the ports.
 */

import { Issue } from '../backend/types';
import { costExplanationOf, locateTurn, WhyReads } from '../dispatch/costExplanation';
import { ExplainCostResult } from '../dispatch/launcher';
import { ExplanationView } from './costExplanationHtml';

export interface WhyDeps {
  /** The transcript reads behind the Why section (`whyReadsOf`); called once per render. */
  reads(issue: Issue): WhyReads;
  /** Explain the cost: `DispatchActions.explainCost`. */
  explainCost(id: string): Promise<ExplainCostResult>;
  /** View output on one of the investigated transcripts, at a 1-based turn inside that file. */
  openTranscript(issue: Issue, session: string, turn: number): Promise<void>;
  report(message: string): void;
}

/** What a panel's render merges into its state for the Why section. */
export interface WhyState {
  costTimelines?: WhyReads['costTimelines'];
  firstCommitAt?: string;
  explanation: ExplanationView;
}

export class WhyHost {
  /** The last Explain the cost refusal for this panel's bead, until a later one launches. */
  private refusal: string | undefined;

  constructor(private readonly deps: WhyDeps | undefined) {}

  state(issue: Issue): WhyState {
    let reads: WhyReads = {};
    try {
      reads = this.deps?.reads(issue) ?? {};
    } catch {
      // A failed read is a missing one: the section says so, and nothing else on the page depends on it.
    }
    return { costTimelines: reads.costTimelines, firstCommitAt: reads.firstCommitAt, explanation: { investigation: reads.investigation, refusal: this.refusal } };
  }

  /**
   * Handles the Why section's own messages; false for any other. `fresh` re-reads the bead: the page is untrusted,
   * so a cause link names only an index, resolved here against what the store holds now.
   */
  async handle(id: string, message: { type?: unknown; index?: unknown }, fresh: () => Promise<Issue>): Promise<boolean> {
    if (message.type === 'explainCost') {
      if (!this.deps) {
        return true;
      }
      let refusal: string | undefined;
      try {
        const r = await this.deps.explainCost(id);
        refusal = r.launched ? undefined : r.message;
      } catch (err) {
        refusal = err instanceof Error ? err.message : String(err);
      }
      this.refusal = refusal;
      this.deps.report(refusal === undefined ? `${id}: /explain-cost started; the explanation appears here when it is written.` : `Not launched: ${refusal}`);
      return true;
    }
    if (message.type === 'openCause') {
      if (!this.deps || typeof message.index !== 'number' || !Number.isInteger(message.index)) {
        return true;
      }
      const issue = await fresh();
      const read = costExplanationOf(issue);
      const cause = read.kind === 'present' ? read.explanation.causes[message.index] : undefined;
      const at = cause && read.kind === 'present' ? locateTurn(read.explanation.rowsCovered, cause.turnRange[0]) : undefined;
      if (!at) {
        this.deps.report(`Not opened: ${id}'s explanation no longer has that cause.`);
        return true;
      }
      await this.deps.openTranscript(issue, at.session, at.turn);
      return true;
    }
    return false;
  }
}
