import { Issue } from '../backend/types';
import { costExplanationOf } from '../dispatch/costExplanation';
import { CostTimelineResult } from '../dispatch/costTimeline';
import { esc } from './html';
import { usd } from './money';

/** What the host read for the explanation half of the Why section (bw-uzkw.4); both optional, both from outside the bead. */
export interface ExplanationView {
  /** The investigation's own transcript, read like any session's (`readCostTimeline`); undefined when it was not found. */
  investigation?: CostTimelineResult;
  /** Why the last Explain the cost was refused, shown on the "no explanation" line instead of the plain wording. */
  refusal?: string;
  /** The user pressed Explain the cost on this page (bw-xjhp.4): the decision page shows its Why section from then on. */
  asked?: boolean;
}

/** The small Explain the cost control on a Costs heading (bw-xjhp.4); the page script wires `#btn-explain-cost`. */
export function explainButton(buttonClass = 'btn-secondary'): string {
  return `<button type="button" id="btn-explain-cost" class="${buttonClass}" title="Launch an investigation session (/explain-cost) on this bead">Explain the cost</button>`;
}

function investigationCost(t: CostTimelineResult | undefined): string {
  if (t === undefined) {
    return 'Investigation cost: its transcript was not found';
  }
  if (t.kind === 'unreadable') {
    return `Investigation cost: cannot read its transcript version ${t.version}`;
  }
  const reported = t.aggregates.reportedTotalUsd;
  return `Investigation cost: ${usd(reported ?? t.aggregates.reconstructedTotalUsd)} (list-price estimate${reported === undefined ? ', reconstructed from calls' : ''})`;
}

/**
 * The judgment half of the Why section (bw-uzkw.4, docs/design/dispatch-views.md#why-section), shared by the bead
 * panel and the decision screen. With a well-formed `cost_explanation` it leads the section: the "opinion" label, the
 * text, one View output link per cause at its cited turns, and what the investigation itself cost. Without one -- or
 * with one the writer's own rules would reject, or after a refused launch -- one "No explanation" line and the
 * Explain the cost button. Either way the numbers that follow are untouched. `buttonClass` follows the host page's
 * own token convention (the bead panel's `btn btn-secondary`, the decision screen's bare `btn-secondary`).
 */
export function explanationBlock(issue: Issue, view: ExplanationView = {}, buttonClass = 'btn-secondary', withButton = true): string {
  const read = costExplanationOf(issue);
  if (read.kind !== 'present') {
    const line = view.refusal
      ? `No explanation: ${view.refusal}`
      : read.kind === 'malformed'
        ? 'No explanation: the recorded cost_explanation could not be read.'
        : 'No explanation yet.';
    const none = `<p class="muted explain-none">${esc(line)}</p>`;
    return withButton ? `${none}\n<p><button type="button" id="btn-explain-cost" class="${buttonClass}" title="Launch an investigation session (/explain-cost) on this bead">Explain the cost</button></p>` : none;
  }
  const e = read.explanation;
  const causes = e.causes
    .map((c, i) => {
      const [a, b] = c.turnRange;
      const turns = a === b ? `turn ${a}` : `turns ${a}-${b}`;
      return `<li>${esc(c.summary)} <span class="muted">(${esc(turns)}, ${esc(String(c.toolCalls))} tool calls, ${esc(c.tokens.toLocaleString())} tokens, ~${esc(usd(c.usdEstimate))})</span> <a href="#" class="explain-cause" data-cause="${i}">View output at ${esc(turns)}</a></li>`;
    })
    .join('');
  return [
    `<h3>Explanation <span class="badge" title="An investigation session's judgment, with citations; it changes no number">opinion</span></h3>`,
    `<p>${esc(e.text)}</p>`,
    `<ul>${causes}</ul>`,
    `<p class="muted">${esc(investigationCost(view.investigation))}. Written ${esc(e.writtenAt)} by session ${esc(e.sessionId)}.</p>`,
  ].join('\n');
}

/** Page-script wiring for {@link explanationBlock} (nonce-tagged by the host page): the button and the cause links post, nothing else. */
export const EXPLAIN_SCRIPT = `
for (const id of ['btn-explain-cost', 'btn-explain-outlier']) { document.getElementById(id)?.addEventListener('click', (ev) => { ev.currentTarget.disabled = true; vscode.postMessage({ type: 'explainCost' }); }); }
document.querySelectorAll('.explain-cause').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); vscode.postMessage({ type: 'openCause', index: Number(a.getAttribute('data-cause')) }); }));
`;
