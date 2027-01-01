/**
 * Every bead action is timed (bw-pjwd.8, docs/design/action-latency.md "Every verb"): each `ACTION_CATALOGUE` command
 * (src/views/actionCatalogue.ts) has a latency definition here, or is on `LATENCY_EXEMPT` with the reason it has none.
 * `latencyGaps()` is the parity check: a verb with neither fails `catalogue latency parity` in the test suite, so a new
 * verb cannot go unmeasured.
 *
 * A definition says: the budget class (`local form`, `bd write`, or `external` -- opens an editor or terminal, no
 * budget until measured), the views expected to show the result, whether the verb has a completed mark (Merge ->
 * Merged, Verify now -> its result), and, for the verbs bw-pjwd.4/.5 already time with their own recorder, which
 * (`timedBy`), so they are not sampled twice.
 *
 * A verb without its own recorder is timed here generically: the clock starts when the command is invoked with its bead
 * (a palette pick's own wait is the human's, so a verb that needs an id and is given none is not timed), and the
 * action's `command` view arrives when the handler returns (`external`: the editor or terminal opened; otherwise the
 * write came back, labelled `proxy` because no view's paint is observed). A throw, or a failure the handler showed
 * (`failed()`), ends the sample `failed`. Merge and Verify now are held open for their completed mark: the bead's
 * pending mark resolving, which the model refresh does once it shows the result. Nothing here asks a view to paint.
 * No `vscode` import.
 */

import type { ActionLatency, ActionSample } from './actionLatency';

export type LatencyClass = 'local form' | 'bd write' | 'external' | 'long running';

export interface LatencyDefinition {
  class: LatencyClass;
  /** The views expected to show the result (documentation of what a view-level sample would wait on). */
  views: readonly string[];
  /** The verb has a completed mark, a result after the write came back (Merge -> Merged, Verify now -> its result). */
  completed?: 'merge' | 'verify';
  /** Already timed by its own recorder: `form` (formLatency.ts, bw-pjwd.4) or `state` (stateLatency.ts, bw-pjwd.5). */
  timedBy?: 'form' | 'state';
}

const SIDEBAR_AND_PANEL = ['activeBeads', 'epics', 'strip', 'dispatch'] as const;
const write = (extra: Partial<LatencyDefinition> = {}): LatencyDefinition => ({ class: 'bd write', views: SIDEBAR_AND_PANEL, ...extra });
const external = (): LatencyDefinition => ({ class: 'external', views: ['editor'] });
/** The handler returns when the work does (Verify now runs the checks: seconds to an hour), so no click budget fits it (bw-egej.10). */
const longRunning = (extra: Partial<LatencyDefinition> = {}): LatencyDefinition => ({ class: 'long running', views: SIDEBAR_AND_PANEL, ...extra });
const form = (views: readonly string[], timedBy?: 'form'): LatencyDefinition => ({ class: 'local form', views, ...(timedBy ? { timedBy } : {}) });

/** By command. A command here is timed; one on `LATENCY_EXEMPT` is not; every catalogue command is in exactly one. */
export const LATENCY_DEFINITIONS: Readonly<Record<string, LatencyDefinition>> = {
  // Timed by their own recorders (bw-pjwd.4 forms, bw-pjwd.5 state actions).
  'beadweaver.launchBead': write({ timedBy: 'state' }),
  'beadweaver.holdBead': write({ timedBy: 'state' }),
  'beadweaver.releaseHoldBead': write({ timedBy: 'state' }),
  'beadweaver.mergeReviewBead': form(['decision'], 'form'),
  'beadweaver.viewDecisionBead': form(['decision'], 'form'),
  'beadweaver.openBead': form(['bead'], 'form'),
  'beadweaver.answerAsk': form(['askForm'], 'form'),

  // bd writes and session actions: the sidebar trees, the strip and the Dispatch panel.
  'beadweaver.startSessionBead': write({ timedBy: 'state' }),
  'beadweaver.stopBead': write(),
  'beadweaver.relaunchBead': write(),
  'beadweaver.setAsideBead': write(),
  'beadweaver.verifyNowBead': longRunning({ completed: 'verify' }),
  'beadweaver.mergeBead': write({ completed: 'merge' }),
  'beadweaver.denyAsk': write(),
  // bw-jxpx: Move Epic Up / Down write one stack rank through bd.
  'beadweaver.moveEpicUp': write(),
  'beadweaver.moveEpicDown': write(),
  'beadweaver.resolveLabelConflict': write(),
  'beadweaver.confirmMergedUnverifiedBead': write(),
  'beadweaver.confirmAlreadyMergedBead': write(),
  'beadweaver.dismissRunawayBead': write(),
  'beadweaver.approveLaunchBead': write(),
  'beadweaver.reviewDoneBead': write(),
  'beadweaver.reviewDidntWorkBead': write(),
  'beadweaver.retryCleanup': write(),
  'beadweaver.deleteOriginBranchAnyway': write(),
  'beadweaver.forgetCleanup': write(),
  'beadweaver.revertBead': write(),
  'beadweaver.setEpicPriority': write(),
  'beadweaver.sortByScore': write(),
  'beadweaver.fileGuardFrictionBeads': write({ views: ['activeBeads'] }),
  'beadweaver.capacityAskContinue': write({ views: ['activeBeads', 'strip'] }),
  'beadweaver.capacityAskContinueOne': write({ views: ['activeBeads', 'strip'] }),
  'beadweaver.capacityAskHold': write({ views: ['activeBeads', 'strip'] }),
  'beadweaver.closeIssue': write({ views: ['issues', 'activeBeads', 'epics', 'dispatch'] }),
  'beadweaver.undeferIssue': write({ views: ['issues', 'activeBeads', 'epics', 'dispatch'] }),
  'beadweaver.deleteIssue': write({ views: ['issues', 'activeBeads', 'epics', 'dispatch'] }),
  'beadweaver.reopenIssue': write({ views: ['issues', 'activeBeads', 'epics', 'dispatch'] }),

  // Local forms and view changes: nothing is written.
  'beadweaver.startEpic': form(['slingPreview']),
  'beadweaver.closeoutReview': form(['closeout']),
  'beadweaver.editBead': form(['bead']),
  'beadweaver.newChildBead': form(['bead']),
  'beadweaver.createIssue': form(['bead']),
  'beadweaver.peekBead': form(['dispatch']),
  'beadweaver.spotlightEpic': form(['dispatch']),
  'beadweaver.spotlightState': form(['dispatch']),

  // External: arrival is the editor or terminal opened. No budget until measured.
  'beadweaver.showSessionBead': external(),
  'beadweaver.hideSessionBead': external(),
  'beadweaver.viewOutputBead': external(),
  'beadweaver.diffBead': external(),
  'beadweaver.viewSessionLog': external(),
  'beadweaver.viewVerifyLog': external(),
  'beadweaver.showGuardFrictionReport': external(),
  // bw-tcqa: a Checks row's log opens in an editor tab. Run without a row it first asks which check, so that sample
  // includes the user's pick; external carries no budget, so it never reads as slow.
  'beadweaver.openRunLog': external(),
};

/** A catalogue command that is not timed, and why. The reason must be non-empty (checked by `latencyGaps`). */
export interface LatencyExemption {
  command: string;
  reason: string;
}

export const LATENCY_EXEMPT: readonly LatencyExemption[] = [
  { command: 'beadweaver.copyBeadId', reason: 'writes the id to the clipboard and shows a status-bar message; no view changes, so there is no result on screen to wait for' },
  { command: 'beadweaver.copySessionId', reason: 'writes the session id to the clipboard and shows a status-bar message; no view changes, so there is no result on screen to wait for' },
  { command: 'beadweaver.toggleRankingMode', reason: 'flips a client-side display preference the sidebar redraws synchronously; it writes nothing and waits on nothing' },
  { command: 'beadweaver.syncWithOrigin', reason: 'a background git fetch of the integration ref against origin: its duration is the network\'s and it has no view to arrive at; it reports through its own output' },
  { command: 'beadweaver.updateMain', reason: 'a git fast-forward of the human\'s main against the integration ref: its duration is git\'s and it has no view to arrive at; it reports through its own output' },
  { command: 'beadweaver.backupStore', reason: 'a quick pick then a push whose duration is Dolt\'s and the destination\'s; it has no view to arrive at and reports through its own message' },
  { command: 'beadweaver.compactStore', reason: 'a store compaction the user confirms in a dialog: its duration is bd\'s and Dolt\'s (minutes on a large store) and it has no view to arrive at; it reports through its own message' },
  { command: 'beadweaver.restoreStore', reason: 'a store restore the user confirms in a dialog: its duration is bd\'s and Dolt\'s and it has no view to arrive at; it reports through its own message' },
  { command: 'beadweaver.undoRestoreStore', reason: 'a store restore the user confirms in a dialog: its duration is bd\'s and Dolt\'s and it has no view to arrive at; it reports through its own message' },
];

/** A timed message of the decision screen: the sample's action name and its definition. */
export interface MessageLatency extends LatencyDefinition {
  action: string;
}

const message = (action: string, def: LatencyDefinition): MessageLatency => ({ ...def, action });

/**
 * The decision screen's buttons call the actions directly, never through a command, so they are defined here by the
 * message the page posts (bw-pupa). A button that does what a command does records under the command's name.
 */
export const DECISION_LATENCY: Readonly<Record<string, MessageLatency>> = {
  merge: message('beadweaver.mergeBead', write({ completed: 'merge' })),
  setAside: message('beadweaver.setAsideBead', write()),
  showSession: message('beadweaver.showSessionBead', external()),
  reject: message('beadweaver.decision.reject', write()),
  acceptAndDefer: message('beadweaver.decision.acceptAndDefer', write()),
  decisionPick: message('beadweaver.decision.pick', external()),
  decisionDiscuss: message('beadweaver.decision.discuss', external()),
};

/** A decision screen message that is not timed, and why (`command` is the message type). */
export const DECISION_LATENCY_EXEMPT: readonly LatencyExemption[] = [
  { command: 'pageState', reason: 'the page reporting what the user typed; not an action' },
  { command: 'reload', reason: 'redraws the page already open; no bead action' },
  { command: 'explainCost', reason: 'asks for an investigation session; the explanation arrives from that session, not from this click' },
  { command: 'openCause', reason: 'opens what a cost cause cites, for reading; changes no bead' },
  { command: 'openFile', reason: 'opens a file or its diff for reading; changes no bead' },
  { command: 'openRunLog', reason: 'opens a run log for reading; changes no bead' },
  { command: 'revealPath', reason: 'reveals an evidence path; changes no bead' },
  { command: 'copyPath', reason: 'writes a path to the clipboard; no view changes, so there is no result to wait for' },
  { command: 'decisionDetail', reason: 'records an event when the detail is opened; the page has already opened it' },
  { command: 'watched', reason: 'the page reporting that a clip played to its end; it has already marked it' },
];

/** The bead form's writes (bw-pupa); delete records under the command that does the same. */
export const BEAD_PANEL_LATENCY: Readonly<Record<string, MessageLatency>> = {
  save: message('beadweaver.beadForm.save', write()),
  addComment: message('beadweaver.beadForm.addComment', write()),
  delete: message('beadweaver.deleteIssue', write()),
};

export const BEAD_PANEL_LATENCY_EXEMPT: readonly LatencyExemption[] = [
  { command: 'confirmResult', reason: 'the user answering a confirm; the action it belongs to is already being timed' },
  { command: 'editing', reason: 'the page reporting unsaved edits; not an action' },
  { command: 'renderAnswer', reason: 'the page answering whether it may be redrawn; not an action' },
  { command: 'reload', reason: 'redraws the page already open; no bead action' },
  { command: 'explainCost', reason: 'asks for an investigation session; the explanation arrives from that session, not from this click' },
  { command: 'openCause', reason: 'opens what a cost cause cites, for reading; changes no bead' },
  { command: 'openRunLog', reason: 'opens a run log for reading; changes no bead' },
  { command: 'editBeadGates', reason: 'a sequence of prompts to the user; its duration is mostly the user answering them' },
  { command: 'copyId', reason: 'copies the bead id to the clipboard; changes no bead' },
  { command: 'openDecision', reason: 'opens the Merge screen, which times its own opening' },
  { command: 'showSession', reason: 'brings the session forward; changes no bead' },
  { command: 'openFile', reason: 'opens a file or a diff for reading; changes no bead' },
  { command: 'revealPath', reason: 'shows a path in the file manager; changes no bead' },
  { command: 'copyPath', reason: 'copies a path to the clipboard; changes no bead' },
  { command: 'lookupBeads', reason: 'reads the bead list for the Epic and dependency fields; changes no bead' },
];

/** The ask form's one message: the answer handed to the session, after any follow-up bead a Scope ask creates. */
export const ASK_FORM_LATENCY: Readonly<Record<string, MessageLatency>> = {
  submit: message('beadweaver.askForm.submit', write()),
};

export const ASK_FORM_LATENCY_EXEMPT: readonly LatencyExemption[] = [];

/** `latencyGaps` over a webview's message types. */
export function messageLatencyGaps(
  messages: readonly string[],
  definitions: Readonly<Record<string, MessageLatency>>,
  exempt: readonly LatencyExemption[],
): string[] {
  return latencyGaps(
    messages.map((command) => ({ command })),
    definitions,
    exempt,
  );
}

/** The catalogue commands that are neither defined nor exempt (or exempt without a reason): the parity test's failures. */
export function latencyGaps(
  catalogue: readonly { command: string }[],
  definitions: Readonly<Record<string, LatencyDefinition>> = LATENCY_DEFINITIONS,
  exempt: readonly LatencyExemption[] = LATENCY_EXEMPT,
): string[] {
  const gaps: string[] = [];
  for (const { command } of catalogue) {
    const ex = exempt.find((e) => e.command === command);
    const defined = definitions[command] !== undefined;
    if (defined && ex) {
      gaps.push(`${command}: both defined and exempt`);
    } else if (!defined && !ex) {
      gaps.push(`${command}: no latency definition and not on LATENCY_EXEMPT`);
    } else if (ex && ex.reason.trim() === '') {
      gaps.push(`${command}: exempt without a reason`);
    }
  }
  return gaps;
}

/** What the `command` view of a generic sample reports it shows once the handler has returned. */
const ACK = 'returned';
const VIEW = 'command';

/** The pending-action kind a completed-mark verb waits to see resolved. */
const COMPLETED_PENDING = { merge: 'merge', verify: 'verify' } as const;

/** `arg` as a bead id: a bare id, a tree node or webview row (`id`), an Issues node (`issue.id`), or an ask row (`ask.beadId`). */
export function beadIdOfArg(arg: unknown): string | undefined {
  if (typeof arg === 'string') {
    return arg;
  }
  const a = arg as { id?: unknown; issue?: { id?: unknown }; ask?: { beadId?: unknown } } | undefined | null;
  const id = a?.id ?? a?.issue?.id ?? a?.ask?.beadId;
  return typeof id === 'string' ? id : undefined;
}

/** What a timed action may do to its own sample: `ActionSample`'s `restart`, `discard` and `fail`. */
export type ActionClock = Pick<ActionSample, 'restart' | 'discard' | 'fail'>;

interface OpenGeneric {
  command: string;
  beadId?: string;
  sample: ActionSample;
  /** The handler has returned; only the completed mark is outstanding. */
  returned: boolean;
  completed?: 'merge' | 'verify';
}

export class CatalogueLatency {
  private readonly open = new Set<OpenGeneric>();

  /** `pending`: the pending-action kind a bead's row shows now ('merge', 'verify', ...), if any. */
  constructor(
    private readonly latency: ActionLatency,
    private readonly pending: (beadId: string) => string | undefined = () => undefined,
    private readonly definitions: Readonly<Record<string, LatencyDefinition>> = LATENCY_DEFINITIONS,
    /** Commands that take no bead id (a project-level verb, a header control): timed without one. */
    private readonly withoutId: ReadonlySet<string> = new Set(),
  ) {}

  /** `fn`, timed as `command`; `fn` itself when `command` has no generic timing (its own recorder, or exempt). */
  wrap<A extends unknown[], R>(command: string, fn: (...args: A) => R): (...args: A) => R | Promise<Awaited<R>> {
    const def = this.definitions[command];
    if (!def || def.timedBy) {
      return fn;
    }
    return (...args: A) => {
      const beadId = beadIdOfArg(args[0]);
      if (beadId === undefined && !this.withoutId.has(command)) {
        return fn(...args);
      }
      return this.time(command, def, beadId, () => fn(...args));
    };
  }

  /** Runs `fn` now, timed as `action`. */
  time<R>(action: string, def: LatencyDefinition, beadId: string | undefined, fn: (clock: ActionClock) => R): Promise<Awaited<R>> {
    const entry = this.begin(action, def, beadId);
    let result: R;
    try {
      result = entry.sample.run(() => fn(entry.sample));
    } catch (err) {
      this.fail(entry, err);
      throw err;
    }
    return Promise.resolve(result).then(
      (value) => {
        this.returned(entry);
        return value as Awaited<R>;
      },
      (err: unknown) => {
        this.fail(entry, err);
        throw err;
      },
    );
  }

  /** The handler showed a failure for `beadId`'s action: its open generic sample ends `failed`. */
  failed(beadId: string, reason: string): void {
    for (const e of [...this.open]) {
      if (e.beadId === beadId && !e.returned) {
        e.sample.fail(reason);
      }
    }
    this.prune();
  }

  /** A model refresh has been read: a returned Merge or Verify now whose pending mark has resolved has its result. */
  snapshot(): void {
    for (const e of [...this.open]) {
      this.settle(e);
    }
    this.prune();
  }

  get openCount(): number {
    this.prune();
    return this.open.size;
  }

  private begin(command: string, def: LatencyDefinition, beadId: string | undefined): OpenGeneric {
    const sample = this.latency.begin({
      action: command,
      beadId,
      class: def.class,
      ...(def.completed ? { awaitCompleted: true } : {}),
      views: [{ view: VIEW, ...(def.class === 'external' ? {} : { proxy: true }), expect: [{ tag: 'confirmed', matches: (c) => c === ACK }] }],
    });
    this.prune();
    const entry: OpenGeneric = { command, beadId, sample, returned: false, completed: def.completed };
    this.open.add(entry);
    return entry;
  }

  private returned(entry: OpenGeneric): void {
    entry.returned = true;
    entry.sample.painted(VIEW, ACK);
    this.settle(entry);
    this.prune();
  }

  private fail(entry: OpenGeneric, err: unknown): void {
    entry.sample.fail(err instanceof Error ? err.message : String(err), err);
    this.prune();
  }

  private settle(entry: OpenGeneric): void {
    if (!entry.completed || !entry.returned || entry.beadId === undefined || !entry.sample.open) {
      return;
    }
    if (this.pending(entry.beadId) !== COMPLETED_PENDING[entry.completed]) {
      entry.sample.completed();
    }
  }

  private prune(): void {
    for (const e of [...this.open]) {
      if (!e.sample.open) {
        this.open.delete(e);
      }
    }
  }
}

let active: CatalogueLatency | undefined;

/** `activate` wires the one recorder; a test wires its own. Pass `undefined` to turn it off. */
export function setCatalogueLatency(c: CatalogueLatency | undefined): void {
  active = c;
}

/** For a command registration: `fn`, timed when a recorder is wired and the command has a definition. Resolved on each call, so it can be wrapped before activation wires the recorder. */
export function timedCommand<A extends unknown[], R>(command: string, fn: (...args: A) => R): (...args: A) => R | Promise<Awaited<R>> {
  return (...args: A) => (active ? active.wrap(command, fn)(...args) : fn(...args));
}

/** For a webview message with a definition: `fn`, timed when a recorder is wired. */
export function timedMessage<R>(def: MessageLatency, beadId: string | undefined, fn: (clock: ActionClock) => Promise<R>): Promise<R> {
  return active ? active.time(def.action, def, beadId, fn) : fn({ restart: () => undefined, discard: () => undefined, fail: () => undefined });
}

/** For a command's failure path: it showed `reason` for `beadId`. */
export function reportCommandFailure(beadId: string, reason: string): void {
  active?.failed(beadId, reason);
}
