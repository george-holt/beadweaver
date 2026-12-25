/**
 * The host side of the Why section (bw-uzkw.4), shared by the bead panel and the decision screen: what each render
 * reads beyond the bead itself, and the two messages the section's page script posts (`explainCost`, `openCause`).
 * No `vscode` import: the extension supplies the ports.
 */

import { Issue } from '../backend/types';
import type { CapacityReading } from '../dispatch/capacity';
import { beadRunsOf, CapacityCost, capacityCostOf, usesPlanCapacity } from '../dispatch/capacityCost';
import { costExplanationOf, locateTurn, WhyReads } from '../dispatch/costExplanation';
import { KeptRateStore, resolveCapacityCost } from '../dispatch/keptRate';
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
  /** The capacity reading history (bw-hjrn.8); undefined when none is kept (a demo source). With `listIssues`, a plan-only Bill's shares are learned from it (bw-stxq.2). */
  readings?(): readonly CapacityReading[] | undefined;
  /** Every bead, closed ones included: the other side of the shares (the beads with a recorded run). */
  listIssues?(): Promise<readonly Issue[]>;
  /** The kept rate (bw-erbt): used when the readings give none, and updated when they do. Absent: no kept rate. */
  keptRate?: KeptRateStore;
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
  /** Explain the cost was pressed on this panel (bw-xjhp.4): the decision page shows its Why section from then on. */
  private asked = false;

  constructor(private readonly deps: WhyDeps | undefined) {}

  /**
   * What a token costs in the week and the 5-hour window, for a plan-only Bill: learned from the recent readings, with
   * the kept rate (keptRate.ts, bw-erbt) standing in for a period they give none. Undefined only when no kept-rate store
   * is wired and the readings cannot be read, which the Bill shows as "calibrating". A caller that reads every bead
   * itself passes `everyBead` (bw-hqqs), so one render reads the list once.
   */
  async capacityCost(issue: Issue, everyBead?: () => Promise<readonly Issue[]>): Promise<CapacityCost | undefined> {
    if (!usesPlanCapacity(issue) || !this.deps) {
      return undefined;
    }
    let learned: CapacityCost | undefined;
    try {
      const readings = this.deps.readings?.();
      const list = everyBead ?? this.deps.listIssues?.bind(this.deps);
      learned = readings && list ? capacityCostOf(readings, beadRunsOf(await list())) : undefined;
    } catch {
      learned = undefined;
    }
    return this.deps.keptRate ? resolveCapacityCost(learned, this.deps.keptRate) : learned;
  }

  /** The kept capacity readings, for the Bill's extra usage row (bw-stxq.4); undefined when none are kept. */
  readings(): readonly CapacityReading[] | undefined {
    try {
      return this.deps?.readings?.();
    } catch {
      return undefined;
    }
  }

  state(issue: Issue): WhyState {
    let reads: WhyReads = {};
    try {
      reads = this.deps?.reads(issue) ?? {};
    } catch {
      // A failed read is a missing one: the section says so, and nothing else on the page depends on it.
    }
    return { costTimelines: reads.costTimelines, firstCommitAt: reads.firstCommitAt, explanation: { investigation: reads.investigation, refusal: this.refusal, asked: this.asked } };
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
      this.asked = true;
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
