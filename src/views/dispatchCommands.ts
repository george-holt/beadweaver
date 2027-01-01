import * as vscode from 'vscode';
import { BatchSlingResult, DEFER_UNTIL, DispatchActions, SetAsideChoice, UnmarkedCriterion } from '../dispatch/actions';
import type { RerunChoice, RerunPlan } from '../dispatch/rerunFailed';
import { recordedCount } from '../dispatch/recordingWatch';
import {
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_NEEDS_INPUT,
} from '../dispatch/conventions';
import type { AgentSlingOutcome } from '../dispatch/agentSling';
import { slingEpicSummary } from '../dispatch/epicSling';
import { offersVerificationSetup, SET_UP_VERIFICATION } from '../dispatch/verificationSetup';
import { PendingActionKind, PendingActions, sortScopeKey } from '../dispatch/pendingActions';
import { toggledRankSetting, withProjectRankMode } from '../dispatch/preferences';
import { isStealth } from '../backend/stealth';
import { beadweaverHome, projectName, readProjectSettings, writeProjectValue } from '../settings/projectSettings';
import { DispatchStore } from '../dispatch/store';
import { moveNeighbours } from '../dispatch/model/epicReorder';
import type { HideSessionResult, ShowSessionResult } from '../dispatch/launcher';
import { sessionFor, spotlightFor, staleReason } from './beadMenuActions';
import { describeArg, logVerb, registerLoggedCommand, VerbLog } from './verbLog';
import { resolveBead } from './beadMentions';
import type { SpotlightRequest } from './dispatchPanelModel';
import { describeFailure } from './failureToast';
import { pickBead } from './showBeadPicker';
import { CandidateKind, commandCandidates, pickItem, showBeadPickItems } from './dispatchTreeModel';
import { SHOW_SESSION_ACTION } from './needsYouModel';
import type { FormLatency } from '../metrics/formLatency';
import { reportCommandFailure, timedCommand } from '../metrics/catalogueLatency';
import type { StateAction, StateLatency, StateSample } from '../metrics/stateLatency';
import { DecisionPanel } from './decisionPanel';

export interface CommandDeps {
  store: DispatchStore;
  /** Opt-in verb log (bw-estf, `beadweaver.log.verbs`): why a verb did or did not fall through to a picker. Optional; absent is off. */
  verbLog?: VerbLog;
  /** The Active Beads row focused within a short window (bw-xcza): a tree verb whose arg arrived `undefined` acts on it instead of showing a picker. */
  recentFocus?: () => string | undefined;
  /** Which surface sent the verb (bw-ysaa, `VerbSurface.describe`), written on every verb-log line so a fallthrough names its source. */
  surface?: () => string;
  actions: DispatchActions;
  /** Open the Dispatch graph scrolled to `id`'s card, which is already selected (`showBead`); Peek stays closed. */
  showOnGraph(id: string): void;
  /** Select `id` in whichever tree shows it; false when neither does. */
  reveal(id: string): Promise<boolean>;
  /** Expand and select `id` in the Epics tree; false when it does not show it. */
  revealEpic(id: string): Promise<boolean>;
  refresh(): void;
  /** Show the diff of the branch `id` records now, if a fresh read still shows it ready to merge (`diffBead`). */
  openDiff(id: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Open text for reading (long failure messages). */
  showReview(text: string): Promise<void>;
  /** Open or focus the decision screen for `id` (bw-btfj): `mergeReviewBead` (Merge…) and `openDecisionBead` (the Failed/Stuck Needs-you row) both go through this. */
  openDecision(id: string): void;
  /** Times opening a form from its command (bw-pjwd.4); optional so a fixture exercising none of this need not supply it. */
  latency?: FormLatency;
  /** Sling, Hold and Release hold are timed to every view showing the new state (bw-pjwd.5). */
  stateLatency?: StateLatency;
  /** Open the read-only output view of a session's transcript (`viewOutputBead`). */
  openOutput(id: string, session: string, cwd: string): Promise<void>;
  /** Put `text` on the clipboard (`copyBeadId`, `copySessionId`). */
  copy(text: string): Thenable<void>;
  /** The clipboard's text; read only when Go to bead opens its picker (`showBead`, bw-reme.10). */
  readClipboard(): Thenable<string>;
  /** Open the Dispatch graph with Peek on `id`, which is already selected (`peekBead`). */
  peek(id: string): void;
  /** Open the Dispatch graph with this spotlight (`spotlightEpic`, `spotlightState`). */
  spotlight(request: SpotlightRequest): void;
  /**
   * Sling Epic…'s preview (bw-jmqz.1): shows the children in start order, the [review] count and the
   * concurrency cap before anything launches; Confirm calls `DispatchActions.slingEpic` once, Cancel
   * launches nothing (`src/views/slingPreview.ts`, its own panel, not the Dispatch webview).
   */
  openSlingPreview(epicId: string): Promise<void>;
  /** Close-out Review… (bw-msxj.2): open or focus the epic's close-out panel (`src/views/closeoutPanel.ts`). Optional so a fixture exercising none of this need not implement it. */
  openCloseout?(epicId: string): void;
  /** Pending sling (bw-xuhh): relays a sling's phase text to whichever cockpit surface is open. Optional so a fixture exercising none of this need not implement it. */
  reportSlingProgress?(id: string, phase: string): void;
  /** Pending sling (bw-xuhh): relays a sling's terminal outcome, always called once per attempt (success or failure). Optional so a fixture exercising none of this need not implement it. */
  reportSlingDone?(id: string, ok: boolean, info?: { queued?: boolean; message?: string }): void;
  /**
   * Pending actions (bw-tjvp): the shared host-side registry every command, tree and webview reads to show
   * "Slinging…"/"Merging…"/"Verifying…" the instant a command fires. Optional, defaulting to a private
   * instance, so a fixture exercising none of this (or the existing bw-xuhh tests, which predate this field)
   * need not supply one.
   */
  pending?: PendingActions;
  /**
   * Agent sling (bw-gebv): handed the Sling verb once, at registration, so the pipe a Claude Code session's
   * `scripts/dispatch/sling.js` reaches runs this very handler (same pending guard, progress and sling record).
   */
  provideAgentSling?(sling: (id: string) => Promise<AgentSlingOutcome>): void;
  /** Show session / Hide session (bw-eptd.2): the launcher's own verbs. Optional so a fixture exercising none of this need not implement it. */
  sessions?: {
    show(id: string): Promise<ShowSessionResult>;
    hide(id: string): Promise<HideSessionResult>;
  };
}

/**
 * A warning that a bead was not started (bw-thax.3). When the reason is the missing verification commands it carries the one
 * action that fixes it, a "Set up verification" button that opens the setup session; any other reason is the plain warning.
 */
export function warnNotStarted(text: string, message: string): void {
  if (!offersVerificationSetup(message)) {
    void vscode.window.showWarningMessage(text);
    return;
  }
  void vscode.window.showWarningMessage(text, SET_UP_VERIFICATION).then((picked) => (picked ? vscode.commands.executeCommand('beadweaver.setUpVerification') : undefined));
}

/**
 * Sling Epic's result report, shared by the direct path and the preview's Confirm (slingPreview.ts): a warning per bead
 * not launched or not recorded, then one summary line (`slingEpicSummary`) naming how many started now versus queued
 * behind blockers or the session cap, and which human-only children it skipped (bw-jbnb.9).
 */
export function reportSlingEpic(epicId: string, results: readonly BatchSlingResult[]): void {
  if (results.length === 0) {
    void vscode.window.showInformationMessage(`${epicId}: no open child to start`);
    return;
  }
  for (const r of results) {
    if (!r.launched && r.reason === 'human-only') {
      continue;
    } else if (!r.launched) {
      warnNotStarted(`Not started ${r.id}: ${r.message}`, r.message);
    } else if (r.recordError) {
      void vscode.window.showWarningMessage(`Started ${r.id}, but ${r.recordError}`);
    }
  }
  void vscode.window.showInformationMessage(slingEpicSummary(epicId, results));
}

/**
 * A command's bead argument: a tree node, a bare id, the `data-vscode-context` of a webview row (its `beadState` is the
 * state the page drew it in), or nothing (palette), in which case a ranked QuickPick asks.
 */
type BeadArg = string | { id: string; beadState?: string } | { issue: { id: string } } | undefined;

export const idOf = (arg: BeadArg): string | undefined => {
  if (typeof arg === 'string') {
    return arg;
  }
  const a = arg as { id?: unknown; issue?: { id?: unknown } } | undefined;
  // An Issues tree node holds its bead as `issue`.
  const id = a?.id ?? a?.issue?.id;
  return typeof id === 'string' ? id : undefined;
};

/**
 * Show Bead… (bw-twjg): select the bead, reveal it in its tree and show it on the graph, which always draws every
 * epic (bw-dmsk removed epic focus). Not the bead's record: its verbs are on the card.
 */
export async function showBeadOnGraph(
  deps: { store: Pick<DispatchStore, 'select'> } & Pick<CommandDeps, 'reveal' | 'showOnGraph'>,
  id: string,
): Promise<void> {
  deps.store.select(id);
  await deps.reveal(id);
  deps.showOnGraph(id);
}

/** Show Bead…'s choice (bw-etzv): an open epic has no card, so it is revealed in the Epics tree and the graph scrolls to its lane (bw-spbf); anything else is shown on the graph. */
export async function showBeadOrEpic(
  deps: { store: Pick<DispatchStore, 'model' | 'select'> } & Pick<CommandDeps, 'reveal' | 'revealEpic' | 'showOnGraph'>,
  id: string,
): Promise<void> {
  if (deps.store.model?.epics.some((e) => e.id === id)) {
    await deps.revealEpic(id);
    deps.showOnGraph(id);
  } else {
    await showBeadOnGraph(deps, id);
  }
}

/** The setting Toggle Ranking Mode flips. */
const RANK_KEY = 'ranking.epicMode';

/** What each command says when its QuickPick would be empty. */
export const NOTHING: Record<CandidateKind, string> = {
  sling: 'No eligible beads to start.',
  startSession: 'No eligible bead to start a session on.',
  stop: 'No bead is in session.',
  relaunch: 'No bead is session-lost.',
  verifyNow: 'No open bead to verify.',
  setAside: 'No bead is waiting on the user to set aside.',
  merge: 'No bead is waiting on the user to merge.',
  review: 'No bead is ready to merge.',
  viewDecision: 'No bead is failed or blocked.',
  viewOutput: 'No bead has a session whose output can be viewed.',
  diff: 'No bead is ready to merge.',
  show: 'No beads.',
  confirmAlreadyMerged: 'No bead waiting on a failure to confirm.',
  confirmMergedUnverified: 'No bead is merged, unverified.',
  showSession: 'No bead has a session to talk to.',
  hideSession: 'No bead has a live session to hide.',
  hold: 'No open bead to hold.',
  releaseHold: 'No bead is on hold.',
};

/** What each `dispatch-*` label means, for Resolve Label Conflict…'s quick pick (bw-yzwf.5; conventions.ts has the full story per label). */
const LABEL_CONFLICT_MEANING: Record<string, string> = {
  [LABEL_RUNNING]: 'a session is running (or its terminal is lost)',
  [LABEL_VERIFYING]: 'the session has ended; its checks are running',
  [LABEL_WAITING]: 'waiting on the user: a question, a blocked session, or a failed check (waiting_reason says which)',
  [LEGACY_LABEL_NEEDS_INPUT]: 'the session stopped to ask a question (before bw-eptd.3)',
  [LEGACY_LABEL_FAILED]: 'the session ended without finishing (before bw-eptd.3)',
  [LABEL_NEEDS_MERGE]: 'finished and verified, waiting on the user to merge',
  [LABEL_QUEUED]: 'queued, waiting for a session slot',
  [LABEL_RETRYING]: 'a check failed; the failure went back to its session',
  [LABEL_MERGING]: 'in the merge queue',
  [LABEL_CLEANUP_PENDING]: 'merged, but its worktree or branch is still there',
};

/**
 * The cockpit's commands. Each takes its bead from a tree click or, from the palette, a QuickPick
 * over the model's ranked candidates, so every one works with no webview open. Writes go through
 * `DispatchActions`; this file only asks, and reports what came back.
 */
export function registerDispatchCommands(deps: CommandDeps): vscode.Disposable[] {
  const { store, actions } = deps;

  // Opt-in verb log (bw-estf): the command being run, set synchronously by `reg` so a picker reads it before any await.
  let currentCommand = '?';
  // bw-ysaa AC3: the surface, captured with the command (before any await) so a webview tag is not expired by a picker.
  let currentSurface = 'unknown';
  const verbLine = (command: string, picker: string, arg: unknown, exit: string, resolved?: string, detail?: string, surface = currentSurface): void =>
    logVerb(deps.verbLog, () => `${command} ${picker} arg=${describeArg(arg)} exit=${exit}${detail ? ` (${detail})` : ''} resolved=${resolved ?? '-'} surface=${surface}`);

  const pick = async (arg: BeadArg, kind: CandidateKind, placeHolder: string): Promise<string | undefined> => {
    const command = currentCommand;
    const surface = currentSurface;
    const log = (exit: string, resolved?: string, detail?: string) => verbLine(command, `pick=${kind}`, arg, exit, resolved, detail, surface);
    const given = idOf(arg);
    if (given) {
      // From a webview menu: the bead may have moved on since the page was drawn.
      const drawn = typeof arg === 'object' && 'beadState' in arg ? arg.beadState : undefined;
      const why = drawn ? staleReason(given, drawn, store.model?.items.find((i) => i.id === given)?.state) : undefined;
      if (why) {
        log('stale', undefined, why);
        void vscode.window.showWarningMessage(why);
        return undefined;
      }
      log('given', given);
      return given;
    }
    const model = store.model;
    if (!model) {
      log('model-not-loaded');
      void vscode.window.showWarningMessage('Beadweaver is still reading the beads; try again in a moment.');
      return undefined;
    }
    // A context-menu verb whose row handle went stale arrives with no arg at all (bw-xcza): act on the row just focused.
    const focused = arg === undefined ? deps.recentFocus?.() : undefined;
    if (focused && model.items.some((i) => i.id === focused)) {
      log('focus-fallback', focused);
      return focused;
    }
    const candidates = commandCandidates(model, kind);
    if (candidates.length === 0) {
      log('no-candidates');
      void vscode.window.showInformationMessage(NOTHING[kind]);
      return undefined;
    }
    log('picker-shown', undefined, arg === undefined ? 'no recent row focus' : undefined);
    const chosen = await vscode.window.showQuickPick(candidates.map(pickItem), { placeHolder, matchOnDescription: true });
    log(chosen ? 'picker-chosen' : 'picker-cancelled', chosen?.id);
    return chosen?.id;
  };

  /** Show Bead…'s picker with no id given: `pick`'s candidates and the open epics (bw-etzv), plus a bead id on the clipboard (bw-reme.10). */
  const pickShowBead = async (arg?: BeadArg): Promise<string | undefined> => {
    const command = currentCommand;
    const surface = currentSurface;
    const log = (exit: string, resolved?: string) => verbLine(command, 'pickShowBead', arg, exit, resolved, undefined, surface);
    const model = store.model;
    if (!model) {
      log('model-not-loaded');
      void vscode.window.showWarningMessage('Beadweaver is still reading the beads; try again in a moment.');
      return undefined;
    }
    const items = showBeadPickItems(model);
    if (items.length === 0) {
      log('no-candidates');
      void vscode.window.showInformationMessage(NOTHING.show);
      return undefined;
    }
    log('picker-shown');
    const id = await pickBead(
      items,
      [...model.items, ...model.epics].map((i) => ({ id: i.id, title: i.title })),
      () => deps.readClipboard(),
      'Show which bead?',
    );
    log(id ? 'picker-chosen' : 'picker-cancelled', id);
    return id;
  };

  /** A QuickPick over the open epics in epic order, each showing its priority; the epic tree's node or a bare id skips it. */
  const pickEpic = async (arg: BeadArg, placeHolder: string): Promise<string | undefined> => {
    const command = currentCommand;
    const surface = currentSurface;
    const log = (exit: string, resolved?: string) => verbLine(command, 'pickEpic', arg, exit, resolved, undefined, surface);
    const given = idOf(arg);
    if (given) {
      log('given', given);
      return given;
    }
    const model = store.model;
    if (!model) {
      log('model-not-loaded');
      void vscode.window.showWarningMessage('Beadweaver is still reading the beads; try again in a moment.');
      return undefined;
    }
    if (model.epics.length === 0) {
      log('no-candidates');
      void vscode.window.showInformationMessage('No open epics.');
      return undefined;
    }
    log('picker-shown');
    const chosen = await vscode.window.showQuickPick(
      model.epics.map((e) => ({ label: e.title, description: `P${e.priority} · ${e.id}`, detail: e.capstone || undefined, id: e.id })),
      { placeHolder, matchOnDescription: true },
    );
    log(chosen ? 'picker-chosen' : 'picker-cancelled', chosen?.id);
    return chosen?.id;
  };

  /**
   * One action per bead id in flight at a time (bw-xuhh AC3, generalized by bw-tjvp): every path that calls
   * `actions.sling`/`merge`/`verifyNow` -- Sling, S on a card, Sling #1, Planner Sling N, Merge, Verify now --
   * goes through this file, so this one registry is the place to drop a duplicate before it ever reaches the
   * launcher or `DispatchActions` a second time, and the same entry is what every tree reads to show
   * "Slinging…"/"Merging…"/"Verifying…" the instant the command runs. Defence in depth for sling: the page's
   * own guard (pendingSling.ts) already made a repeat click/press a no-op; this is what still holds if some
   * other caller (a second window, a stale message, a different surface) reaches a command directly.
   */
  const pendingActions = deps.pending ?? new PendingActions();

  /** Run an action, tell the user what was refused or failed, and always re-read afterwards. `onDone`, when given, runs in the same `finally` with whatever `act` returned (or `undefined` on a throw) -- `reportSlingDone`'s hook. */
  const run = async <R extends { ok: boolean; message?: string }>(what: string, id: string, act: () => Promise<R>, onDone?: (result: R | undefined, error?: string) => void): Promise<void> => {
    let result: R | undefined;
    let errorMessage: string | undefined;
    try {
      result = await act();
      if (!result.ok) {
        reportCommandFailure(id, result.message ?? 'failed');
        warnNotStarted(`${what} ${id}: ${result.message}`, result.message ?? '');
      }
    } catch (err) {
      // VS Code cuts a long toast off with no way to read the rest (bw-rdcs.14): keep it short, open the whole message on request.
      const failure = describeFailure(what, id, (err as Error).message);
      errorMessage = failure.toast;
      reportCommandFailure(id, failure.toast);
      const items = failure.hasMore ? ['Show full message'] : [];
      void vscode.window.showErrorMessage(failure.toast, ...items).then((picked) => (picked ? deps.showReview(failure.full) : undefined));
    } finally {
      onDone?.(result, errorMessage);
      deps.refresh();
    }
  };

  /**
   * Marks `id` pending for `action` the instant the command fires (AC3), runs `act` through `run`, and clears
   * the mark on failure so the row shows the reason inline (AC4/AC6). A success is left for the next model
   * refresh to resolve (`pendingActions.resolveAgainst`, extension.ts) -- the command never clears it itself.
   * A repeat call while `id` is already pending is dropped outright (AC5).
   */
  const runPending = async <R extends { ok: boolean; message?: string }>(action: PendingActionKind, what: string, id: string, act: () => Promise<R>, started = false): Promise<void> => {
    if (!started && !pendingActions.start(id, action)) {
      return;
    }
    await run(what, id, act, (result, error) => {
      if (result?.ok !== true) {
        pendingActions.fail(id, result?.ok === false ? result.message ?? '' : error ?? '');
      }
    });
  };

  /** What a Merge verb's result means to `runPending`: the user's own Cancel at Merge anyway (bw-czcn.7) clears the mark and is not a failure. */
  const mergeOutcome = (id: string, r: Awaited<ReturnType<DispatchActions['merge']>> | Awaited<ReturnType<DispatchActions['mergeOverride']>>): { ok: boolean; message?: string } => {
    if (!r.queued && r.reason === 'cancelled') {
      pendingActions.cancel(id);
      return { ok: true };
    }
    return r.queued ? { ok: true } : { ok: false, message: r.message };
  };

  /** `run`, timed (bw-pjwd.5): the clock starts here, and ends `failed` once the failure has been shown. */
  const timedState = async (action: Exclude<StateAction, 'sling' | 'startSession'>, what: string, id: string, act: () => Promise<{ ok: boolean; message?: string }>): Promise<void> => {
    const timed: StateSample | undefined = deps.stateLatency?.begin(action, id);
    const go = () => run(what, id, act, (result, error) => timed?.finish(result?.ok === true, result?.ok === false ? result.message ?? 'failed' : error));
    await (timed ? timed.run(go) : go());
  };

  const slingResult = (r: Awaited<ReturnType<DispatchActions['slingNext']>>) => {
    if (!r.launched) {
      return { ok: false, message: r.message };
    }
    if ('recordError' in r && r.recordError) {
      void vscode.window.showWarningMessage(`Started, but ${r.recordError}`);
    }
    return { ok: true, queued: 'queued' in r && r.queued === true };
  };

  /**
   * The Sling verb for one bead (`launchBead`, and the agent sling pipe: bw-gebv). Returns what came of it, so the pipe's
   * answer carries the cockpit's own reason; the command ignores it, as the toast already told the user.
   */
  const slingBead = async (id: string, verb: 'sling' | 'startSession' = 'sling'): Promise<AgentSlingOutcome> => {
    // The clock starts before the pending mark: the trees' "Starting…" row is this sample's optimistic content.
    const timed = deps.stateLatency?.begin(verb, id);
    if (!pendingActions.start(id, 'sling')) {
      timed?.sample.abandon('already starting');
      return { ok: false, message: `${id} is already starting` };
    }
    // The pages learn it now, not at the launcher's first phase: a card menu runs this command without the page
    // having marked the bead, and the store check can take seconds on a busy host (bw-augu). An empty phase = Starting, no text.
    deps.reportSlingProgress?.(id, '');
    const notStarted = `${id} was not started`;
    let outcome: AgentSlingOutcome = { ok: false, message: notStarted };
    const progress = (phase: string) => {
      pendingActions.setPhase(id, phase);
      deps.reportSlingProgress?.(id, phase);
    };
    const go = () => run(
      verb === 'startSession' ? 'Session not started:' : 'Not started:',
      id,
      async () => slingResult(await (verb === 'startSession' ? actions.startSession(id, progress) : actions.sling(id, progress))),
      (result, error) => {
        const ok = result?.ok ?? false;
        const message = result?.ok === false ? result.message : error;
        if (!ok) {
          pendingActions.fail(id, message ?? '');
        }
        timed?.finish(ok, result?.ok === false ? result.message ?? 'not started' : error);
        deps.reportSlingDone?.(id, ok, { queued: result?.queued, message });
        outcome = ok ? { ok: true, queued: result?.queued === true } : { ok: false, message: message || notStarted };
      },
    );
    await (timed ? timed.run(go) : go());
    return outcome;
  };
  deps.provideAgentSling?.(slingBead);

  const reg = (id: string, fn: (...args: any[]) => unknown) =>
    registerLoggedCommand(
      `beadweaver.${id}`,
      timedCommand(`beadweaver.${id}`, (...args: any[]) => {
        currentCommand = `beadweaver.${id}`;
        currentSurface = deps.verbLog?.enabled() ? (deps.surface?.() ?? 'unknown') : 'unknown';
        return fn(...args);
      }),
    );
  return [
    reg('startNext', async () => {
      // The same read `actions.slingNext` itself makes, just so this layer knows which id to guard and report against.
      const id = store.model?.queue[0];
      if (id !== undefined && !pendingActions.start(id, 'sling')) {
        return;
      }
      let ok = false;
      let message: string | undefined;
      let queued: boolean | undefined;
      try {
        const r = await actions.slingNext((slungId, phase) => {
          pendingActions.setPhase(slungId, phase);
          deps.reportSlingProgress?.(slungId, phase);
        });
        if (!r.launched) {
          message = r.message;
          warnNotStarted(`Not started: ${r.message}`, r.message);
        } else {
          const sr = slingResult(r);
          ok = sr.ok;
          queued = sr.queued;
          message = sr.ok ? undefined : sr.message;
        }
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
        void vscode.window.showErrorMessage(`Not started: ${message}`);
      } finally {
        // Always, even on a throw (AC5): a pending mark on the page must never be orphaned.
        if (id !== undefined) {
          if (!ok) {
            pendingActions.fail(id, message ?? '');
          }
          deps.reportSlingDone?.(id, ok, { queued, message });
        }
        deps.refresh();
      }
    }),
    reg('startBatch', async (ids?: unknown) => {
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string')) {
        return;
      }
      // Ids already pending (another command for the same bead) are dropped from this batch, not refused loudly.
      const fresh = ids.filter((id) => pendingActions.start(id, 'sling'));
      try {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Starting ${fresh.length} bead${fresh.length === 1 ? '' : 's'}…` }, async (progress) => {
          const results = await actions.slingBatch(
            fresh,
            (id, phase) => {
              pendingActions.setPhase(id, phase);
              deps.reportSlingProgress?.(id, phase);
              progress.report({ message: `${id}: ${phase}` });
            },
            (r) => {
              if (!r.launched) {
                pendingActions.fail(r.id, r.message);
              }
              deps.reportSlingDone?.(r.id, r.launched, { queued: 'queued' in r && r.queued === true, message: r.launched ? undefined : r.message });
            },
          );
          for (const r of results) {
            if (!r.launched) {
              warnNotStarted(`Not started ${r.id}: ${r.message}`, r.message);
            } else if (r.recordError) {
              void vscode.window.showWarningMessage(`Started ${r.id}, but ${r.recordError}`);
            }
          }
          const slung = results.filter((r) => r.launched).map((r) => r.id);
          void vscode.window.showInformationMessage(
            `Started ${slung.length} of ${results.length}${slung.length > 0 ? `: ${slung.join(', ')}` : ''}`,
          );
        });
      } finally {
        deps.refresh();
      }
    }),
    reg('startEpic', async (arg?: BeadArg) => {
      const epicId = await pickEpic(arg, 'Start which epic? Every open child is queued; each starts as its blockers close');
      if (!epicId) {
        return;
      }
      await deps.openSlingPreview(epicId);
    }),
    // Move Epic Up / Down (bw-jxpx): one place among the open epics, in the order the Graph's lanes stack them. Writes the
    // epic's stack rank only (DispatchActions.reorder), never its bd priority.
    ...(['Up', 'Down'] as const).map((way) =>
      reg(`moveEpic${way}`, async (arg?: BeadArg) => {
        const epicId = await pickEpic(arg, `Move which epic ${way.toLowerCase()} one place?`);
        const model = store.model;
        if (!epicId || !model) {
          return;
        }
        const to = moveNeighbours(way === 'Up' ? 'up' : 'down', model.epics.map((e) => e.id), epicId);
        if (!to) {
          void vscode.window.showInformationMessage(`${epicId} is already the ${way === 'Up' ? 'first' : 'last'} epic.`);
          return;
        }
        const r = await actions.reorder(epicId, to.before, to.after);
        if (!r.ok) {
          void vscode.window.showWarningMessage(`Epic order: ${r.message ?? 'refused'}`);
        }
      }),
    ),
    reg('closeoutReview', async (arg?: BeadArg) => {
      const epicId = await pickEpic(arg, 'Close-out review of which epic? Its evidence, per acceptance criterion');
      if (epicId) {
        deps.openCloseout?.(epicId);
      }
    }),
    reg('launchBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'sling', 'Start which bead? (ranked)');
      if (id) {
        await slingBead(id);
      }
    }),
    reg('startSessionBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'startSession', 'Start & show which bead?');
      if (id) {
        // bw-zytd: the same "Starting…" mark as Start. A launch takes tens of seconds when it has to install.
        await slingBead(id, 'startSession');
      }
    }),
    // Show Session (bw-eptd.2; bw-eptd.7 made it resume): bring the bead's session forward, resuming it if none is live.
    reg('showSessionBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'showSession', 'Show the session of which bead?');
      if (id) {
        await run('Session not shown:', id, async () => {
          const r = await actions.showSession(id);
          return r.shown ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('hideSessionBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'hideSession', 'Hide the session of which bead?');
      const sessions = deps.sessions;
      if (id && sessions) {
        await run('Session not hidden:', id, async () => {
          const r = await sessions.hide(id);
          return r.hidden ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('stopBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'stop', 'Stop which bead?');
      if (id) {
        await run('Not stopped:', id, async () => {
          const r = await actions.stop(id);
          return r.stopped ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('relaunchBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'relaunch', 'Relaunch which bead?');
      if (id) {
        await runPending('relaunch', 'Not relaunched:', id, async () => {
          const r = await actions.relaunch(id);
          return r.launched ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('verifyNowBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'verifyNow', 'Verify which bead?');
      if (!id || !pendingActions.start(id, 'verify')) {
        return;
      }
      // bw-eptd.11: offered on every bead, so a run that verified nothing says why, non-modally, and the row keeps the reason;
      // a re-check says how it came out.
      await run(
        'Not verified:',
        id,
        async () => {
          const r = await actions.verifyNow(id);
          if (!r.verified && r.reason === 'cancelled') {
            pendingActions.cancel(id);
            return { ok: true };
          }
          if (!r.verified) {
            pendingActions.fail(id, r.message);
            const buttons = r.reason === 'session-working' ? [SHOW_SESSION_ACTION] : [];
            void vscode.window.showInformationMessage(r.message, ...buttons).then((picked) => (picked ? vscode.commands.executeCommand('beadweaver.showSessionBead', id) : undefined));
          } else if (r.message) {
            void vscode.window.showInformationMessage(r.message);
          }
          // The run reported: only now does the Verifying mark end (a refusal above already ended it with its reason).
          pendingActions.finish(id);
          return { ok: true };
        },
        (result, error) => {
          if (result === undefined) {
            pendingActions.fail(id, error ?? '');
          }
        },
      );
    }),
    reg('setAsideBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'setAside', 'Set aside which bead?');
      if (id) {
        // The mark starts once the prompts are answered (`onConfirmed`), so backing out of the workflow changes nothing (bw-gyke.10).
        let marked = false;
        await run(
          'Not set aside:',
          id,
          async () => {
            const r = await actions.setAside(id, () => (marked = pendingActions.start(id, 'setAside')));
            if (r.setAside) {
              void vscode.window.showInformationMessage(
                r.kind === 'later' ? `${id} deferred; its branch and worktree are kept.` : `${id} closed as won't do; its branch and worktree are kept, unmerged.`,
              );
              return { ok: true };
            }
            return r.reason === 'cancelled' ? { ok: true } : { ok: false, message: r.message };
          },
          (result, error) => {
            if (marked && result?.ok !== true) {
              pendingActions.fail(id, result?.ok === false ? result.message ?? '' : error ?? '');
            }
          },
        );
      }
    }),
    reg('holdBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'hold', 'Hold which bead?');
      if (id) {
        await timedState('hold', 'Not put on hold:', id, async () => {
          const r = await actions.hold(id);
          return r.held ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('releaseHoldBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'releaseHold', 'Release hold on which bead?');
      if (id && pendingActions.start(id, 'release')) {
        await timedState('releaseHold', 'Not released:', id, async () => {
          try {
            const r = await actions.releaseHold(id);
            if (!r.released) {
              pendingActions.fail(id, r.message);
            }
            return r.released ? { ok: true } : { ok: false, message: r.message };
          } catch (err) {
            pendingActions.fail(id, (err as Error).message);
            throw err;
          }
        });
      }
    }),
    // Approve launch (bw-uvke.12): on a Needs You row for a bead held at the Launch gate; writes gate_approval and reads it back.
    reg('approveLaunchBead', async (arg?: BeadArg) => {
      const id = idOf(arg);
      if (id) {
        await run('Launch not approved:', id, async () => {
          const r = await actions.approveLaunch(id);
          return r.approved ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    // Done / Didn't work… (bw-uvke.20): the two answers to a Needs You Review row. Neither returns the bead to the dispatch queue.
    reg('reviewDoneBead', async (arg?: BeadArg) => {
      const id = idOf(arg);
      if (id) {
        await run('Not marked done:', id, async () => {
          const r = await actions.reviewDone(id);
          return r.done ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('reviewDidntWorkBead', async (arg?: BeadArg) => {
      const id = idOf(arg);
      if (!id) {
        return;
      }
      const note = await vscode.window.showInputBox({
        title: `${id}: what didn’t work?`,
        prompt: 'The user’s note goes on the bug bead filed for it. The bead itself closes: its commit is already on main.',
        validateInput: (v) => (v.trim() === '' ? 'A note is required' : undefined),
      });
      if (note === undefined) {
        return;
      }
      await run('Not filed:', id, async () => {
        const r = await actions.reviewDidntWork(id, note);
        if (r.filed) {
          void vscode.window.showInformationMessage(`${id}: filed ${r.bugId} for what didn’t work, and closed ${id}.`);
          return { ok: true };
        }
        return { ok: false, message: r.message };
      });
    }),
    reg('mergeBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'merge', 'Merge which bead?');
      if (!id) {
        return;
      }
      // The mark starts at the click, not after the read below, which asks bd and can take seconds (bw-gyke.7); a bead that has to
      // ask the user first has it taken back, since nothing is running while a prompt is open.
      if (!pendingActions.start(id, 'merge')) {
        return;
      }
      // bw-czcn.7: under Ask or Wait, a bead with recorded criteria not watched goes to its decision page instead. A read
      // that fails falls through: the Merge action holds the same line and reports why.
      if (await actions.mergeOpensDecision(id).catch(() => false)) {
        pendingActions.cancel(id);
        deps.openDecision(id);
        return;
      }
      // Merge with override (bw-eptd.4): on a bead waiting with checks-failed, which failed checks to override and why.
      const failed = await actions.overridableChecks(id).catch(() => [] as string[]);
      if (failed.length > 0) {
        pendingActions.cancel(id);
        const chosen = await vscode.window.showQuickPick(
          failed.map((name) => ({ label: name, picked: false })),
          { canPickMany: true, title: `Merge ${id} with override`, placeHolder: 'Which failed checks to override? The merge and every other check still run.' },
        );
        if (!chosen || chosen.length === 0) {
          return;
        }
        const reason = await vscode.window.showInputBox({
          title: `Merge ${id} with override`,
          prompt: `Why merge although ${chosen.map((c) => c.label).join(', ')} failed? Recorded on the bead.`,
          validateInput: (v) => (v.trim() === '' ? 'A reason is required' : undefined),
        });
        if (reason === undefined) {
          return;
        }
        await runPending('merge', 'Not merged:', id, async () => {
          return mergeOutcome(id, await actions.mergeOverride(id, { checks: chosen.map((c) => c.label), reason }));
        });
        return;
      }
      await runPending(
        'merge',
        'Not merged:',
        id,
        async () => mergeOutcome(id, await actions.merge(id)),
        true,
      );
    }),
    reg('mergeReviewBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'review', 'Review and merge which bead?');
      if (id) {
        // Timed (bw-pjwd.4). A bead given by the click is picked at once, so this is the invocation; a palette pick's own
        // wait is the human's and is not counted. A tab already open is only focused: nothing renders, nothing to time.
        if (!DecisionPanel.of(id)) {
          deps.latency?.begin('beadweaver.mergeReviewBead', 'decision', 'decision', id);
        }
        deps.openDecision(id);
      }
    }),
    reg('viewDecisionBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'viewDecision', 'View the decision for which bead?');
      if (id) {
        // Timed like Merge… (bw-pjwd.8): the same decision form, opened from a failed bead's row.
        if (!DecisionPanel.of(id)) {
          deps.latency?.begin('beadweaver.viewDecisionBead', 'decision', 'decision', id);
        }
        deps.openDecision(id);
      }
    }),
    reg('viewOutputBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'viewOutput', 'View the output of which session?');
      if (id) {
        await run('No output to view:', id, async () => {
          const t = await actions.outputTarget(id);
          if (!t.ok) {
            return { ok: false, message: t.message };
          }
          await deps.openOutput(id, t.session, t.cwd);
          return { ok: true };
        });
      }
    }),
    // Explain the cost (bw-uzkw.4): any bead, dispatched, manual or merged; the bead panel and decision screen offer it too.
    reg('explainCostBead', async (arg?: BeadArg) => {
      const id = idOf(arg) ?? (await pickShowBead(arg));
      if (id) {
        await run('Not launched:', id, async () => {
          const r = await actions.explainCost(id);
          return r.launched ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('copyBeadId', async (arg?: BeadArg) => {
      const id = await pick(arg, 'show', 'Copy the id of which bead?');
      if (id) {
        await deps.copy(id);
        void vscode.window.setStatusBarMessage(`Copied ${id}`, 3000);
      }
    }),
    // Peek, Spotlight and Copy session ID change nothing, so a menu drawn in an older state still applies: no stale check.
    reg('peekBead', async (arg?: BeadArg) => {
      const id = idOf(arg) ?? (await pick(arg, 'show', 'Peek at which bead?'));
      if (id) {
        store.select(id);
        deps.peek(id);
      }
    }),
    reg('spotlightEpic', async (arg?: BeadArg) => {
      const id = idOf(arg) ?? (await pickEpic(arg, 'Spotlight which epic?'));
      if (id) {
        const r = spotlightFor(store.model, id, 'epic');
        if (r.ok) {
          deps.spotlight(r.request);
        } else {
          void vscode.window.showInformationMessage(r.message);
        }
      }
    }),
    reg('spotlightState', async (arg?: BeadArg) => {
      const id = idOf(arg) ?? (await pick(arg, 'show', "Spotlight which bead's state?"));
      if (id) {
        const r = spotlightFor(store.model, id, 'state');
        if (r.ok) {
          deps.spotlight(r.request);
        } else {
          void vscode.window.showInformationMessage(r.message);
        }
      }
    }),
    reg('copySessionId', async (arg?: BeadArg) => {
      const id = idOf(arg) ?? (await pick(arg, 'show', 'Copy the session id of which bead?'));
      if (!id) {
        return;
      }
      const r = sessionFor(store.model, id);
      if (!r.ok) {
        void vscode.window.showWarningMessage(r.message);
        return;
      }
      await deps.copy(r.session);
      void vscode.window.setStatusBarMessage(`Copied the session id of ${id}`, 3000);
    }),
    reg('diffBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'diff', 'Open the diff of which bead?');
      if (id) {
        await run('No diff:', id, () => deps.openDiff(id));
      }
    }),
    reg('showBead', async (arg?: BeadArg) => {
      // From the palette, the toolbar or the panel's magnifying glass (no id): the picker offers a bead id found on the clipboard first.
      const id = idOf(arg) ? await pick(arg, 'show', 'Show which bead?') : await pickShowBead(arg);
      if (id) {
        await showBeadOrEpic(deps, id);
      }
    }),
    reg('setEpicPriority', async (arg?: BeadArg) => {
      const id = await pickEpic(arg, 'Set the priority of which epic?');
      if (!id) {
        return;
      }
      const current = store.model?.epics.find((e) => e.id === id)?.priority;
      const band = await vscode.window.showQuickPick(
        [0, 1, 2, 3, 4].map((p) => ({ label: `P${p}`, description: p === current ? 'current' : undefined, priority: p })),
        { placeHolder: `Priority band for ${id} (P0 is ranked first)` },
      );
      if (band && band.priority !== current) {
        await run('Priority not set:', id, async () => {
          const r = await actions.setEpicPriority(id, band.priority);
          return r.ok ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    // Sort by score (bw-kkqa.2): the human's ask to rewrite the stack rank of one scope by priority then score. An epic
    // id (a row, a bare id) sorts that epic's beads; the toolbar and header button pass the `epics` scope; the palette asks.
    reg('sortByScore', async (arg?: BeadArg | 'epics') => {
      let scope: string | undefined = arg === 'epics' ? undefined : idOf(arg as BeadArg);
      if (arg === undefined) {
        const model = store.model;
        if (!model) {
          void vscode.window.showWarningMessage('Beadweaver is still reading the beads; try again in a moment.');
          return;
        }
        const chosen = await vscode.window.showQuickPick(
          [{ label: 'The epics', description: 'order the epics themselves', id: undefined as string | undefined }, ...model.epics.map((e) => ({ label: e.title, description: `beads of ${e.id}`, id: e.id as string | undefined }))],
          { placeHolder: 'Sort by priority then score: which list?' },
        );
        if (!chosen) {
          return;
        }
        scope = chosen.id;
      }
      // bw-gyke.2: the list says Sorting the instant the command fires (a list-wide mark keyed by scope), and keeps
      // the old order -- with the reason -- if the sort fails. A second ask for the same list while one runs is dropped.
      const key = sortScopeKey(scope);
      if (!pendingActions.start(key, 'sort')) {
        return;
      }
      const status = vscode.window.setStatusBarMessage('Sorting by priority then score…');
      let ok = false;
      try {
        await run(
          'Not sorted:',
          scope ?? 'epics',
          async () => {
            const r = await actions.sortByScore(scope);
            if (r.ok) {
              void vscode.window.setStatusBarMessage(`Sorted ${r.sorted.length} by priority then score`, 3000);
            }
            return r.ok ? { ok: true } : { ok: false, message: r.message };
          },
          (result, error) => {
            ok = result?.ok === true;
            if (!ok) {
              pendingActions.fail(key, result?.ok === false ? result.message ?? '' : error ?? '');
            }
          },
        );
        if (ok) {
          await deps.store.refresh(); // the mark clears only once the new order is what the list shows
        }
      } finally {
        status.dispose();
        pendingActions.finish(key);
      }
    }),
    reg('toggleRankingMode', async () => {
      const config = vscode.workspace.getConfiguration('beadweaver');
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const stealth = folder !== undefined && isStealth(beadweaverHome(), folder);
      const next = toggledRankSetting(withProjectRankMode((key) => config.get(key), stealth ? readProjectSettings(beadweaverHome(), projectName(folder)).rankMode : undefined));
      const where = config.inspect(RANK_KEY);
      const target = where?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder : where?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      try {
        if (stealth) {
          // Stealth (bw-dfsv.3): the choice stays in ~/.beadweaver/projects/<name>.json; no workspace setting is written.
          writeProjectValue(beadweaverHome(), projectName(folder), 'rankMode', next);
          void deps.store.refresh();
        } else {
          await config.update(RANK_KEY, next, target);
        }
        void vscode.window.showInformationMessage(`Queue ranking: ${next === 'epicFirst' ? 'epic first' : 'priority first'}.`);
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not change the ranking mode: ${(err as Error).message}`);
      }
    }),
    reg('resolveLabelConflict', async (arg?: BeadArg) => {
      const id = await pick(arg, 'show', 'Resolve the label conflict on which bead?');
      if (id) {
        await run('Not resolved:', id, async () => {
          const r = await actions.resolveLabelConflict(id);
          return r.resolved ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('confirmAlreadyMergedBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'confirmAlreadyMerged', 'Confirm already merged which bead?');
      if (id) {
        await run('Not confirmed:', id, async () => {
          const r = await actions.confirmAlreadyMerged(id);
          return r.confirmed ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('confirmMergedUnverifiedBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'confirmMergedUnverified', 'Confirm merged which bead?');
      if (id) {
        await run('Not confirmed:', id, async () => {
          const r = await actions.confirmMergedUnverified(id);
          return r.confirmed ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('refreshDispatch', () => deps.refresh()),
  ];
}

/** The Set aside… prompts, as VS Code dialogs: the human must pick later or never wanted. */
export const vscodeActionsUi = {
  /** Resolve Label Conflict…: a QuickPick of the bead's own dispatch-* labels, each described by what it means. */
  async pickLabelToKeep(beadId: string, labels: readonly string[]): Promise<string | undefined> {
    const chosen = await vscode.window.showQuickPick(
      labels.map((l) => ({ label: l, description: LABEL_CONFLICT_MEANING[l] })),
      { title: `Resolve label conflict: ${beadId}`, placeHolder: 'Which label is correct? The others are removed', ignoreFocusOut: true },
    );
    return chosen?.label;
  },
  async chooseRerun(beadId: string, plan: RerunPlan): Promise<RerunChoice | undefined> {
    const narrow = plan.failingTests.length > 0;
    // Nothing to choose: no earlier pass and no failed test to narrow to.
    if (plan.passes.length === 0 && !narrow) {
      return { runAgain: [], onlyFailedTests: false };
    }
    const items = [
      ...plan.passes.map((p) => ({ label: `Run again: ${p.command}`, detail: `passed ${p.at ? new Date(p.at).toLocaleString() : 'earlier'}; left unticked, that pass is reused`, picked: p.runAgain, command: p.command })),
      ...(narrow
        ? [{ label: 'Only the failed tests, where the test runner allows it', detail: `${plan.failingTests.length} failed: ${plan.failingTests.slice(0, 3).join('; ')}`, picked: true, command: undefined }]
        : []),
    ];
    // The picker and notifications cut text at one line, so the suggestion's reason is read in a dialog, which wraps it.
    if (plan.moved) {
      const again = plan.passes.filter((p) => p.runAgain).map((p) => p.command);
      const next = 'Choose what to run…';
      const answer = await vscode.window.showInformationMessage(
        `${beadId}: the code changed since verify failed`,
        { modal: true, detail: `Suggested to run again: ${again.join(', ') || 'none of the earlier passes'}.\n\nWhy: ${plan.reason}` },
        next,
      );
      if (answer !== next) {
        return undefined;
      }
    }
    const chosen = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      title: `Verify ${beadId} again: ${plan.failed.length > 0 ? `re-runs ${plan.failed.join(', ')}` : 'every command passed'}`,
      placeHolder: plan.moved ? 'Ticked: suggested to run again' : `Unchanged: ${plan.reason}`,
      ignoreFocusOut: true,
    });
    return chosen && { runAgain: chosen.flatMap((c) => (c.command !== undefined ? [c.command] : [])), onlyFailedTests: chosen.some((c) => c.command === undefined) };
  },
  async chooseSetAside(beadId: string): Promise<SetAsideChoice | undefined> {
    const pickedKind = await vscode.window.showQuickPick(
      [
        { label: 'Later', description: 'Defer it: it leaves the queue until a date, or until the user undefers it', choice: 'later' as const },
        { label: 'Never wanted', description: "Close it as won't do, with the user's reason", choice: 'never' as const },
      ],
      { title: `Set aside ${beadId}`, placeHolder: 'It will not return to the queue on its own', ignoreFocusOut: true },
    );
    if (!pickedKind) {
      return undefined;
    }
    if (pickedKind.choice === 'later') {
      const until = await vscode.window.showInputBox({
        title: `Defer ${beadId}`,
        prompt: 'Until when? A date (2026-11-01) or +7d; leave empty to defer indefinitely',
        validateInput: (v) => (DEFER_UNTIL.test(v.trim()) ? undefined : 'Use YYYY-MM-DD, +Nd, +Nh or +Nw, or leave empty'),
        ignoreFocusOut: true,
      });
      return until === undefined ? undefined : until.trim() === '' ? { kind: 'later' } : { kind: 'later', until: until.trim() };
    }
    const reason = await vscode.window.showInputBox({
      title: `Close ${beadId} as won't do`,
      prompt: 'Why is it not wanted? This becomes the close reason',
      validateInput: (v) => (v.trim() === '' ? 'A reason is required' : undefined),
      ignoreFocusOut: true,
    });
    return reason === undefined ? undefined : { kind: 'never', reason: reason.trim() };
  },
  /**
   * Confirm Already Merged… (bw-buqh): a modal confirm when the search found exactly one candidate
   * commit, a QuickPick to choose among them when it found more than one (ambiguous -- the human
   * disambiguates since the system would not guess).
   */
  async confirmAlreadyMerged(beadId: string, commits: readonly string[]): Promise<string | undefined> {
    if (commits.length === 1) {
      const commit = commits[0];
      const picked = await vscode.window.showWarningMessage(
        `Mark ${beadId} merged in ${commit.slice(0, 12)}?`,
        { modal: true, detail: 'This stamps merged_commit and closes the bead, with no further check. Only confirm after checking that commit on main really is this bead\'s own work.' },
        'Confirm',
      );
      return picked === 'Confirm' ? commit : undefined;
    }
    const chosen = await vscode.window.showQuickPick(
      commits.map((c) => ({ label: c.slice(0, 12), description: c })),
      { title: `Confirm already merged: ${beadId}`, placeHolder: `${commits.length} commits match ${beadId}'s squash message; which is it?`, ignoreFocusOut: true },
    );
    return chosen?.description;
  },
  /**
   * Confirm Merged… (bw-jvwf): a modal confirm against the already-known commit -- unlike Confirm
   * Already Merged…, nothing to disambiguate, since the merge watcher recorded exactly one.
   */
  async confirmMergedUnverified(beadId: string, commit: string): Promise<boolean> {
    const picked = await vscode.window.showWarningMessage(
      `Accept ${beadId} as merged in ${commit.slice(0, 12)}?`,
      { modal: true, detail: 'This closes the bead with no automatic check of its acceptance criteria. Only confirm after checking that commit on main yourself.' },
      'Confirm',
    );
    return picked === 'Confirm';
  },
  /** Shown once, before this installation's first dispatch (bw-cgns): `message` is the full disclosure; a modal keeps it from being dismissed as a passing toast. */
  /** Merge under the Ask setting (bw-czcn.7): the modal's own Cancel is Cancel. */
  async confirmMergeUnwatched(beadId: string, count: number, total: number): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(`${beadId}: ${recordedCount(count, total)} not watched to the end. Merge anyway?`, { modal: true }, 'Merge anyway');
    return pick === 'Merge anyway';
  },
  /** Merge with criteria not marked Looks right (bw-rabb): names them; the modal's own Cancel is Cancel. */
  async confirmMergeUnmarked(beadId: string, criteria: readonly UnmarkedCriterion[], unwatched?: string): Promise<boolean> {
    const lines = criteria.map((c) => `#${c.n}${c.notRight ? ' (marked Not right)' : ''}: ${c.text}`);
    const detail = [...lines, ...(unwatched ? ['', `${unwatched}.`] : [])].join('\n');
    const named = criteria.map((c) => `#${c.n}`).join(', ');
    const pick = await vscode.window.showWarningMessage(`${beadId}: the user has not marked ${named} Looks right. Merge anyway?`, { modal: true, detail }, 'Merge anyway');
    return pick === 'Merge anyway';
  },
  async confirmDispatchPolicy(message: string): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage('Before Beadweaver starts its first AI session', { modal: true, detail: message }, 'Continue');
    return pick === 'Continue';
  },
};
