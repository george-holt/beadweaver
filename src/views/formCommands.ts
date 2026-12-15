import type { FormLatency } from '../metrics/formLatency';
import type { PendingAsk } from '../dispatch/permissionBroker';
import { idOf } from './dispatchCommands';

/**
 * The two form-opening commands that are timed (bw-pjwd.4, docs/design/action-latency.md "Forms"): `beadweaver.openBead`
 * and `beadweaver.answerAsk`. (`beadweaver.mergeReviewBead` is timed in dispatchCommands.ts, where its pick lives.)
 * The clock starts when the handler is invoked; a form already open is only focused, so nothing renders and nothing is
 * timed. These handlers hold no `vscode` state of their own, so a test drives them with fakes.
 */

export const ASK_GONE = 'That session is no longer waiting for an answer.';

export interface OpenBeadDeps {
  latency: FormLatency;
  /** True when a tab for the bead is already open. */
  isOpen(id: string): boolean;
  open(id: string): unknown;
}

export function openBeadCommand(deps: OpenBeadDeps): (arg?: Parameters<typeof idOf>[0]) => void {
  return (arg) => {
    const id = idOf(arg);
    if (id) {
      if (!deps.isOpen(id)) {
        deps.latency.begin('beadweaver.openBead', 'bead', 'bead', id);
      }
      deps.open(id);
    }
  };
}

export interface OpenSetupDeps {
  latency: FormLatency;
  /** True when the setup tab is already open: it is only focused, so nothing is timed. */
  isOpen(): boolean;
  /** Shows the setup tab (without waiting for git); false when there is no folder to set up. */
  open(): boolean;
}

/** `beadweaver.chooseSetup` (bw-whwv): timed from the command to the setup page being drawn, like the other forms. */
export function openSetupCommand(deps: OpenSetupDeps): () => void {
  return () => {
    const sample = deps.isOpen() ? undefined : deps.latency.begin('beadweaver.chooseSetup', 'setup', 'setup', 'setup');
    if (!deps.open()) {
      sample?.fail('Setup: open a folder first.');
    }
  };
}

export interface AnswerAskDeps {
  latency: FormLatency;
  /** The ask a command argument names, if it is still pending. */
  pendingAsk(a: unknown, b?: unknown): PendingAsk | undefined;
  /** True when the ask's form is already open. */
  isOpen(ask: PendingAsk): boolean;
  /** Opens the form and resolves once it is answered or closed. */
  respond(ask: PendingAsk): Promise<void>;
  /** Shows the "no longer waiting" message. */
  gone(message: string): void;
}

export function answerAskCommand(deps: AnswerAskDeps): (a?: unknown, b?: unknown) => Promise<void> {
  return async (a, b) => {
    const ask = deps.pendingAsk(a, b);
    if (!ask) {
      const beadId = typeof a === 'string' ? a : (a as { id?: unknown } | undefined)?.id;
      deps.gone(ASK_GONE);
      if (typeof beadId === 'string') {
        deps.latency.refused('beadweaver.answerAsk', 'askForm', beadId, ASK_GONE);
      }
      return;
    }
    const sample = deps.isOpen(ask) ? undefined : deps.latency.begin('beadweaver.answerAsk', 'askForm', 'ask', ask.beadId);
    try {
      await deps.respond(ask);
    } catch (err) {
      sample?.fail(err instanceof Error ? err.message : String(err), err);
      throw err;
    }
  };
}
