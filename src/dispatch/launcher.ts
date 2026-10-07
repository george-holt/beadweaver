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
import { dispatchPermissionFlags } from './permissions';
import { BackendError, Issue, IssueBackend } from '../backend/types';
import {
  DISPATCH_COMMAND,
  encodeSling,
  isDispatchLabel,
  LABEL_HUMAN,
  LABEL_NEEDS_INPUT,
  LABEL_RUNNING,
  META_DISPATCH_SESSION,
  META_RETRY_COUNT,
  META_SLING,
  SlingRecord,
} from './conventions';
import { checkEligibility } from './eligibility';

export type LauncherBackend = Pick<IssueBackend, 'ready' | 'list' | 'show' | 'addLabel' | 'removeLabel' | 'setMetadata' | 'setStatus'>;

/** The terminal side. `open` may throw (`cwd` overrides the default directory); `focus` returns false when no live session terminal exists for the bead. */
export interface SessionTerminals {
  open(beadId: string, command: string, cwd?: string): void;
  /** Run the session as a background process in `cwd`, with no terminal (bw-rdcs.2). May throw. */
  startProcess(beadId: string, command: string, cwd: string): void;
  focus(beadId: string): boolean;
  /** Whether the bead has a session terminal that has not ended. */
  isLive(beadId: string): boolean;
}

/** A bead's own branch and worktree (the git side of sling). */
export interface BeadWorkspace {
  branch: string;
  /** Forward-slash path of the worktree. */
  path: string;
}
export interface BeadWorkspaces {
  /** Create `bead/<id>` and `.beads/worktrees/<id>`, or reuse them if they exist. */
  ensure(beadId: string): Promise<BeadWorkspace>;
  /** Push the bead branch to origin from its worktree. */
  push(branch: string, cwd: string): Promise<void>;
}

export type LaunchRefusal = 'not-ready' | 'ineligible' | 'cap' | 'command-shadowed';
export type RelaunchRefusal = 'not-relaunchable' | 'session-live' | 'cap' | 'command-shadowed';
export type TakeoverRefusal = 'not-dispatched' | 'no-terminal';

/** What the dispatch model knew when it picked this bead; recorded in the sling record. */
export type SlingContext = Pick<SlingRecord, 'rank' | 'score'>;

/** `recordError` is set when the launch happened but its sling record could not be written or read back. */
export type LaunchResult = { launched: true; recordError?: string } | { launched: false; reason: LaunchRefusal; message: string };
/** A relaunch writes no sling record: the bead keeps the one from its first launch. */
export type RelaunchResult = { launched: true } | { launched: false; reason: RelaunchRefusal; message: string };
export type TakeoverResult = { tookOver: true } | { tookOver: false; reason: TakeoverRefusal; message: string };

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
    /** The launch-scoped permission flags (src/dispatch/permissions.ts); the extension adds the configured build commands. */
    private readonly permissionFlags: () => string = () => dispatchPermissionFlags([]),
  ) {}

  async launch(id: string, context: SlingContext = {}): Promise<LaunchResult> {
    safeId(id);
    return this.serialized(() => this.doLaunch(id, context));
  }

  /** A new session for a held bead whose session is gone: session-lost (`dispatch-running`, no terminal) or answered (`dispatch-needs-input`). */
  async relaunch(id: string): Promise<RelaunchResult> {
    safeId(id);
    return this.serialized(() => this.doRelaunch(id));
  }

  async takeover(id: string): Promise<TakeoverResult> {
    safeId(id);
    return this.serialized(() => this.doTakeover(id));
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async doLaunch(id: string, context: SlingContext): Promise<LaunchResult> {
    const shadowed = this.sessionCommand() === undefined ? this.commandProblems() : [];
    if (shadowed.length > 0) {
      return refuse('command-shadowed', shadowed.join('; '));
    }
    const [ready, all] = await Promise.all([this.backend.ready(), this.backend.list()]);
    const held = all.filter(isHeld);

    const target = ready.find((b) => b.id === id);
    if (!target) {
      return refuse('not-ready', `${id} is not ready (not open, blocked, or unknown)`);
    }
    const { ineligible } = checkEligibility([target]);
    if (ineligible.length > 0) {
      return refuse('ineligible', `${id} is not eligible: ${ineligible[0].reasons.map((r) => r.message).join('; ')}`);
    }
    const max = this.maxSessions();
    const running = held.filter((b) => b.labels?.includes(LABEL_RUNNING)).length;
    if (running >= max) {
      return refuse('cap', `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)`);
    }

    const workspace = await this.workspaces.ensure(id);
    const sessionId = this.newSessionId();
    await this.backend.addLabel(id, LABEL_RUNNING);
    try {
      // The dispatcher owns the bead from sling (bw-dafz): in_progress, its workspace and the session id it chose.
      await this.backend.setStatus(id, 'in_progress');
      await this.backend.setMetadata(id, 'git_branch', workspace.branch);
      await this.backend.setMetadata(id, 'git_worktree_path', workspace.path);
      await this.backend.setMetadata(id, META_DISPATCH_SESSION, sessionId);
      // A fresh sling is a fresh retry budget (bw-rdcs.5).
      await this.backend.setMetadata(id, META_RETRY_COUNT, '0');
      this.terminals.startProcess(id, this.commandFor(id, sessionId), workspace.path);
    } catch (err) {
      // No session exists, so the bead must not stay held as running.
      await this.backend.removeLabel(id, LABEL_RUNNING);
      await this.backend.setStatus(id, 'open');
      throw err;
    }
    return this.recordSling(id, context);
  }

  /** Only reached after a session opened. A failure is reported, not thrown: the session already exists. */
  private async recordSling(id: string, context: SlingContext): Promise<LaunchResult> {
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
    const [issue, all] = await Promise.all([this.backend.show(id), this.backend.list()]);
    const labels = issue.labels ?? [];
    const lost = labels.includes(LABEL_RUNNING);
    const answered = labels.includes(LABEL_NEEDS_INPUT);
    if (issue.status === 'closed' || (!lost && !answered)) {
      return refuseRelaunch('not-relaunchable', `${id} is not session-lost or waiting on an answer (use Hand Back or Attach)`);
    }
    if (this.terminals.isLive(id)) {
      return refuseRelaunch('session-live', `${id} still has a live session`);
    }
    if (!lost) {
      const max = this.maxSessions();
      const running = all.filter((b) => isHeld(b) && b.labels?.includes(LABEL_RUNNING)).length;
      if (running >= max) {
        return refuseRelaunch('cap', `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)`);
      }
      // Add before removing: the bead is never briefly without a dispatch label.
      await this.backend.addLabel(id, LABEL_RUNNING);
      await this.backend.removeLabel(id, LABEL_NEEDS_INPUT);
    }
    try {
      this.terminals.open(id, this.commandFor(id), worktreeOf(issue));
    } catch (err) {
      if (!lost) {
        await this.backend.addLabel(id, LABEL_NEEDS_INPUT);
        await this.backend.removeLabel(id, LABEL_RUNNING);
      }
      throw err;
    }
    return { launched: true };
  }

  /**
   * The session command line: the override with `{id}` (and `{session}`, `{permissions}`) substituted, else a
   * background `claude -p` running /bw-dispatch under the chosen session id. Both are already safe.
   * A relaunch (still interactive, until bw-rdcs.8) passes no session id.
   */
  private commandFor(id: string, sessionId?: string): string {
    const override = this.sessionCommand();
    if (override !== undefined) {
      return override.split('{id}').join(id).split('{session}').join(sessionId ?? '').split('{permissions}').join(this.permissionFlags());
    }
    return sessionId === undefined
      ? `claude "/${DISPATCH_COMMAND} ${id}"`
      : `claude -p ${this.permissionFlags()} --session-id ${sessionId} "/${DISPATCH_COMMAND} ${id}"`;
  }

  private async doTakeover(id: string): Promise<TakeoverResult> {
    const issue = await this.backend.show(id);
    const labels = (issue.labels ?? []).filter(isDispatchLabel);
    if (labels.length === 0) {
      return { tookOver: false, reason: 'not-dispatched', message: `${id} carries no dispatch-* label` };
    }
    if (!this.terminals.focus(id)) {
      return { tookOver: false, reason: 'no-terminal', message: `no session terminal is open for ${id}` };
    }
    if (labels.includes(LABEL_HUMAN)) {
      return { tookOver: true };
    }
    // Add before removing: a bead is never briefly without a dispatch label while a session lives.
    await this.backend.addLabel(id, LABEL_HUMAN);
    for (const label of labels) {
      await this.backend.removeLabel(id, label);
    }
    return { tookOver: true };
  }
}

function isHeld(b: Issue): boolean {
  return b.status !== 'closed' && (b.labels ?? []).some(isDispatchLabel);
}

function refuse(reason: LaunchRefusal, message: string): LaunchResult {
  return { launched: false, reason, message };
}

function refuseRelaunch(reason: RelaunchRefusal, message: string): RelaunchResult {
  return { launched: false, reason, message };
}

/** The directory a held bead's earlier session worked in; undefined for a bead that has none yet. */
function worktreeOf(b: Issue): string | undefined {
  const wt = b.metadata?.git_worktree_path;
  return typeof wt === 'string' && wt !== '' ? wt : undefined;
}
