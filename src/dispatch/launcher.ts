/**
 * Launch (docs/design/conventions.md#lifecycle): the only extension code that sets `dispatch-running` (the kit's
 * `/bead` claim is the other, bw-eptd.6). No `vscode` import — the terminal side is a port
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
import type { BillingMode } from './billingMode';
import type { NoBoundaryLaunch } from '../settings/projectSettings';
import { BranchCheckedOutError } from './branchCheckout';
import { DETECTION_ONLY } from './boundary';
import { BackendError, Issue, IssueBackend, MessageResult, StopResult } from '../backend/types';
import { traceAsync } from '../metrics/trace';
import {
  DISPATCH_COMMAND,
  PLUGIN_NAME,
  encodeSling,
  isDispatchLabel,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  META_BILLING_MODE,
  META_FAILURE_REASON,
  META_DISPATCH_SESSION,
  META_DISPATCH_STARTED_AT,
  META_DISPATCH_WAIT_REASON,
  noSessionMessage,
  META_RETRY_COUNT,
  META_SESSION_BOUNDARY,
  META_SESSION_ID,
  META_SLING,
  META_WAITING_REASON,
  waitingLabelOf,
  SlingRecord,
  poolFromWaitReason,
  WAIT_REASON_BLOCKED,
  WAIT_REASON_SESSIONS,
  waitReasonPool,
} from './conventions';
import { markWaiting, transition, transitionInOneWrite, undoTransition } from './lifecycle';
import type { ConfigFinding } from './configConflicts';
import type { FolderTrustResult } from './folderTrust';
import type { LaunchHold } from '../gates/launchGate';
import { checkEligibility, fullPool, PoolAvailability, poolOccupancy } from './eligibility';
import { effectiveBlockers } from './epicSling';
import { enqueueChanges, notEnqueueable } from './enqueue';
import { slotsUsed } from './slots';
import type { EventSink } from './events';
import { inert, MAX_TYPED, SESSION_ID, sessionNameFlag } from './retry';
import { neverStartedMessage, sessionNeverStarted, TranscriptCheck } from './sessionStarted';

export type LauncherBackend = Pick<IssueBackend, 'ready' | 'list' | 'show' | 'addLabel' | 'removeLabel' | 'relabel' | 'setMetadata' | 'update' | 'updateMany' | 'unsetMetadata' | 'setStatus'>;

/** The terminal side. `open` may throw (`cwd` overrides the default directory); `focus` returns false when no live session terminal exists for the bead. */
export interface SessionTerminals {
  /** Every Lite session is the interactive Claude Code TUI in a `bead <id>` terminal, hidden until shown (bw-eptd.2, bw-eptd.7). */
  open(beadId: string, command: string, cwd?: string): void;
  /** Open a plain, visible terminal running `command` in `cwd`, else the default directory (Explain the cost, bw-uzkw.4): not a session, so its end triggers nothing. May throw. */
  openPlain(beadId: string, command: string, cwd?: string): void;
  focus(beadId: string): boolean;
  /** Show session (bw-eptd.2): reveal the bead's live session terminal; false when it has none. */
  show(beadId: string): boolean;
  /** Hide session (bw-eptd.2): put the bead's live session terminal back out of sight; false when it has none. */
  hide(beadId: string): boolean;
  /** Whether the bead has a session terminal that has not ended. */
  isLive(beadId: string): boolean;
  /** `SessionControl.stop` (bw-smgt.4): soft-cancel the bead's live session, touching no bead field. */
  stop(beadId: string): Promise<StopResult>;
  /** `SessionControl.message` (bw-eptd.4): type `text` into the bead's live session terminal. Absent: Show session sends no prompt to a live one. */
  message?(beadId: string, text: string): Promise<MessageResult>;
}

/** A bead's own branch and worktree (the git side of sling). */
export interface BeadWorkspace {
  branch: string;
  /** Forward-slash path of the worktree. */
  path: string;
  /** What this `ensure` call created; absent or false means it was already there and is not this launch's to remove. */
  created?: { branch: boolean; worktree: boolean };
  /** Why the new branch was not cut from a fresh origin tip (fetch failed, local main ahead), or which tip it was cut from when local lagged (bw-vftd). */
  startNote?: string;
}
export interface BeadWorkspaces {
  /** Create `bead/<id>` and `.beads/worktrees/<id>`, or reuse them if they exist. */
  ensure(beadId: string): Promise<BeadWorkspace>;
  /** Remove what `ensure` reported creating (a failed sling's rollback); never anything that existed before. */
  discard(workspace: BeadWorkspace): Promise<void>;
  /**
   * Push the bead branch to origin from its worktree; resolves with the tip pushed, nothing when there is no origin.
   * A plain push (branchPush.ts): a bead branch is append-only, so it is always a fast-forward (bw-mjzh.6).
   */
  push(branch: string, cwd: string): Promise<string | void>;
}

export type LaunchRefusal = 'not-ready' | 'ineligible' | 'cap' | 'command-shadowed' | 'store-unsafe' | 'config-blocked' | 'branch-checked-out' | 'untrusted' | 'handoff-script-missing' | 'no-verification' | 'no-boundary' | 'not-signed-in';
export type RelaunchRefusal = 'not-relaunchable' | 'session-live' | 'command-shadowed' | 'handoff-script-missing' | 'no-verification' | 'no-boundary';

/** Asked before a session starts (bw-dhns.11): what the user's setting says, and why the OS boundary cannot be set up (undefined: it can). */
export interface BoundaryGate {
  /** The user's `sessionBoundary` is `off` (bw-dhns.6): sessions start unbounded and nothing is set up. */
  off?(): boolean;
  onUnavailable(): NoBoundaryLaunch;
  whyUnavailable(): Promise<string | undefined>;
  /** What `session_boundary` records for a session started under it (bw-dhns.7); a function is asked after `whyUnavailable`. */
  name: string | (() => string);
  /** Whether a `sessionCommand` of the user's still runs inside it; default: it keeps the launch flags. */
  carries?(override: string): boolean;
  /**
   * What a session under it needs of the user before any can start (bw-rjhq: on Windows, a sign-in of its own); asked
   * only when the session will be bounded. Not ok: nothing is started or written, and `message` says why.
   */
  signIn?(): Promise<{ ok: true } | { ok: false; message: string }>;
}

/** `show` (Start session, bw-eptd.6): open the session's terminal shown, not out of sight. A bead the cap queues starts out of sight later. */
export interface LaunchOptions {
  show?: boolean;
}

/** What the dispatch model knew when it picked this bead; recorded in the sling record. */
export type SlingContext = Pick<SlingRecord, 'rank' | 'score'>;

/** `recordError` is set when the launch happened but its sling record could not be written or read back. `queued` is set when the cap
 * left no slot: the bead is `dispatch-queued`, not started, and the wait queue starts it once a slot frees (bw-hjrn.3). */
export type LaunchResult = { launched: true; recordError?: string; queued?: boolean } | { launched: false; reason: LaunchRefusal; message: string };
/** The wait queue's own result for starting a bead that was already `dispatch-queued` (bw-hjrn.3; `pool` added bw-hjrn.4). */
export type StartQueuedResult = { started: true } | { started: false; reason: 'not-queued' | 'cap' | 'blocked' | 'pool' | 'checked-out' | 'handoff-script-missing' | 'no-verification' | 'no-boundary'; message: string; /** The bead's own wait reason (bw-ayyu): the key the wait queue reports a still-queued line once per change of. */ waitReason?: string };
/** Sling epic's enqueue (bw-pbhb): what was recorded `dispatch-queued` in the one write, and what was refused, by id. */
export interface EnqueueManyResult {
  enqueued: string[];
  refused: { id: string; reason: LaunchRefusal; message: string }[];
}
/** A relaunch writes no sling record: the bead keeps the one from its first launch. */
export type RelaunchResult = { launched: true } | { launched: false; reason: RelaunchRefusal; message: string };
export type ExplainCostResult = { launched: true } | { launched: false; reason: 'session-live' | 'session-shown'; message: string };
export type OutputTarget = { ok: true; session: string; cwd: string } | { ok: false; reason: 'not-viewable' | 'no-session' | 'no-worktree'; message: string };
/** Show session (bw-eptd.2): `resumed` when no session was live, so a new one was opened on the bead's `dispatch_session`. */
export type ShowSessionResult =
  | { shown: true; resumed: boolean }
  | { shown: false; reason: 'closed' | 'custom-command' | 'no-session' | 'no-worktree' | 'never-started'; message: string };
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
    throw new BackendError('command-failed', `Not a valid bead id:${id}`);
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
     * build commands. An interactive session asks in its own terminal, so there is no ask config (bw-eptd.7). Called right
     * before each session starts.
     */
    private readonly permissionFlags: (beadId: string, resume?: boolean, boundary?: string) => string = () => dispatchPermissionFlags([]),
    /** Absolute path of the handoff script shipped with the extension (bw-rdcs.16); undefined when it is not known or not shell-inert. */
    private readonly handoffScript: () => string | undefined = () => undefined,
    /** Store preflight (bw-chny): rejects with a BackendError when bd's effective store differs from the declared one or cannot be opened. */
    private readonly storeCheck: () => Promise<void> = async () => undefined,
    /** The cockpit event log (bw-vayz.3): a `sling` event per launched session. */
    private readonly events?: EventSink,
    /** Dependency self-healing (bw-ayun): checked, and repaired if needed, in the worktree right before each session start. */
    private readonly dependencyRepair: DependencyRepairCheck = async () => ({ repaired: false, ok: true }),
    /** `beadweaver.pools` (name -> max concurrent beads), read at each launch (bw-hjrn.4, rule 4). No pools configured, no pool check. */
    private readonly pools: () => Readonly<Record<string, number>> = () => ({}),
    /** How a session launched now is billed (bw-stxq.1, billingMode.ts `classifyBilling`), read at each claim; undefined records nothing. */
    private readonly billingMode: () => BillingMode | undefined = () => undefined,
    /** Global-config preflight (bw-memb, clean-install.md section 5): findings are reported by the caller; a `blocks` one refuses the launch. Read-only. */
    private readonly configCheck: () => Promise<ConfigFinding[]> = async () => [],
    /** The slash command a session runs (bw-dfsv.3): `bw-dispatch`, or the plugin's own in Stealth, where nothing is installed into the repo. */
    private readonly dispatchCommand: () => string = () => `${PLUGIN_NAME}:${DISPATCH_COMMAND}`,
    /** The Launch gate (bw-uvke.12): why a bead is held until a human approves its launch; undefined when no gate is read (nothing is held). */
    private readonly launchHold: () => ((issue: Issue) => LaunchHold | undefined) | undefined = () => undefined,
    /** Folder trust (bw-znky, folderTrust.ts): ok when Claude Code trusts the session folder, or the human just trusted it; not ok when they declined. Default: always ok. */
    private readonly folderTrust: (cwd: string) => Promise<FolderTrustResult> = async () => ({ ok: true }),
    /**
     * Why no handoff script can be passed as $1 (bw-czub): the extension could not stage its scripts. Undefined when fine (the
     * default). A session launched without one cannot write its handoff, so the launch is refused with a named reason instead.
     */
    private readonly handoffMissing: () => string | undefined = () => undefined,
    /** Whether the recorded session ever wrote a transcript (bw-jrmm, sessionStarted.ts): Show Session resumes only one that did. Default: assume so. */
    private readonly hasTranscript: TranscriptCheck = () => true,
    /**
     * Why no launch may start (bw-thax.3): the project's gate commands are empty, so verify would fail after the work was done.
     * Undefined when they are set (the default: nothing is checked). The message names the one action, "Set up verification".
     */
    private readonly verificationMissing: () => string | undefined = () => undefined,
    /**
     * Records what is outside the worktree before the session starts (bw-dhns.1, outsideChanges.ts), for verify to
     * compare. `keep`: a relaunch, which is measured from the bead's first baseline.
     */
    private readonly recordBaseline: (id: string, worktree: string, session: string, keep: boolean) => Promise<void> = async () => undefined,
    /** The OS boundary (bw-dhns.11). The default starts every session with detection only. */
    private readonly boundary: BoundaryGate = { onUnavailable: () => 'detectOnly', whyUnavailable: async () => undefined, name: DETECTION_ONLY },
  ) {}

  /** The `session_boundary` entry (bw-dhns.7): what bounds the session started now. A `sessionCommand` without the launch flags has none. */
  private async boundaryEntry(): Promise<Record<string, string>> {
    const name = (await this.bounded()) ? this.boundary.name : DETECTION_ONLY;
    return { [META_SESSION_BOUNDARY]: typeof name === 'function' ? name() : name };
  }

  /** Whether a session started now runs under the OS boundary. */
  private async bounded(): Promise<boolean> {
    const override = this.sessionCommand();
    const carried = override === undefined || (this.boundary.carries?.(override) ?? override.includes('{permissions}'));
    return carried && !this.boundary.off?.() && (await this.boundary.whyUnavailable()) === undefined;
  }

  /**
   * Why no session may start for want of the sign-in a bounded session needs (bw-rjhq); the user is asked to sign in
   * here. Before any sling is queued or claimed, so a bead the wait queue starts later is signed in already, and outside
   * the launch queue, so no other bead waits behind a sign-in.
   */
  private async signInMissing(): Promise<string | undefined> {
    if (this.boundary.signIn === undefined || !(await this.bounded())) {
      return undefined;
    }
    const signedIn = await this.boundary.signIn();
    return signedIn.ok ? undefined : signedIn.message;
  }

  /** Why no session may start for want of an OS boundary: it cannot be set up and the user's `onNoBoundary` is `refuse`. */
  private async boundaryMissing(): Promise<string | undefined> {
    if (this.boundary.off?.() || this.boundary.onUnavailable() !== 'refuse') {
      return undefined;
    }
    const why = await this.boundary.whyUnavailable();
    return why === undefined
      ? undefined
      : `No session was started: ${why}, and the setting onNoBoundary is "refuse". Set it to "detectOnly" in ~/.beadweaver/settings.json or the project's local settings file to start with detection only.`;
  }

  /** A launch never fails over its baseline: verify then says the changes were not checked. */
  private async baseline(id: string, worktree: string, session: string, keep = false): Promise<void> {
    try {
      await this.recordBaseline(id, worktree, session, keep);
    } catch {
      // reported by verify as "no baseline was recorded"
    }
  }

  /** The refusal message when this launch would carry no handoff script, else undefined. A `sessionCommand` override runs its own command. */
  private missingHandoff(): string | undefined {
    return this.sessionCommand() === undefined ? this.handoffMissing() : undefined;
  }

  /** The claim's `billing_mode` entry, or nothing when the mode is not known. */
  private billingEntry(): Record<string, string> {
    const mode = this.billingMode();
    return mode === undefined ? {} : { [META_BILLING_MODE]: mode };
  }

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
  async launch(id: string, context: SlingContext = {}, onProgress?: (phase: string) => void, opts: LaunchOptions = {}): Promise<LaunchResult> {
    safeId(id);
    const noSignIn = await this.signInMissing();
    if (noSignIn !== undefined) {
      return refuse('not-signed-in', noSignIn);
    }
    const blocking = this.busyWith;
    if (blocking !== undefined && blocking !== id) {
      onProgress?.(`Waiting for ${blocking}`);
    }
    let turn!: () => void;
    const waited = new Promise<void>((r) => (turn = r));
    void step('waiting for its turn', () => waited);
    return this.serialized(async () => {
      turn();
      this.busyWith = id;
      try {
        return await this.launchWithPhaseEvents(id, context, onProgress, opts);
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
  private async launchWithPhaseEvents(id: string, context: SlingContext, onProgress: ((phase: string) => void) | undefined, opts: LaunchOptions): Promise<LaunchResult> {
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
      const result = await this.doLaunch(id, context, report, opts);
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

  /** A new session for a held bead whose session is gone: session-lost (`dispatch-running`, no terminal). A bead with a recorded session is brought forward instead (Show Session, `showSession`). */
  /** `stopped` (bw-cymg): the session went idle with no handoff, so a live terminal does not refuse the relaunch. */
  async relaunch(id: string, opts: { stopped?: boolean } = {}): Promise<RelaunchResult> {
    safeId(id);
    return this.serialized(() => this.doRelaunch(id, opts.stopped));
  }

  /**
  /**
   * Explain the cost (bw-uzkw.4, docs/design/dispatch-views.md#why-section): one interactive `/explain-cost <id>`
   * session in a visible terminal, in the bead's worktree when it still exists, else the workspace root. Dispatched,
   * manual and merged beads alike. Refused while the bead has a live session. Started
   * through `openPlain`, never `open`: that registers the terminal as the bead's own session, whose
   * end runs the session-end chain (push, verify, retry) -- an investigation ending must not re-verify the bead it
   * read. Writes nothing itself; the session's `explain-cost-write.js` is the only writer of `cost_explanation`.
   * @param opts.exists whether a directory exists (the recorded worktree is gone once a merged bead is cleaned up)
   */
  async explainCost(id: string, opts: { exists?: (dir: string) => boolean } = {}): Promise<ExplainCostResult> {
    safeId(id);
    return this.serialized(async () => {
      const issue = await this.backend.show(id);
      if (this.terminals.isLive(id)) {
        return { launched: false, reason: 'session-live', message: liveSessionMessage(id, 'Explain the cost') };
      }
      const worktree = worktreeOf(issue);
      const cwd = worktree !== undefined && (opts.exists?.(worktree) ?? true) ? worktree : undefined;
      this.terminals.openPlain(id, explainCostCommand(id), cwd);
      return { launched: true };
    });
  }

  /**
   * View output (bw-eekp): which transcript to read for the bead's recorded session. Read-only: starts no process, opens no
   * terminal, writes nothing, and is fine while the session is live.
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
   * Show Session (bw-eptd.2, bw-eptd.7): reveal the bead's live session terminal. With none live, rebuild the seeded
   * session: a new `bead <id>` terminal resuming the bead's own `dispatch_session` in its worktree, shown. Writes no bead
   * field; the rebuilt session is registered, so it counts against `maxSessions` and Hide session puts it away again. The
   * human asked to see it, so the cap is not checked first. A rebuilt session is told, in its system prompt, to write the
   * handoff again after any change (`resumeReminder`): its next handoff is what gets verified.
   *
   * `prompt` (bw-eptd.11, Verify now on a session with nothing it can re-check; bw-beyk, a decision's option or
   * Discuss): its next message, reduced to an inert character set like every other prompt -- typed into the live
   * terminal, or the rebuilt session's first prompt. One longer than `MAX_TYPED` would sit unsent in the live TUI
   * (bw-dvgg), so it replaces the live terminal with a resume carrying it, as a rebuilt session does; only when that
   * cannot be built is it typed in after all. The caller decides the session is not mid-turn; this only delivers it.
   */
  async showSession(id: string, opts: { prompt?: string } = {}): Promise<ShowSessionResult> {
    safeId(id);
    const said = opts.prompt === undefined ? '' : inert(opts.prompt);
    return this.serialized(async () => {
      const typeIn = async (): Promise<ShowSessionResult | undefined> => {
        if (!this.terminals.show(id)) {
          return undefined;
        }
        if (said !== '') {
          await this.terminals.message?.(id, said);
        }
        return { shown: true, resumed: false };
      };
      const refused = async (r: ShowSessionResult): Promise<ShowSessionResult> => (await typeIn()) ?? r;
      if (said.length <= MAX_TYPED) {
        const shown = await typeIn();
        if (shown !== undefined) {
          return shown;
        }
      }
      const issue = await this.backend.show(id);
      if (issue.status === 'closed') {
        return refused({ shown: false, reason: 'closed', message: `${id} is closed` });
      }
      if (this.sessionCommand() !== undefined) {
        return refused({ shown: false, reason: 'custom-command', message: `${id} has no live session, and a custom beadweaver.lite.sessionCommand cannot be resumed` });
      }
      const found = resumable(issue);
      if (!found.ok) {
        return refused({ shown: false, reason: found.reason, message: found.message });
      }
      if (!this.hasTranscript(found.cwd, found.session)) {
        return refused({ shown: false, reason: 'never-started', message: neverStartedMessage(id) });
      }
      this.terminals.open(id, `claude ${this.permissionFlags(id, true)} ${sessionNameFlag(id)} --resume ${found.session} --append-system-prompt "${resumeReminder(id, this.handoffPath())}"${said === '' ? '' : ` "${said}"`}`, found.cwd);
      this.terminals.show(id);
      return { shown: true, resumed: true };
    });
  }

  /** Hide session (bw-eptd.2): put the bead's live session terminal back out of sight; it keeps running. */
  async hideSession(id: string): Promise<HideSessionResult> {
    safeId(id);
    return this.terminals.hide(id) ? { hidden: true } : { hidden: false, reason: 'no-session', message: `${id} has no live session to hide` };
  }

  /**
   * Sling epic's enqueue (bw-pbhb): record every one of `ids` as `dispatch-queued` in ONE bd write (`enqueue.ts`), from
   * `all`, the snapshot the caller already holds -- no read, no worktree, no session. The wait queue starts them as
   * their blockers close and slots free; a restart before or after this returns loses nothing, since the queued state
   * is the record (`enqueueRepairs` finishes a write that died part way). Not serialized behind a launch in progress:
   * it only touches beads that are open and undispatched, which a launch of another bead never is. The store check is
   * `preflight`, run while the human reads the preview, so it is not paid for here.
   */
  async enqueueMany(ids: readonly string[], all: readonly Issue[]): Promise<EnqueueManyResult> {
    ids.forEach(safeId);
    const refuseAll = (reason: LaunchRefusal, message: string): EnqueueManyResult => ({ enqueued: [], refused: ids.map((id) => ({ id, reason, message })) });
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuseAll('command-shadowed', shadowed.join('; '));
    }
    const noScript = this.missingHandoff();
    if (noScript !== undefined) {
      return refuseAll('handoff-script-missing', noScript);
    }
    const noVerification = this.verificationMissing();
    if (noVerification !== undefined) {
      return refuseAll('no-verification', noVerification);
    }
    const noBoundary = await this.boundaryMissing();
    if (noBoundary !== undefined) {
      return refuseAll('no-boundary', noBoundary);
    }
    const noSignIn = await this.signInMissing();
    if (noSignIn !== undefined) {
      return refuseAll('not-signed-in', noSignIn);
    }
    const blocking = (await this.configCheck()).filter((f) => f.severity === 'blocks');
    if (blocking.length > 0) {
      return refuseAll('config-blocked', blocking.map((f) => f.message).join('; '));
    }
    const byId = new Map(all.map((i): [string, Issue] => [i.id, i]));
    const refused: EnqueueManyResult['refused'] = [];
    const ok: string[] = [];
    for (const id of ids) {
      const issue = byId.get(id);
      const why = notEnqueueable(issue, id);
      if (why !== undefined) {
        refused.push({ id, reason: 'not-ready', message: why });
        continue;
      }
      const { ineligible } = checkEligibility([issue!], undefined, this.launchHold());
      if (ineligible.length > 0) {
        refused.push({ id, reason: 'ineligible', message: `${id} is not eligible: ${ineligible[0].reasons.map((r) => r.message).join('; ')}` });
        continue;
      }
      ok.push(id);
    }
    if (ok.length === 0) {
      return { enqueued: [], refused };
    }
    const changes = enqueueChanges(ok, new Date().toISOString());
    let enqueued = ok;
    try {
      if (this.backend.updateMany) {
        await this.backend.updateMany(ok, changes, { ifStatus: 'open' });
      } else {
        for (const id of ok) {
          await this.backend.update(id, changes);
        }
      }
    } catch (err) {
      // bd applies ids one at a time and may have written some before failing: read back what landed, report the rest.
      let fresh: Issue[];
      try {
        fresh = await this.backend.list();
      } catch {
        throw err;
      }
      const now = new Map(fresh.map((i): [string, Issue] => [i.id, i]));
      enqueued = ok.filter((id) => (now.get(id)?.labels ?? []).includes(LABEL_QUEUED));
      for (const id of ok.filter((i) => !enqueued.includes(i))) {
        refused.push({ id, reason: 'not-ready', message: `${id} was not queued: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    // Display-only history: written after the enqueue has returned, never in front of it (each is a bd write).
    for (const id of enqueued) {
      void (async () => {
        await this.events?.record(id, { kind: 'sling' });
        await this.events?.record(id, { kind: 'state', to: 'queued', source: 'observed', cause: 'sling' });
      })().catch(() => undefined);
    }
    return { enqueued, refused };
  }

  /** The store check and the config check, now: what `enqueueMany` leaves out of its one-second budget, asked while the human reads the preview. Undefined when fine. */
  async preflight(): Promise<string | undefined> {
    try {
      await this.storeCheck();
    } catch (e) {
      if (e instanceof BackendError) {
        return e.message;
      }
      throw e;
    }
    return undefined;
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

  private async doLaunch(id: string, context: SlingContext, onProgress: ((phase: string) => void) | undefined, opts: LaunchOptions): Promise<LaunchResult> {
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuse('command-shadowed', shadowed.join('; '));
    }
    const noScript = this.missingHandoff();
    if (noScript !== undefined) {
      return refuse('handoff-script-missing', noScript);
    }
    const noVerification = this.verificationMissing();
    if (noVerification !== undefined) {
      return refuse('no-verification', noVerification);
    }
    const noBoundary = await step('boundary check', () => this.boundaryMissing());
    if (noBoundary !== undefined) {
      return refuse('no-boundary', noBoundary);
    }
    onProgress?.('Checking the store');
    try {
      await step('store check', () => this.storeCheck());
    } catch (e) {
      if (e instanceof BackendError) {
        return refuse('store-unsafe', e.message);
      }
      throw e;
    }
    const blocking = (await step('config and sign-in check', () => this.configCheck())).filter((f) => f.severity === 'blocks');
    if (blocking.length > 0) {
      return refuse('config-blocked', blocking.map((f) => f.message).join('; '));
    }
    onProgress?.('Checking eligibility');
    const [ready, all] = await step('eligibility', () => Promise.all([this.backend.ready(), this.backend.list()]));
    const held = all.filter(isHeld);

    const target = ready.find((b) => b.id === id);
    if (!target) {
      // bw-fuzw: an open bead held back only by its blockers is queued behind them; the wait queue starts it once they close.
      // Its own or inherited from its parent chain (bw-ukrn), as bd ready judges it.
      const waiting = all.find((b) => b.id === id);
      if (waiting && waiting.status === 'open' && !(waiting.labels ?? []).some(isDispatchLabel) && effectiveBlockers(waiting, all).length > 0) {
        const { ineligible } = checkEligibility([waiting], undefined, this.launchHold());
        if (ineligible.length > 0) {
          return refuse('ineligible', `${id} is not eligible: ${ineligible[0].reasons.map((r) => r.message).join('; ')}`);
        }
        return this.enqueue(id, waiting, context, WAIT_REASON_BLOCKED);
      }
      return refuse('not-ready', `${id} is not ready (not open, blocked, or unknown)`);
    }
    const { ineligible } = checkEligibility([target], this.poolAvailability(held), this.launchHold());
    if (ineligible.length > 0) {
      const reasons = ineligible[0].reasons;
      const hard = reasons.filter((r) => r.rule !== 'pool');
      if (hard.length > 0) {
        return refuse('ineligible', `${id} is not eligible: ${reasons.map((r) => r.message).join('; ')}`);
      }
      // bw-hjrn.4 (rule 4): every reason left is 'pool' -- a full resource pool waits, it is not refused.
      const poolReason = reasons.find((r) => r.rule === 'pool')!;
      return this.enqueue(id, target, context, waitReasonPool(poolReason.pool!));
    }
    const max = this.maxSessions();
    const running = this.slotsUsed(held);
    if (running >= max) {
      return this.enqueue(id, target, context, WAIT_REASON_SESSIONS);
    }

    onProgress?.('Creating worktree');
    let workspace: BeadWorkspace;
    try {
      workspace = await step('worktree', () => this.workspaces.ensure(id));
    } catch (e) {
      if (e instanceof BranchCheckedOutError) {
        await this.waitOnCheckout(id, e, []);
        return refuse('branch-checked-out', e.message);
      }
      throw e;
    }
    // bw-znky: Claude Code stops at its folder-trust dialog in a folder it does not trust, so ask the human first.
    // Before the claim: declining leaves the bead exactly as it was (the worktree this call created is removed).
    if (this.sessionCommand() === undefined) {
      const trust = await step('folder trust', () => this.folderTrust(workspace.path));
      if (!trust.ok) {
        const problems = await this.rollBack(id, target, { label: false, status: false, keys: [] }, workspace);
        return refuse('untrusted', problems.length > 0 ? `${trust.message} (cleanup incomplete: ${problems.join('; ')})` : trust.message);
      }
    }
    onProgress?.('Repairing dependencies');
    await step('dependencies', () => this.repairDependencies(id, workspace.path));
    const sessionId = this.newSessionId();
    await step('baseline', () => this.baseline(id, workspace.path, sessionId));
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
      ...this.billingEntry(),
      ...this.slingEntry(context),
      ...(await step('boundary', () => this.boundaryEntry())),
    } as Record<string, string>;
    try {
      await step('claim', () => transitionInOneWrite(this.backend, id, { from: null, to: LABEL_RUNNING, status: 'in_progress', metadata }));
      onProgress?.('Starting session');
      this.terminals.open(id, this.commandFor(id, sessionId, metadata[META_SESSION_BOUNDARY]), workspace.path);
      if (opts.show) {
        // Start session (bw-eptd.6): the human asked to work it with its session, so its terminal is shown at once.
        this.terminals.show(id);
      }
    } catch (err) {
      const problems = await this.rollBack(id, target, await this.claimed(id, target, LABEL_RUNNING, Object.keys(metadata)), workspace);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    return this.recordSling(id, context, 'running');
  }

  /**
   * The bead's branch is checked out in the main checkout (bw-axzc.3): Needs you (`blocked`), the reason naming that
   * checkout and the two ways out. In progress, as any held bead; nothing was created, so there is nothing to roll back.
   */
  private async waitOnCheckout(id: string, err: BranchCheckedOutError, from: readonly string[]): Promise<void> {
    await this.backend.setMetadata(id, META_FAILURE_REASON, err.message);
    await markWaiting(this.backend, id, 'blocked', from);
    await this.backend.setStatus(id, 'in_progress');
  }

  /**
   * A sling that passed every check but the cap (bw-hjrn.3), or that is held back only by open blockers (bw-fuzw):
   * no workspace or session yet, just the queue's own state — `dispatch-queued`, in_progress, `dispatch_wait_reason`
   * (`sessions` or `blocked`) — plus the sling record, same as a real launch. The wait queue (waitQueue.ts) starts it,
   * via `startQueued`, once its blockers are closed and a slot is free.
   */
  private async enqueue(id: string, before: Issue, context: SlingContext, waitReason: string): Promise<LaunchResult> {
    const metadata = { [META_DISPATCH_WAIT_REASON]: waitReason, ...this.slingEntry(context) };
    try {
      // One write (bw-kmvu): the reason, the label, in_progress and the sling record land together, never shown queued without a reason (bw-aakp).
      await transitionInOneWrite(this.backend, id, { from: null, to: LABEL_QUEUED, status: 'in_progress', metadata });
    } catch (err) {
      // bd applies it as one commit, so normally nothing landed; read back what did and undo only that.
      const problems = await this.rollBack(id, before, await this.claimed(id, before, LABEL_QUEUED, Object.keys(metadata)), undefined, LABEL_QUEUED);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    const recorded = await this.recordSling(id, context, 'queued');
    return recorded.launched ? { ...recorded, queued: true } : recorded;
  }

  private async doStartQueued(id: string): Promise<StartQueuedResult> {
    // The blocked-then-unblocked launch (bw-czub): same rule as a fresh sling, before anything is claimed.
    const noScript = this.missingHandoff();
    if (noScript !== undefined) {
      return { started: false, reason: 'handoff-script-missing', message: noScript };
    }
    const noVerification = this.verificationMissing();
    if (noVerification !== undefined) {
      return { started: false, reason: 'no-verification', message: noVerification };
    }
    const noBoundary = await this.boundaryMissing();
    if (noBoundary !== undefined) {
      return { started: false, reason: 'no-boundary', message: noBoundary };
    }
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
      // bw-ayyu: only the bead's own fact is stored; a legacy `held by` value for the same pool is left as it is.
      const reason = waitReasonPool(poolReason.pool!);
      const stored = before.metadata?.[META_DISPATCH_WAIT_REASON];
      if (poolFromWaitReason(typeof stored === 'string' ? stored : undefined) !== poolReason.pool) {
        await this.backend.setMetadata(id, META_DISPATCH_WAIT_REASON, reason);
      }
      return { started: false, reason: 'pool', message: poolReason.message, waitReason: reason };
    }
    const max = this.maxSessions();
    const running = this.slotsUsed(held);
    if (running >= max) {
      // Unblocked (or freed from its pool) now, so what it waits for is a slot: say so (bw-fuzw).
      if (before.metadata?.[META_DISPATCH_WAIT_REASON] !== WAIT_REASON_SESSIONS) {
        await this.backend.setMetadata(id, META_DISPATCH_WAIT_REASON, WAIT_REASON_SESSIONS);
      }
      return { started: false, reason: 'cap', message: `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)`, waitReason: WAIT_REASON_SESSIONS };
    }
    let workspace: BeadWorkspace;
    try {
      workspace = await this.workspaces.ensure(id);
    } catch (e) {
      if (e instanceof BranchCheckedOutError) {
        await this.waitOnCheckout(id, e, [LABEL_QUEUED]);
        return { started: false, reason: 'checked-out', message: e.message };
      }
      throw e;
    }
    await this.repairDependencies(id, workspace.path);
    const sessionId = this.newSessionId();
    await this.baseline(id, workspace.path, sessionId);
    // One write, as a fresh launch's claim (bw-vzhd.14): the bead is never briefly without a dispatch label, nor seen
    // with two (bw-yyag), nor running without `dispatch_started_at` (bw-aakp).
    const metadata = {
      [META_DISPATCH_STARTED_AT]: new Date().toISOString(),
      git_branch: workspace.branch,
      git_worktree_path: workspace.path,
      [META_DISPATCH_SESSION]: sessionId,
      [META_RETRY_COUNT]: '0',
      ...this.billingEntry(),
      ...(await this.boundaryEntry()),
    } as Record<string, string>;
    try {
      await transitionInOneWrite(this.backend, id, { from: LABEL_QUEUED, to: LABEL_RUNNING, metadata });
      this.terminals.open(id, this.commandFor(id, sessionId, metadata[META_SESSION_BOUNDARY]), workspace.path);
    } catch (err) {
      const problems = await this.rollBack(id, before, await this.claimed(id, before, LABEL_RUNNING, Object.keys(metadata)), workspace, LABEL_RUNNING, LABEL_QUEUED);
      if (problems.length > 0 && err instanceof Error) {
        err.message += ` (rollback incomplete: ${problems.join('; ')})`;
      }
      throw err;
    }
    await this.events?.record(id, { kind: 'state', to: 'running', source: 'observed', cause: 'queue-start' }); // bw-aftb.2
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
      await step('label', () => undoTransition(this.backend, id, addedLabel, restoreLabel));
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
  private async recordSling(id: string, context: SlingContext, to: 'running' | 'queued'): Promise<LaunchResult> {
    await this.events?.record(id, { kind: 'sling' }); // bw-vayz.3: the sling happened whether or not its record below is written
    // bw-aftb.2: the label the sling set, observed because the launcher set it itself.
    await this.events?.record(id, { kind: 'state', to, source: 'observed', cause: 'sling' });
    return { launched: true };
  }

  /** The sling record, written by the claim's own `update` (bw-kmvu) so a launch is one write, not a claim plus a record. */
  private slingEntry(context: SlingContext): Record<string, string> {
    return { [META_SLING]: encodeSling({ at: new Date().toISOString(), ...context }) };
  }

  /** A recorded, well-formed session in a recorded worktree that has no transcript on disk (bw-jrmm). */
  private neverStarted(b: Issue): boolean {
    return sessionNeverStarted(b.metadata, this.hasTranscript);
  }

  private async doRelaunch(id: string, stopped = false): Promise<RelaunchResult> {
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuseRelaunch('command-shadowed', shadowed.join('; '));
    }
    const noScript = this.missingHandoff();
    if (noScript !== undefined) {
      return refuseRelaunch('handoff-script-missing', noScript);
    }
    const noVerification = this.verificationMissing();
    if (noVerification !== undefined) {
      return refuseRelaunch('no-verification', noVerification);
    }
    const noBoundary = await this.boundaryMissing();
    if (noBoundary !== undefined) {
      return refuseRelaunch('no-boundary', noBoundary);
    }
    const issue = await this.backend.show(id);
    // Session lost (dispatch-running, no terminal), or Waiting on the user with a recorded session that never wrote a
    // transcript (bw-jrmm): nothing there can be resumed, so Relaunch is the only way to start one.
    const running = (issue.labels ?? []).includes(LABEL_RUNNING);
    const waiting = !running && waitingLabelOf(issue) !== undefined && this.neverStarted(issue);
    if (issue.status === 'closed' || !(running || waiting)) {
      return refuseRelaunch('not-relaunchable', `${id} is not session-lost (use Show Session or Set aside)`);
    }
    // bw-cymg: a stopped session's terminal is still up; `open` below replaces it.
    if (!stopped && this.terminals.isLive(id)) {
      return refuseRelaunch('session-live', `${id} still has a live session`);
    }
    if (waiting) {
      // One write: the label and the reason it replaces (the reason never outlives the wait, bw-xncg.3).
      await transition(this.backend, id, {
        from: (issue.labels ?? []).filter((l) => isDispatchLabel(l) && l !== LABEL_RUNNING),
        to: LABEL_RUNNING,
        ...(issue.metadata?.[META_WAITING_REASON] !== undefined ? { unsetMetadata: [META_WAITING_REASON] } : {}),
      });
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
    // bw-cymg: the old claim would keep attributing its (possibly still running) process to this bead.
    if (issue.metadata?.[META_SESSION_ID] !== undefined) {
      await this.backend.unsetMetadata(id, META_SESSION_ID);
    }
    const boundary = (await this.boundaryEntry())[META_SESSION_BOUNDARY];
    await this.backend.setMetadata(id, META_SESSION_BOUNDARY, boundary);
    const cwd = worktreeOf(issue);
    if (cwd !== undefined) {
      await this.repairDependencies(id, cwd);
      await this.baseline(id, cwd, sessionId, true);
    }
    this.terminals.open(id, this.commandFor(id, sessionId, boundary), cwd);
    return { launched: true };
  }

  /**
   * The session command line: the override with `{id}` (and `{session}`, `{permissions}`) substituted, else the interactive
   * `claude` TUI running /bw-dispatch under the chosen session id, with the permission flags. Both are already safe. There
   * is no `claude -p` background mode (bw-eptd.7): every session asks in its own terminal, so it gets no ask config.
   */
  private commandFor(id: string, sessionId: string, boundary: string): string {
    const override = this.sessionCommand();
    if (override !== undefined) {
      return override.split('{id}').join(id).split('{session}').join(sessionId).split('{permissions}').join(this.permissionFlags(id, false, boundary)).split('{handoff}').join(this.handoffPath() ?? '');
    }
    return `claude ${this.permissionFlags(id, false, boundary)} ${sessionNameFlag(id)} --session-id ${sessionId} "/${this.dispatchCommand()} ${id}${this.handoffArg()}"`;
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

  /** How many of `held` hold a session slot: a running or retrying label, or a live session terminal (bw-eptd.2: one waiting on the human, or idle after its handoff, still counts). */
  private slotsUsed(held: readonly Issue[]): number {
    return slotsUsed(held, (id) => this.terminals.isLive(id));
  }

  /**
   * `beadweaver.pools`, plus who uses each right now among `held` (bw-hjrn.4): the slot-holding beads, and for a
   * `pool:plan-*` pool also any dispatched bead not yet merged (`poolOccupancy`, bw-sstr.2).
   */
  private poolAvailability(held: readonly Issue[]): PoolAvailability {
    return { sizes: this.pools(), ...poolOccupancy(held) };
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

function isHeld(b: Issue): boolean {
  return b.status !== 'closed' && (b.labels ?? []).some(isDispatchLabel);
}

/**
 * One step of a launch as a span: a phase of the Start or Start & show latency sample that is open (bw-zytd), so a slow one
 * names what took the time. Most of a launch's time is in calls no bd or git span covers (npm ci, the baseline).
 */
function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return traceAsync(`launch: ${name}`, 'launch', undefined, fn);
}

function refuse(reason: LaunchRefusal, message: string): LaunchResult {
  return { launched: false, reason, message };
}

function refuseRelaunch(reason: RelaunchRefusal, message: string): RelaunchResult {
  return { launched: false, reason, message };
}

/** The recorded session id and worktree of a bead, if it has usable ones. The id goes into a command line: only a UUID is accepted. */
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

/**
 * What a session rebuilt by Show Session (`showSession`, bw-eptd.7) appends to its system prompt (bw-jwpk, first for Connect): a
 * session the human resumes directly gets no prompt at all, so on bw-zsxw it did the literal edit asked of it and ended
 * without rewriting its handoff, and the verify re-read the stale handoff and failed the bead again. A system prompt, not
 * a first message: Show Session hands the terminal to a human, so the session must not start a turn on its own. Shell-inert.
 */
export function resumeReminder(id: string, handoffScript?: string): string {
  const script = handoffScript ?? 'scripts/dispatch/handoff.js';
  return `The user resumed this dispatched session for ${id} directly (Beadweaver Show Session). The agent does what the user asks. Before the agent ends any turn in which it changed something, it commits in this worktree and runs the handoff script again (node ${script} ${id} handoff.json) with an outcome that reflects the work as it now stands: the dispatcher reads only the latest handoff, so a stale one fails the bead again.`;
}

/** The refusal while the bead has a live session (bw-eekp), for a verb that would start a second process on it. */
export function liveSessionMessage(id: string, verb: string): string {
  return `${id} has a live session: ${verb} would start a second process on its transcript. Use View output to watch it`;
}

/** The investigation session Explain the cost starts (bw-uzkw.4): interactive, so a human sees and approves what it asks for. `id` is already `safeId`-checked. */
export function explainCostCommand(id: string): string {
  return `claude "/explain-cost ${id}"`;
}

/** The directory a held bead's earlier session worked in; undefined for a bead that has none yet. */
function worktreeOf(b: Issue): string | undefined {
  const wt = b.metadata?.git_worktree_path;
  return typeof wt === 'string' && wt !== '' ? wt : undefined;
}
