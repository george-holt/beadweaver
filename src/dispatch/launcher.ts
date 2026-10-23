/**
 * Launch and takeover (docs/design/conventions.md#lifecycle): the only code that sets
 * `dispatch-running` / `dispatch-human`. No `vscode` import — the terminal side is a port
 * (SessionTerminals), implemented in extension.ts.
 *
 * Launches are serialized in this process, and eligibility and the cap are re-read from bd inside
 * that critical section, immediately before the label write: the label *is* the held state the
 * next check sees, so a second launch queued behind the first sees it and is refused. Limit: the
 * guard is per extension host; two VS Code windows on one repo can still race between the read and
 * the write (bd has no compare-and-set on labels).
 */

import { randomUUID } from 'crypto';
import { dispatchPermissionFlags, SCRIPT_PATH } from './permissions';
import { BackendError, Issue, IssueBackend, StopResult } from '../backend/types';
import {
  DISPATCH_COMMAND,
  encodeSling,
  isDispatchLabel,
  isFailureWait,
  LABEL_HUMAN,
  LABEL_NEEDS_MERGE,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_NEEDS_INPUT,
  META_DISPATCH_SESSION,
  META_DISPATCH_STARTED_AT,
  META_DISPATCH_WAIT_REASON,
  META_FAILURE_REASON,
  noSessionMessage,
  META_RETRY_COUNT,
  META_SESSION_ID,
  META_SLING,
  META_VERIFY,
  SlingRecord,
  WAIT_REASON_BLOCKED,
  WAIT_REASON_SESSIONS,
  waitReasonPool,
} from './conventions';
import { checkEligibility, fullPool, PoolAvailability, poolOccupancy } from './eligibility';
import { effectiveBlockers } from './epicSling';
import type { EventSink } from './events';
import type { SessionMode } from './preferences';
import { inert, SESSION_ID } from './retry';
import { verifyLogPathOf } from './verify';

export type LauncherBackend = Pick<IssueBackend, 'ready' | 'list' | 'show' | 'addLabel' | 'removeLabel' | 'relabel' | 'setMetadata' | 'update' | 'unsetMetadata' | 'setStatus'>;

/** The terminal side. `open` may throw (`cwd` overrides the default directory); `focus` returns false when no live session terminal exists for the bead. */
export interface SessionTerminals {
  open(beadId: string, command: string, cwd?: string): void;
  /** Run the session as a background process in `cwd`, with no terminal (bw-rdcs.2). May throw. */
  startProcess(beadId: string, command: string, cwd: string): void;
  /** Open a plain, visible terminal running `command` in `cwd` (Connect, bw-rdcs.8): not a session, so its end triggers nothing. May throw. */
  connect(beadId: string, command: string, cwd: string): void;
  focus(beadId: string): boolean;
  /** Show session (bw-eptd.2): reveal the bead's live session terminal; false when it has none. */
  show(beadId: string): boolean;
  /** Hide session (bw-eptd.2): put the bead's live session terminal back out of sight; false when it has none. */
  hide(beadId: string): boolean;
  /** Whether the bead has a session terminal that has not ended. */
  isLive(beadId: string): boolean;
  /** `SessionControl.stop` (bw-smgt.4): soft-cancel the bead's live session, touching no bead field. */
  stop(beadId: string): Promise<StopResult>;
}

/** A bead's own branch and worktree (the git side of sling). */
export interface BeadWorkspace {
  branch: string;
  /** Forward-slash path of the worktree. */
  path: string;
  /** What this `ensure` call created; absent or false means it was already there and is not this launch's to remove. */
  created?: { branch: boolean; worktree: boolean };
}
export interface BeadWorkspaces {
  /** Create `bead/<id>` and `.beads/worktrees/<id>`, or reuse them if they exist. */
  ensure(beadId: string): Promise<BeadWorkspace>;
  /** Remove what `ensure` reported creating (a failed sling's rollback); never anything that existed before. */
  discard(workspace: BeadWorkspace): Promise<void>;
  /** Push the bead branch to origin from its worktree. */
  push(branch: string, cwd: string): Promise<void>;
}

export type LaunchRefusal = 'not-ready' | 'ineligible' | 'cap' | 'command-shadowed' | 'store-unsafe';
export type RelaunchRefusal = 'not-relaunchable' | 'session-live' | 'command-shadowed';
export type TakeoverRefusal = 'not-dispatched' | 'no-terminal' | 'not-takeable';

/** What the dispatch model knew when it picked this bead; recorded in the sling record. */
export type SlingContext = Pick<SlingRecord, 'rank' | 'score'>;

/** `recordError` is set when the launch happened but its sling record could not be written or read back. `queued` is set when the cap
 * left no slot: the bead is `dispatch-queued`, not started, and the wait queue starts it once a slot frees (bw-hjrn.3). */
export type LaunchResult = { launched: true; recordError?: string; queued?: boolean } | { launched: false; reason: LaunchRefusal; message: string };
/** The wait queue's own result for starting a bead that was already `dispatch-queued` (bw-hjrn.3; `pool` added bw-hjrn.4). */
export type StartQueuedResult = { started: true } | { started: false; reason: 'not-queued' | 'cap' | 'blocked' | 'pool'; message: string };
/** A relaunch writes no sling record: the bead keeps the one from its first launch. */
export type RelaunchResult = { launched: true } | { launched: false; reason: RelaunchRefusal; message: string };
export type ResumeKind = 'answer' | 'sendBack';
export type ResumeRefusal = 'not-resumable' | 'empty-text' | 'custom-command' | 'session-live' | 'no-session' | 'no-worktree' | 'cap';
export type ResumeResult = { resumed: true } | { resumed: false; reason: ResumeRefusal; message: string };
export type ConnectResult = { connected: true } | { connected: false; reason: 'not-connectable' | 'session-live' | 'session-shown' | 'no-session' | 'no-worktree'; message: string };
export type OutputTarget = { ok: true; session: string; cwd: string } | { ok: false; reason: 'not-viewable' | 'no-session' | 'no-worktree'; message: string };
export type TakeoverResult = { tookOver: true } | { tookOver: false; reason: TakeoverRefusal; message: string };
/** Show session (bw-eptd.2): `resumed` when no session was live, so a new one was opened on the bead's `dispatch_session`. */
export type ShowSessionResult =
  | { shown: true; resumed: boolean }
  | { shown: false; reason: 'closed' | 'custom-command' | 'no-session' | 'no-worktree'; message: string };
export type HideSessionResult = { hidden: true } | { hidden: false; reason: 'no-session'; message: string };
export type StopRefusal = 'not-in-session' | 'no-session';
/** Stop (bw-vbvr): the cockpit verb built on `SessionControl.stop`. */
export type StopBeadResult = { stopped: true } | { stopped: false; reason: StopRefusal; message: string };

/** What a dependency repair preflight (bw-ayun) reports: whether it had to act, and if so, whether the repair worked. */
export type DependencyRepairResult = { repaired: boolean; ok: boolean; detail?: string };
/** Checked, and repaired (`npm ci`) if needed, in `worktree` right before a session starts there (launch, resume, relaunch, queue start). */
export type DependencyRepairCheck = (worktree: string) => Promise<DependencyRepairResult>;

/** The id goes into a shell command line, so it must be inert (and not read as a flag). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function safeId(id: string): string {
  if (!SAFE_ID.test(id)) {
    throw new BackendError('command-failed', `Not a valid issue id: ${id}`);
  }
  return id;
}

export class Launcher {
  private tail: Promise<unknown> = Promise.resolve();
  /**
   * The bead id a serialized operation is currently running for, if any (bw-xuhh): lets `launch` report
   * "Waiting for <id>" to a sling queued behind it. Best effort only -- a launch started a moment after this is
   * read can still land in the queue unannounced; it only ever affects progress text, never what actually runs.
   */
  private busyWith: string | undefined;

  /** @param maxSessions read at each launch, so a settings change applies without a restart */
  constructor(
    private readonly backend: LauncherBackend,
    private readonly terminals: SessionTerminals,
    private readonly maxSessions: () => number,
    /** Why the launch command would not run as shipped (src/dispatch/commandShadow.ts); empty when fine. */
    private readonly commandProblems: () => string[] = () => [],
    /** `beadweaver.lite.sessionCommand`, read at each launch: replaces the claude command, `{id}` substituted. */
    private readonly sessionCommand: () => string | undefined = () => undefined,
    private readonly workspaces: BeadWorkspaces,
    /** The id handed to `claude --session-id`; recorded before the session starts. */
    private readonly newSessionId: () => string = randomUUID,
    /**
     * The launch-scoped permission flags (src/dispatch/permissions.ts) for the bead's session; the extension adds the configured
     * build commands and, given a session id, that session's ask config (bw-qjxw.1). Called right before each process starts.
     */
    private readonly permissionFlags: (beadId: string, sessionId?: string) => string = () => dispatchPermissionFlags([]),
    /** Absolute path of the handoff script shipped with the extension (bw-rdcs.16); undefined when it is not known or not shell-inert. */
    private readonly handoffScript: () => string | undefined = () => undefined,
    /** Store preflight (bw-chny): rejects with a BackendError when bd's effective store differs from the declared one or cannot be opened. */
    private readonly storeCheck: () => Promise<void> = async () => undefined,
    /**
     * `beadweaver.lite.sessionMode`, read at each launch (bw-zfkb.2): `terminal` opens the bead's session in a visible interactive
     * terminal, `background` runs the headless `claude -p` process. The default here is `background` (what every caller before
     * bw-zfkb.2 got); the extension passes the setting, whose own default is `terminal`.
     */
    private readonly sessionMode: () => SessionMode = () => 'background',
    /** The cockpit event log (bw-vayz.3): a `sling` event per launched session. */
    private readonly events?: EventSink,
    /** Dependency self-healing (bw-ayun): checked, and repaired if needed, in the worktree right before each session start. */
    private readonly dependencyRepair: DependencyRepairCheck = async () => ({ repaired: false, ok: true }),
    /** `beadweaver.pools` (name -> max concurrent beads), read at each launch (bw-hjrn.4, rule 4). No pools configured, no pool check. */
    private readonly pools: () => Readonly<Record<string, number>> = () => ({}),
  ) {}

  /** Runs the dependency preflight in `worktree` and records an event when it had to repair anything; never throws. */
  private async repairDependencies(id: string, worktree: string): Promise<void> {
    try {
      const result = await this.dependencyRepair(worktree);
      if (result.repaired) {
        await this.events?.record(id, { kind: 'dependency-repair', context: 'session', ok: result.ok, detail: result.detail ?? '' });
      }
    } catch {
      // Self-healing is best effort: a broken preflight must not block the session it was meant to help.
    }
  }

  /**
   * `onProgress` (bw-xuhh), when given, is called with each phase name as `doLaunch` reaches it (e.g. "Creating
   * worktree"), plus "Waiting for <id>" up front when another serialized operation is already running -- the
   * cockpit's own instant feedback for a sling that is not instant (docs/design/dispatch-views.md "Pending sling").
   */
  async launch(id: string, context: SlingContext = {}, onProgress?: (phase: string) => void): Promise<LaunchResult> {
    safeId(id);
    const blocking = this.busyWith;
    if (blocking !== undefined && blocking !== id) {
      onProgress?.(`Waiting for ${blocking}`);
    }
    return this.serialized(async () => {
      this.busyWith = id;
      try {
        return await this.launchWithPhaseEvents(id, context, onProgress);
      } finally {
        if (this.busyWith === id) {
          this.busyWith = undefined;
        }
      }
    });
  }

  /**
   * Wraps `doLaunch`'s own `onProgress` phases as `step` started/ended events (bw-ajwn.3,
   * docs/design/progress.md): a phase ends when the next one starts, or when the launch itself finishes or
   * throws -- "Waiting for <id>", reported above in `launch` before this is ever called, is not a phase of the
   * launch itself and is never persisted.
   */
  private async launchWithPhaseEvents(id: string, context: SlingContext, onProgress?: (phase: string) => void): Promise<LaunchResult> {
    let current: string | undefined;
    let chain: Promise<void> = Promise.resolve();
    const report = (phase: string) => {
      const prev = current;
      current = phase;
      onProgress?.(phase);
      chain = chain.then(async () => {
        if (prev !== undefined) {
          await this.events?.record(id, { kind: 'step', step: prev, edge: 'ended', outcome: 'passed' });
        }
        await this.events?.record(id, { kind: 'step', step: phase, edge: 'started' });
      });
    };
    try {
      const result = await this.doLaunch(id, context, report);
      await chain;
      if (current !== undefined) {
        await this.events?.record(id, { kind: 'step', step: current, edge: 'ended', outcome: result.launched ? 'passed' : 'failed' });
      }
      return result;
    } catch (e) {
      await chain;
      if (current !== undefined) {
        await this.events?.record(id, { kind: 'step', step: current, edge: 'ended', outcome: 'failed' });
      }
      throw e;
    }
  }

  /** A new session for a held bead whose session is gone: session-lost (`dispatch-running`, no terminal). An answered bead is resumed by `resume` (bw-rdcs.8). */
  async relaunch(id: string): Promise<RelaunchResult> {
    safeId(id);
    return this.serialized(() => this.doRelaunch(id));
  }

  /**
   * Input needed… / Send back… (bw-rdcs.8): resume the bead's own recorded session, in the background,
   * with the human's text. The bead returns to `dispatch-running`, so verify runs again when the session exits.
   * The text is reduced to an inert character set (the same rule as a retry) before it goes into the command line.
   */
  async resume(id: string, kind: ResumeKind, text: string): Promise<ResumeResult> {
    safeId(id);
    return this.serialized(() => this.doResume(id, kind, text));
  }

  /**
   * Connect… (bw-rdcs.8): `claude --resume <session>` in a visible terminal in the bead's worktree; writes nothing.
   * The caller (`Actions.connect`, bw-mzcx) refuses before reaching here when the bead's own session is already
   * shown somewhere — a terminal or a VS Code Claude window alike — so this always opens a fresh terminal.
   */
  async connect(id: string): Promise<ConnectResult> {
    safeId(id);
    const issue = await this.backend.show(id);
    if (issue.status === 'closed') {
      return { connected: false, reason: 'not-connectable', message: `${id} is closed` };
    }
    if (this.terminals.isLive(id)) {
      // bw-eekp: a second `claude --resume` on a running session interleaves two conversations in one transcript.
      return { connected: false, reason: 'session-live', message: `${id} has a live session: Connect would start a second process on its transcript. Use View output to watch it` };
    }
    const found = resumable(issue);
    if (!found.ok) {
      return { connected: false, reason: found.reason, message: found.message };
    }
    this.terminals.connect(id, `claude --resume ${found.session} --append-system-prompt "${resumeReminder(id, this.handoffPath())}"`, found.cwd);
    return { connected: true };
  }

  /**
   * View output (bw-eekp): which transcript to read for the bead's recorded session. Read-only: starts no process, opens no
   * terminal, writes nothing, and (unlike Connect) is fine while the session is live.
   */
  async outputTarget(id: string): Promise<OutputTarget> {
    safeId(id);
    const issue = await this.backend.show(id);
    const found = resumable(issue);
    if (issue.status === 'closed') {
      return { ok: false, reason: 'not-viewable', message: `${id} is closed` };
    }
    return found.ok ? { ok: true, session: found.session, cwd: found.cwd } : { ok: false, reason: found.reason, message: found.message };
  }

  /**
   * Show session (bw-eptd.2): reveal the bead's live session terminal. With none live, rebuild the seeded session: a new
   * `bead <id>` terminal resuming the bead's own `dispatch_session` in its worktree, shown. Writes no bead field; the
   * rebuilt session is registered, so it counts against `maxSessions` and Hide session puts it away again. The human
   * asked to see it, so the cap is not checked first.
   */
  async showSession(id: string): Promise<ShowSessionResult> {
    safeId(id);
    return this.serialized(async () => {
      if (this.terminals.show(id)) {
        return { shown: true, resumed: false };
      }
      const issue = await this.backend.show(id);
      if (issue.status === 'closed') {
        return { shown: false, reason: 'closed', message: `${id} is closed` };
      }
      if (this.sessionCommand() !== undefined) {
        return { shown: false, reason: 'custom-command', message: `${id} has no live session, and a custom beadweaver.lite.sessionCommand cannot be resumed` };
      }
      const found = resumable(issue);
      if (!found.ok) {
        return { shown: false, reason: found.reason, message: found.message };
      }
      this.terminals.open(id, `claude ${this.permissionFlags(id)} --resume ${found.session}`, found.cwd);
      this.terminals.show(id);
      return { shown: true, resumed: true };
    });
  }

  /** Hide session (bw-eptd.2): put the bead's live session terminal back out of sight; it keeps running. */
  async hideSession(id: string): Promise<HideSessionResult> {
    safeId(id);
    return this.terminals.hide(id) ? { hidden: true } : { hidden: false, reason: 'no-session', message: `${id} has no live session to hide` };
  }

  /** `connect: false` skips the best-effort Connect terminal (bw-usvg) because the bead's session is already shown elsewhere (bw-mzcx). */
  async takeover(id: string, opts: { connect?: boolean } = {}): Promise<TakeoverResult> {
    safeId(id);
    return this.serialized(() => this.doTakeover(id, opts.connect !== false));
  }

  /** The wait queue (waitQueue.ts): start a bead this launcher already left `dispatch-queued`, now that a slot is free. */
  async startQueued(id: string): Promise<StartQueuedResult> {
    safeId(id);
    return this.serialized(() => this.doStartQueued(id));
  }

  /**
   * Stop (bw-vbvr): soft-cancel an In-session bead's live session (`SessionControl.stop`). Writes no bead field --
   * no push, no verify, so none of the usual verify retry starts (`sessionEndChain.ts` skips it for this reason,
   * `reason: 'stopped'`). The bead stays `dispatch-running` with no live session: Session lost, which *Set aside…*
   * already accepts, and its branch and worktree are kept, same as any Set aside.
   */
  async stop(id: string): Promise<StopBeadResult> {
    safeId(id);
    return this.serialized(() => this.doStop(id));
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async doLaunch(id: string, context: SlingContext, onProgress?: (phase: string) => void): Promise<LaunchResult> {
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuse('command-shadowed', shadowed.join('; '));
    }
    onProgress?.('Checking the store');
    try {
      await this.storeCheck();
    } catch (e) {
      if (e instanceof BackendError) {
        return refuse('store-unsafe', e.message);
      }
      throw e;
    }
    onProgress?.('Checking eligibility');
    const [ready, all] = await Promise.all([this.backend.ready(), this.backend.list()]);
    const held = all.filter(isHeld);

    const target = ready.find((b) => b.id === id);
    if (!target) {
      // bw-fuzw: an open bead held back only by its blockers is queued behind them; the wait queue starts it once they close.
      // Its own or inherited from its parent chain (bw-ukrn), as bd ready judges it.
      const waiting = all.find((b) => b.id === id);
      if (waiting && waiting.status === 'open' && !(waiting.labels ?? []).some(isDispatchLabel) && effectiveBlockers(waiting, all).length > 0) {
        const { ineligible } = checkEligibility([waiting]);
        if (ineligible.length > 0) {
          return refuse('ineligible', `${id} is not eligible: ${ineligible[0].reasons.map((r) => r.message).join('; ')}`);
        }
        return this.enqueue(id, waiting, context, WAIT_REASON_BLOCKED);
      }
      return refuse('not-ready', `${id} is not ready (not open, blocked, or unknown)`);
    }
    const { ineligible } = checkEligibility([target], this.poolAvailability(held));
    if (ineligible.length > 0) {
      const reasons = ineligible[0].reasons;
      const hard = reasons.filter((r) => r.rule !== 'pool');
      if (hard.length > 0) {
        return refuse('ineligible', `${id} is not eligible: ${reasons.map((r) => r.message).join('; ')}`);
      }
      // bw-hjrn.4 (rule 4): every reason left is 'pool' -- a full resource pool waits, it is not refused.
      const poolReason = reasons.find((r) => r.rule === 'pool')!;
      return this.enqueue(id, target, context, waitReasonPool(poolReason.pool!, poolReason.holder));
    }
    const max = this.maxSessions();
    const running = this.slotsUsed(held);
    if (running >= max) {
      return this.enqueue(id, target, context, WAIT_REASON_SESSIONS);
    }

    onProgress?.('Creating worktree');
    const workspace = await this.workspaces.ensure(id);
    onProgress?.('Repairing dependencies');
    await this.repairDependencies(id, workspace.path);
    const sessionId = this.newSessionId();
    // The claim, in one write (bw-vzhd.14): a bd write is ~0.5-1 s, and this was seven. One write also keeps the
    // label from ever showing without `dispatch_started_at`, which the model's start grace keys on (bw-aakp). The
    // dispatcher owns the bead from sling (bw-dafz): in_progress, its workspace and the session id it chose; a
    // fresh sling is a fresh retry budget (bw-rdcs.5).
    const metadata = {
      [META_DISPATCH_STARTED_AT]: new Date().toISOString(),
      git_branch: workspace.branch,
      git_worktree_path: workspace.path,
      [META_DISPATCH_SESSION]: sessionId,
      [META_RETRY_COUNT]: '0',
    };
    try {
      await this.backend.update(id, { addLabels: [LABEL_RUNNING], status: 'in_progress', metadata });
      onProgress?.('Starting session');
      const command = this.commandFor(id, sessionId);
      if (this.sessionMode() === 'terminal') {
        this.terminals.open(id, command, workspace.path);
      } else {
        this.terminals.startProcess(id, command, workspace.path);
      }
    } catch (err) {
      const problems = await this.rollBack(id, target, await this.claimed(id, target, LABEL_RUNNING, Object.keys(metadata)), workspace);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    return this.recordSling(id, context);
  }

  /**
   * A sling that passed every check but the cap (bw-hjrn.3), or that is held back only by open blockers (bw-fuzw):
   * no workspace or session yet, just the queue's own state — `dispatch-queued`, in_progress, `dispatch_wait_reason`
   * (`sessions` or `blocked`) — plus the sling record, same as a real launch. The wait queue (waitQueue.ts) starts it,
   * via `startQueued`, once its blockers are closed and a slot is free.
   */
  private async enqueue(id: string, before: Issue, context: SlingContext, waitReason: string): Promise<LaunchResult> {
    const done = { label: false, status: false, keys: [] as string[] };
    const meta = async (key: string, value: string) => {
      done.keys.push(key);
      await this.backend.setMetadata(id, key, value);
    };
    try {
      // Stamped before the label, same reasoning as the running label (bw-aakp): never shown queued without a reason.
      await meta(META_DISPATCH_WAIT_REASON, waitReason);
      await this.backend.addLabel(id, LABEL_QUEUED);
      done.label = true;
      await this.backend.setStatus(id, 'in_progress');
      done.status = true;
    } catch (err) {
      const problems = await this.rollBack(id, before, done, undefined, LABEL_QUEUED);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    const recorded = await this.recordSling(id, context);
    return recorded.launched ? { ...recorded, queued: true } : recorded;
  }

  private async doStartQueued(id: string): Promise<StartQueuedResult> {
    const [before, all] = await Promise.all([this.backend.show(id), this.backend.list()]);
    if (before.status === 'closed' || !(before.labels ?? []).includes(LABEL_QUEUED)) {
      return { started: false, reason: 'not-queued', message: `${id} is not ${LABEL_QUEUED} any more` };
    }
    const blockers = effectiveBlockers(before, all);
    if (blockers.length > 0) {
      return { started: false, reason: 'blocked', message: `${id} is still blocked by ${blockers.join(', ')}` };
    }
    const held = all.filter(isHeld);
    // bw-hjrn.4 (rule 4): a still-full pool keeps the bead queued, same as the cap, re-checked on every pass.
    const poolReason = fullPool(before.labels ?? [], this.poolAvailability(held));
    if (poolReason) {
      const reason = waitReasonPool(poolReason.pool!, poolReason.holder);
      if (before.metadata?.[META_DISPATCH_WAIT_REASON] !== reason) {
        await this.backend.setMetadata(id, META_DISPATCH_WAIT_REASON, reason);
      }
      return { started: false, reason: 'pool', message: poolReason.message };
    }
    const max = this.maxSessions();
    const running = this.slotsUsed(held);
    if (running >= max) {
      // Unblocked (or freed from its pool) now, so what it waits for is a slot: say so (bw-fuzw).
      if (before.metadata?.[META_DISPATCH_WAIT_REASON] !== WAIT_REASON_SESSIONS) {
        await this.backend.setMetadata(id, META_DISPATCH_WAIT_REASON, WAIT_REASON_SESSIONS);
      }
      return { started: false, reason: 'cap', message: `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)` };
    }
    const workspace = await this.workspaces.ensure(id);
    await this.repairDependencies(id, workspace.path);
    const sessionId = this.newSessionId();
    // One write, as a fresh launch's claim (bw-vzhd.14): the bead is never briefly without a dispatch label, nor seen
    // with two (bw-yyag), nor running without `dispatch_started_at` (bw-aakp).
    const metadata = {
      [META_DISPATCH_STARTED_AT]: new Date().toISOString(),
      git_branch: workspace.branch,
      git_worktree_path: workspace.path,
      [META_DISPATCH_SESSION]: sessionId,
      [META_RETRY_COUNT]: '0',
    };
    try {
      await this.backend.update(id, { addLabels: [LABEL_RUNNING], removeLabels: [LABEL_QUEUED], metadata });
      const command = this.commandFor(id, sessionId);
      if (this.sessionMode() === 'terminal') {
        this.terminals.open(id, command, workspace.path);
      } else {
        this.terminals.startProcess(id, command, workspace.path);
      }
    } catch (err) {
      const problems = await this.rollBack(id, before, await this.claimed(id, before, LABEL_RUNNING, Object.keys(metadata)), workspace, LABEL_RUNNING, LABEL_QUEUED);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    return { started: true };
  }

  /**
   * What a claim's batched `update` actually left on the bead, for `rollBack` to undo (bw-vzhd.14): read back rather
   * than assumed, since a failed update may have written all of it (the session open failed after), none of it (bd's
   * one write refused) or, on a backend that cannot write it atomically, part of it. An unreadable bead is taken as
   * fully claimed, so the rollback tries every step.
   */
  private async claimed(id: string, before: Issue, label: string, keys: string[]): Promise<{ label: boolean; status: boolean; keys: string[] }> {
    try {
      const now = await this.backend.show(id);
      const had = (i: Issue, key: string) => i.metadata?.[key];
      return {
        label: (now.labels ?? []).includes(label) && !(before.labels ?? []).includes(label),
        status: now.status !== before.status,
        keys: keys.filter((k) => had(now, k) !== had(before, k)),
      };
    } catch {
      return { label: true, status: before.status !== 'in_progress', keys };
    }
  }

  /**
   * No session exists, so undo what this launch (or enqueue, or queue start) did: the label it added, the status,
   * the metadata keys it wrote (restored to the values the bead had before, or removed) and the branch and worktree
   * it created, if any. Best effort: every step is tried, and the ones that fail are returned so the caller can say so.
   * @param addedLabel the dispatch-* label this attempt added (default `dispatch-running`).
   * @param restoreLabel the label `addedLabel` replaced, re-added after `addedLabel` is removed (e.g. `dispatch-queued`
   * when a queue start fails); unset when the bead carried no other dispatch-* label before this attempt.
   */
  private async rollBack(
    id: string,
    before: Issue,
    done: { label: boolean; status: boolean; keys: string[] },
    workspace?: BeadWorkspace,
    addedLabel: string = LABEL_RUNNING,
    restoreLabel?: string,
  ): Promise<string[]> {
    const problems: string[] = [];
    const step = async (what: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    if (done.label) {
      await step('label', () => (restoreLabel ? this.backend.relabel(id, restoreLabel, [addedLabel]) : this.backend.removeLabel(id, addedLabel)));
    }
    if (done.status) {
      await step('status', () => this.backend.setStatus(id, 'open'));
    }
    for (const key of done.keys) {
      const prior = before.metadata?.[key];
      const text = typeof prior === 'string' ? prior : typeof prior === 'number' || typeof prior === 'boolean' ? String(prior) : undefined;
      await step(`metadata ${key}`, () => (text === undefined ? this.backend.unsetMetadata(id, key) : this.backend.setMetadata(id, key, text)));
    }
    if (workspace && (workspace.created?.branch || workspace.created?.worktree)) {
      await step('branch/worktree', () => this.workspaces.discard(workspace));
    }
    return problems;
  }

  /** Only reached after a session opened. A failure is reported, not thrown: the session already exists. */
  private async recordSling(id: string, context: SlingContext): Promise<LaunchResult> {
    await this.events?.record(id, { kind: 'sling' }); // bw-vayz.3: the sling happened whether or not its record below is written
    try {
      const record = encodeSling({ at: new Date().toISOString(), ...context });
      await this.backend.setMetadata(id, META_SLING, record);
      const back = await this.backend.show(id);
      if (back.metadata?.[META_SLING] !== record) {
        throw new Error('did not read back');
      }
      return { launched: true };
    } catch (err) {
      return { launched: true, recordError: `${META_SLING} not recorded for ${id}: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  private async doRelaunch(id: string): Promise<RelaunchResult> {
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuseRelaunch('command-shadowed', shadowed.join('; '));
    }
    const issue = await this.backend.show(id);
    if (issue.status === 'closed' || !(issue.labels ?? []).includes(LABEL_RUNNING)) {
      return refuseRelaunch('not-relaunchable', `${id} is not session-lost (use Input needed, Send back, Take over or Set aside)`);
    }
    if (this.terminals.isLive(id)) {
      return refuseRelaunch('session-live', `${id} still has a live session`);
    }
    // The claim guard matches the session's own id against dispatch_session (bw-qwbh), so the relaunched
    // session needs a fresh id that is recorded, and read back, before it starts.
    const sessionId = this.newSessionId();
    await this.backend.setMetadata(id, META_DISPATCH_SESSION, sessionId);
    const back = await this.backend.show(id);
    if (back.metadata?.[META_DISPATCH_SESSION] !== sessionId) {
      throw new Error(`${META_DISPATCH_SESSION} not recorded for ${id}: did not read back`);
    }
    await this.backend.setMetadata(id, META_DISPATCH_STARTED_AT, new Date().toISOString());
    const cwd = worktreeOf(issue);
    if (cwd !== undefined) {
      await this.repairDependencies(id, cwd);
    }
    this.terminals.open(id, this.commandFor(id, sessionId, true), cwd);
    return { launched: true };
  }

  /**
   * The session command line: the override with `{id}` (and `{session}`, `{permissions}`) substituted, else `claude` running
   * /bw-dispatch under the chosen session id. Both are already safe. In terminal mode (bw-zfkb.2), or for any relaunch
   * regardless of mode (bw-efpv: a relaunch always opens a real terminal), it is interactive (no `-p`) and carries the
   * permission flags, asked for without a session id: an interactive session asks in its own terminal, so it gets no
   * ask config and no prompt tool. A non-relaunch background-mode session is `claude -p` with the session-scoped flags.
   */
  private commandFor(id: string, sessionId?: string, interactive = false): string {
    const terminal = this.sessionMode() === 'terminal';
    const flagSession = terminal ? undefined : sessionId;
    const override = this.sessionCommand();
    if (override !== undefined) {
      return override.split('{id}').join(id).split('{session}').join(sessionId ?? '').split('{permissions}').join(this.permissionFlags(id, flagSession)).split('{handoff}').join(this.handoffPath() ?? '');
    }
    if ((terminal || interactive) && sessionId !== undefined) {
      return `claude ${this.permissionFlags(id)} --session-id ${sessionId} "/${DISPATCH_COMMAND} ${id}${this.handoffArg()}"`;
    }
    return sessionId === undefined
      ? `claude "/${DISPATCH_COMMAND} ${id}${this.handoffArg()}"`
      : `claude -p ${this.permissionFlags(id, sessionId)} --session-id ${sessionId} "/${DISPATCH_COMMAND} ${id}${this.handoffArg()}"`;
  }

  private handoffPath(): string | undefined {
    const p = this.handoffScript();
    return p !== undefined && SCRIPT_PATH.test(p) ? p : undefined;
  }

  /** The second argument of /bw-dispatch: where the handoff script lives, so a session in another repo can run it. */
  private handoffArg(): string {
    const p = this.handoffPath();
    return p === undefined ? '' : ` ${p}`;
  }

  private async doResume(id: string, kind: ResumeKind, text: string): Promise<ResumeResult> {
    const said = inert(text);
    if (said === '') {
      return refuseResume('empty-text', kind === 'answer' ? 'The answer is empty' : 'The instructions are empty');
    }
    if (this.sessionCommand() !== undefined) {
      return refuseResume('custom-command', 'A custom beadweaver.lite.sessionCommand cannot be resumed; connect to the session instead');
    }
    const [issue, all] = await Promise.all([this.backend.show(id), this.backend.list()]);
    const from = (issue.labels ?? []).find((l) => RESUME_FROM[kind].includes(l));
    if (issue.status === 'closed' || from === undefined) {
      const what = kind === 'answer' ? 'waiting on an answer or failed verify' : 'ready to merge';
      return refuseResume('not-resumable', `${id} is not ${what}`);
    }
    const found = resumable(issue);
    if (!found.ok) {
      return refuseResume(found.reason, found.message);
    }
    // bw-eptd.2: the session stays alive, idle at its prompt, after its handoff; the resume replaces it (`open` disposes
    // the old terminal), and it already holds its own slot, so it is not counted against the cap here.
    const max = this.maxSessions();
    const running = this.slotsUsed(all.filter((b) => isHeld(b) && b.id !== id));
    if (running >= max) {
      return refuseResume('cap', `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)`);
    }
    const failure = kind === 'answer' && isFailureWait(issue);
    const prompt = promptFor(
      kind,
      failure,
      said,
      failure ? verifyLogPathOf(issue.metadata?.[META_VERIFY]) : undefined,
      failure ? metaText(issue.metadata?.[META_FAILURE_REASON]) : undefined,
    );
    await this.repairDependencies(id, found.cwd);
    if (this.terminals.isLive(id)) {
      // The handed-off session, still idle at its prompt (bw-eptd.2): close it, so only the resumed process runs on its transcript (bw-eekp).
      await this.terminals.stop(id);
    }
    // One write: the bead is never briefly without a dispatch label, nor seen with two (bw-yyag).
    await this.backend.setMetadata(id, META_DISPATCH_STARTED_AT, new Date().toISOString()); // before the label (bw-aakp)
    await this.backend.relabel(id, LABEL_RUNNING, [from]);
    try {
      if (this.sessionMode() === 'terminal') {
        // bw-zfkb.4: the interactive equivalent, flags asked for without a session id like a terminal launch (it asks in its own terminal).
        this.terminals.open(id, `claude ${this.permissionFlags(id)} --resume ${found.session} "${prompt}"`, found.cwd);
      } else {
        this.terminals.startProcess(id, `claude -p ${this.permissionFlags(id, found.session)} --resume ${found.session} "${prompt}"`, found.cwd);
      }
    } catch (err) {
      await this.backend.relabel(id, from, [LABEL_RUNNING]);
      await this.restoreStamp(id, issue);
      throw err;
    }
    return { resumed: true };
  }

  /** Puts `dispatch_started_at` back to what `before` had (a start that failed has no session to stamp). */
  private async restoreStamp(id: string, before: Issue): Promise<void> {
    const prior = before.metadata?.[META_DISPATCH_STARTED_AT];
    if (typeof prior === 'string') {
      await this.backend.setMetadata(id, META_DISPATCH_STARTED_AT, prior);
    } else {
      await this.backend.unsetMetadata(id, META_DISPATCH_STARTED_AT);
    }
  }

  /** How many of `held` hold a session slot: a running or retrying label, or a live session terminal (bw-eptd.2: one waiting on the human, or idle after its handoff, still counts). */
  private slotsUsed(held: readonly Issue[]): number {
    return held.filter((b) => usesSlot(b) || this.terminals.isLive(b.id)).length;
  }

  /**
   * `beadweaver.pools`, plus who uses each right now among `held` (bw-hjrn.4): the slot-holding beads, and for a
   * `pool:plan-*` pool also any dispatched bead not yet merged (`poolOccupancy`, bw-sstr.2).
   */
  private poolAvailability(held: readonly Issue[]): PoolAvailability {
    return { sizes: this.pools(), ...poolOccupancy(held) };
  }

  private async doTakeover(id: string, connectAfter: boolean): Promise<TakeoverResult> {
    const issue = await this.backend.show(id);
    const labels = (issue.labels ?? []).filter(isDispatchLabel);
    if (labels.length === 0) {
      return { tookOver: false, reason: 'not-dispatched', message: `${id} carries no dispatch-* label` };
    }
    if (labels.includes(LABEL_HUMAN)) {
      this.terminals.focus(id);
      return { tookOver: true };
    }
    // What the contract allows (bw-rdcs.9): a bead waiting on the human needs no terminal (its session has ended);
    // a running one is taken over by attaching to its live terminal. Queued, retrying, merging and cleanup-pending are the system's.
    const waiting = labels.some((l) => TAKEOVER_WAITING.includes(l));
    if (!waiting && !labels.includes(LABEL_RUNNING)) {
      return { tookOver: false, reason: 'not-takeable', message: `${id} is ${labels.join(', ')}: the system still has it, so there is nothing to take over` };
    }
    const focused = this.terminals.focus(id);
    if (!waiting && !focused) {
      return { tookOver: false, reason: 'no-terminal', message: `no session terminal is open for ${id}` };
    }
    // One write: a bead is never briefly without a dispatch label while a session lives, nor seen with two (bw-yyag).
    await this.backend.relabel(id, LABEL_HUMAN, labels);
    // Release the old session's claim the way bd-session-release.js does (bw-fgba): bd's own `--claim` refuses an
    // in_progress bead, so without this a fresh /bead session could not claim what the human just took over.
    // dispatch_session stays: Connect below resumes it, and Hand back to system needs the sling record.
    await this.backend.setStatus(id, 'open');
    if (issue.metadata?.[META_SESSION_ID] !== undefined) {
      await this.backend.unsetMetadata(id, META_SESSION_ID);
    }
    // A manual-submit bead (bw-rdcs.19/.20) never carries a dispatch_session, so connect() can only ever
    // refuse here (bw-seub AC1): skip the attempt instead of calling it only to swallow the refusal.
    if (connectAfter && waiting && hasDispatchSessionMeta(issue)) {
      // A waiting bead has no live terminal to focus, so give the human one (bw-usvg): best-effort, since the
      // ownership transfer above has already succeeded and a dead session or missing worktree must not undo it.
      try {
        await this.connect(id);
      } catch {
        // swallow: Connect failing is not a reason to roll back the label swap.
      }
    }
    return { tookOver: true };
  }

  /** In session (`dispatch-running`, a live session) only -- a different state (Retrying, Queued, …) has its own way off. */
  private async doStop(id: string): Promise<StopBeadResult> {
    const issue = await this.backend.show(id);
    if (issue.status === 'closed' || !(issue.labels ?? []).includes(LABEL_RUNNING) || !this.terminals.isLive(id)) {
      return { stopped: false, reason: 'not-in-session', message: `${id} is not in session (no live dispatch-running session to stop)` };
    }
    const r = await this.terminals.stop(id);
    return r.stopped ? { stopped: true } : { stopped: false, reason: 'no-session', message: r.message };
  }
}

/** The held states that wait on the human and have no live session: Take over needs no terminal for them. */
const TAKEOVER_WAITING: readonly string[] = [LABEL_WAITING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED, LABEL_NEEDS_MERGE];

function isHeld(b: Issue): boolean {
  return b.status !== 'closed' && (b.labels ?? []).some(isDispatchLabel);
}

/** Counts against `maxSessions` (matching the model's `usesSlot`, src/dispatch/model/dispatch.ts): only a bead with a live or resumed session does — `dispatch-running` or `dispatch-retrying`. */
function usesSlot(b: Issue): boolean {
  return (b.labels ?? []).some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING);
}

function refuse(reason: LaunchRefusal, message: string): LaunchResult {
  return { launched: false, reason, message };
}

function refuseRelaunch(reason: RelaunchRefusal, message: string): RelaunchResult {
  return { launched: false, reason, message };
}

const RESUME_FROM: Record<ResumeKind, string[]> = { answer: [LABEL_WAITING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED], sendBack: [LABEL_NEEDS_MERGE] };

/** The recorded session id and worktree of a bead, if it has usable ones. The id goes into a command line: only a UUID is accepted. */
/** Whether `b` carries a non-blank `dispatch_session` (matching the model's own `hasDispatchSession`, dispatch.ts): the manual-submit path never does, so `doTakeover` knows a best-effort `connect()` could not succeed. */
function hasDispatchSessionMeta(b: Issue): boolean {
  return String(b.metadata?.[META_DISPATCH_SESSION] ?? '').trim() !== '';
}

function resumable(b: Issue): { ok: true; session: string; cwd: string } | { ok: false; reason: 'no-session' | 'no-worktree'; message: string } {
  const session = String(b.metadata?.[META_DISPATCH_SESSION] ?? '').trim();
  if (!SESSION_ID.test(session)) {
    return { ok: false, reason: 'no-session', message: noSessionMessage(b.id, b.metadata) };
  }
  const cwd = worktreeOf(b);
  if (cwd === undefined) {
    return { ok: false, reason: 'no-worktree', message: `${b.id} records no git_worktree_path to resume in` };
  }
  return { ok: true, session, cwd };
}

/** A bd metadata value as trimmed text, or undefined for anything else (absent, blank, non-string). */
function metaText(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.trim() : '';
  return t === '' ? undefined : t;
}

/**
 * `failureReason` (bw-vwgq.2) is `failure_reason` metadata, not `verify`'s own `reason`: a merge-queue
 * land failure (`MergeQueue.stuck`'s paths that pass `one()` no `verify` argument) stamps
 * `failure_reason` without rewriting `verify`, which still holds the result of the verify that passed
 * before the land was attempted -- `verifyLogPathOf` on that stale record names no useful log, and
 * without `failure_reason` here the resumed session would be told only that verification failed, not
 * why, forcing a round trip through the human to ask ("can you give me more details about what is
 * failing here?").
 */
function promptFor(kind: ResumeKind, failure: boolean, said: string, logPath?: string, failureReason?: string): string {
  const tail = 'Continue in this worktree, commit, and write the handoff again.';
  if (kind === 'sendBack') {
    return `The human reviewed your work and sent it back for rework. Instructions: ${said} ${tail}`;
  }
  const reasonNote = failureReason ? ` Failure: ${inert(failureReason)}.` : '';
  const logNote = logPath ? ` Full output: ${inert(logPath)}.` : '';
  return failure
    ? `Verification of this bead failed and the human has answered.${reasonNote}${logNote} Answer: ${said} ${tail}`
    : `The human answered your question. Answer: ${said} ${tail}`;
}

/**
 * What a Connect terminal (and so Take over, which connects) appends to the resumed session's system prompt (bw-jwpk).
 * Answer and Send back end their prompt with promptFor's tail; a session the human resumes directly gets no prompt at
 * all, so on bw-zsxw it did the literal edit asked of it and ended without rewriting its handoff, and the end-of-session
 * verify re-read the stale needs-input handoff and failed the bead again. A system prompt, not a first message: Connect
 * hands the terminal to a human, so the session must not start a turn on its own. Shell-inert (`inert`), like promptFor.
 */
export function resumeReminder(id: string, handoffScript?: string): string {
  const script = handoffScript ?? 'scripts/dispatch/handoff.js';
  return `The human resumed this dispatched session for ${id} directly (Beadweaver Take over or Connect). Do what they ask. Before you end any turn in which you changed something, commit in this worktree and run the handoff script again (node ${script} ${id} handoff.json) with an outcome that reflects the work as it now stands: the dispatcher reads only the latest handoff, so a stale one fails the bead again.`;
}

function refuseResume(reason: ResumeRefusal, message: string): ResumeResult {
  return { resumed: false, reason, message };
}

/** The directory a held bead's earlier session worked in; undefined for a bead that has none yet. */
function worktreeOf(b: Issue): string | undefined {
  const wt = b.metadata?.git_worktree_path;
  return typeof wt === 'string' && wt !== '' ? wt : undefined;
}
