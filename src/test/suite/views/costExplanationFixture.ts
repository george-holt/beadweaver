import { ExplainCostResult } from '../../../dispatch/launcher';
import { WhyDeps } from '../../../views/whyHost';

/** A fake of the Why section's host ports (bw-uzkw.4): records each launch and transcript open, answers `result`. */
export function fakeWhy(result: ExplainCostResult = { launched: true }) {
  const calls: string[] = [];
  const reports: string[] = [];
  const why: WhyDeps = {
    reads: () => ({}),
    explainCost: async (id) => {
      calls.push(`explainCost ${id}`);
      return result;
    },
    openTranscript: async (i, session, turn) => void calls.push(`open ${i.id} ${session} ${turn}`),
    report: (m) => void reports.push(m),
  };
  return { why, calls, reports };
}

/** A well-formed `cost_explanation` as `kit/scripts/explain-cost-write.js` writes it (bw-uzkw.4 tests): two transcripts, 8 + 2 turns. */
export const EXPLANATION = {
  text: 'Most of the spend was a wrong hypothesis about the <cache> layer.',
  causes: [
    { summary: 'Chased the cache layer', turn_range: [2, 5], tool_calls: 6, tokens: 12000, usd_estimate: 0.42 },
    { summary: 'Reran tests without reading the failure', turn_range: [9, 10], tool_calls: 2, tokens: 3000, usd_estimate: 0.1 },
  ],
  session_id: 'inv-session',
  written_at: '2026-10-21T12:00:00.000Z',
  rows_covered: [
    { session: 'sess-a', rows: 8 },
    { session: 'sess-b', rows: 2 },
  ],
};
