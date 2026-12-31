/**
 * The session-end chain (bw-auda.3): verify a dispatched session once it ends, retry a failed verify in the
 * same session, and push + record its exit first when the end was a real process exit. Composed here, free of
 * `vscode`, from pieces that were already vscode-free (finishSession, verifyFinishedSession, sendFailedVerifyBack,
 * gitVerifyWorkspace, gitBeadWorkspaces); extension.ts wires it to VS Code config reads and notifications, and
 * drives it from the session registry's `onSessionEnded`. Previously this composition lived only in
 * extension.ts (which imports `vscode`), so it could be exercised only by launching a real window; moving it
 * here lets the integration tier drive it directly against real bd and real git.
 */

import * as fs from 'fs';
import { Issue, IssueBackend, MessageResult } from '../backend/types';
import { gitBeadWorkspaces } from './beadWorkspaces';
import { accumulateUsage, usageFromTranscript, type DispatchUsage } from './capacity';
import { isDispatchLabel, isHeld, LABEL_RETRYING, LABEL_RUNNING, LABEL_WAITING, META_BILLING_MODE, META_DISPATCH_USAGE, META_EXIT_CODE, META_FAILURE_REASON, META_PLAN_SHARE, META_SESSION_LOG, META_VERIFY } from './conventions';
import { planRerun, priorFailureOf, type RerunAdvisor, type RerunPlan, type RerunSpec } from './rerunFailed';
import { StoredPlanShare, totalTokens } from './capacityCost';
import { boundReason, type EventSink } from './events';
import { markWaiting } from './lifecycle';
import { gitQueueGit } from './mergeGit';
import { type IntegrationDeps, mergeRefInWorktree, sendToSession } from './mergeQueue';
import { mergeFixRetries, sessionCommandOverride, SettingReader, verifyRetries } from './preferences';
import { InFlightGuard } from './reconciler';
import { RetryOutcome, sendFailedVerifyBack, sendMergeFix } from './retry';
import { finishSession } from './sessionExit';
import type { SessionExit } from './sessions';
import type { MergeGateReader } from '../gates/mergeGate';
import type { RemovalJudge } from './removalJudge';
import type { VerifyWorkspace } from './verify';
import type { OutsideChanges } from './outsideChanges';
import type { OutsideReaction } from '../settings/projectSettings';
import { gitVerifyWorkspace, recheckBead, VerifyClaim, verifyFinishedSession } from './verifyWorkspace';
import { claudeConfigDir, transcriptPath } from './sessionTranscript';
import type { ValidationReuse } from './validationReuse';
import type { RequiredCi } from './verify';
import { sessionNeverStarted, type TranscriptCheck } from './sessionStarted';

export interface SessionEndChainDeps {
  /** Resolved per call (the workspace folder can change after activation). Undefined: no folder is open. */
  backend(): IssueBackend | undefined;
  /** Where bd runs for the push (the bead's main checkout, not its worktree); undefined: no folder is open. */
  root(): string | undefined;
  /** `beadweaver.*` setting reads, e.g. `vscode.workspace.getConfiguration('beadweaver').get(key)`. */
  read: SettingReader;
  /** `beadweaver.lite.verifyCommands`, read per verify. */
  verifyCommands(): readonly string[];
  /** The launch-scoped permission flags of the bead's session (src/dispatch/permissions.ts), for a retry's resumed session. */
  permissionFlags(beadId: string, resume?: boolean): string;
  /** Type a failed check into the bead's live session (the session registry's own `message`, bw-eptd.4). */
  message(beadId: string, text: string): Promise<MessageResult>;
  /** Resume an ended session in a hidden terminal (the session registry's own `open`). May throw. */
  openTerminal(beadId: string, command: string, cwd: string): void;
  /** Whether the recorded session ever wrote a transcript (bw-jrmm): a retry or merge-fix send is refused for one that did not. Absent: assume so. */
  hasTranscript?: TranscriptCheck;
  /** Why the OS boundary's launcher started nothing for this bead (bw-nxmg). Absent: it did not. */
  launchError?(id: string): string | undefined | Promise<string | undefined>;
  /** One session's spend, from its transcript (bw-zasd: injectable for tests). Absent: read `<config dir>/projects/<worktree>/<session>.jsonl`. */
  readUsage?(worktree: string, session: string): DispatchUsage | undefined;
  /**
   * The share of the week and of the 5-hour window a plan or plan+extra bead of `tokens` used, at the current learned
   * or kept rate (bw-erbt); undefined when no rate has ever been learned. Stored beside `dispatch_usage`. Absent: not stored.
   */
  planShare?(tokens: number): Promise<StoredPlanShare | undefined>;
  /** The cockpit event log (bw-vayz.3). */
  events: EventSink;
  notify: {
    info(message: string): void;
    warning(message: string): void;
    error(message: string): void;
  };
  /** Redraw from the snapshot after a verify or session end. */
  requestRefresh(): void;
  /** One line per in-flight collision (InFlightGuard) or dropped error. */
  log(line: string): void;
  /** The verify workspace for a bead; defaults to the real one in its recorded worktree. Injectable for tests. */
  workspaceFor?(issue: Issue): VerifyWorkspace | undefined;
  /** What the bead's sessions wrote outside its worktree (bw-dhns.1); absent: verify does not compare. */
  outsideChanges?(issue: Issue): Promise<OutsideChanges | undefined>;
  /** The user's `onOutsideWrite` setting (bw-dhns.11), read per verify. Absent: `list`. */
  onOutsideWrite?(): OutsideReaction;
  /** This window's verify claim file (bw-xncg.2, bw-akqa), read per verify: written before it starts and refreshed while it runs.
   * Absent, or undefined (no repo open): no claim is written. */
  verifyClaim?(): VerifyClaim | undefined;
  /** Whether this repo is Stealth (bw-dfsv.4), read per verify: adds the leak check. Absent: Shared. */
  stealth?(): boolean;
  /** The project's `mediaFolders` setting (bw-vbsy.4), read per verify: folders the media rule allows beyond its built-in list. Absent: the built-in list. */
  mediaFolders?: () => readonly string[];
  /** The Merge gate (bw-uvke.7), read per verify: whether a verified bead is queued for merge with no human. Absent: every one waits at Ready to merge. */
  mergeGate?(): MergeGateReader | undefined;
  /** The independent judge of a removed test no tests_touched entry matches (bw-xrxu). Absent: such a removal fails as before. */
  judgeRemoval?(): RemovalJudge | undefined;
  /** The kept validation results (bw-tfwx.10), read per verify: a required validation that already passed on the merged code is not run again at handoff. Absent: every one runs. */
  validationReuse?(): ValidationReuse | undefined;
  /** The GitHub CI validations the gate requires (bw-tfwx.11), read per verify: awaited at handoff with the bead Verifying. Absent: none are. */
  requiredCi?(): RequiredCi | undefined;
  /** The git that merges the ref into a conflicting bead in its own worktree (bw-xncg.4); defaults to the merge queue's own over `root()`. */
  queueGit?(): IntegrationDeps['git'] & { targetTip?(): Promise<string | undefined> };
}

/** The real verify workspace for a bead's own worktree, if it has recorded one. */
function workspaceFor(issue: Issue, mediaFolders?: () => readonly string[]) {
  const wt = issue.metadata?.git_worktree_path;
  return typeof wt === 'string' && wt.trim() !== '' ? gitVerifyWorkspace(wt, { beadId: issue.id, ...(mediaFolders ? { mediaFolders } : {}) }) : undefined;
}

export class SessionEndChain {
  private readonly guard: InFlightGuard;

  constructor(private readonly deps: SessionEndChainDeps) {
    this.guard = new InFlightGuard(deps.log);
  }

  /** Whether a session end for `id` is already running (the terminal exit, Hand back to system, or the reconciler can each start one). */
  isInFlight(id: string): boolean {
    return this.guard.has(id);
  }

  /** Every id with a session end in flight right now (bw-nagq): what DispatchStore reads each refresh. */
  inFlightIds(): ReadonlySet<string> {
    return this.guard.all();
  }

  /** A dispatched session ended: verify it (a no-op unless the bead is still dispatch-running). */
  verifySession = async (id: string): Promise<void> => {
    const backend = this.deps.backend();
    if (!backend) {
      return;
    }
    try {
      // Hold (bw-eptd.5): the session's exit was already recorded by `endSession` below, before this ran; a held
      // bead's own dispatch-* label and metadata are otherwise left exactly as they were, for Release to re-derive.
      const shown = await backend.show(id);
      if (isHeld(shown)) {
        return;
      }
      if (await this.neverStarted(backend, shown)) {
        return;
      }
      // A failed verify goes back to the same session first (bw-rdcs.5), decided before verify writes its label so the
      // bead never shows Waiting on you on the way (bw-xncg.3); a custom session command cannot be resumed, so it gets none.
      // One that could not start (bw-xncg.2) never reaches verifyBead, so it is never asked: it checked nothing the session could fix.
      const sent: { retry?: RetryOutcome } = {};
      const sendBack = async (): Promise<boolean> => {
        sent.retry = await sendFailedVerifyBack(id, {
          backend,
          message: (i, text) => this.deps.message(i, text),
          openTerminal: (i, command, cwd) => this.deps.openTerminal(i, command, cwd),
          hasTranscript: this.deps.hasTranscript,
          retries: () => (sessionCommandOverride(this.deps.read) === undefined ? verifyRetries(this.deps.read) : 0),
          permissionFlags: (beadId, resume) => this.deps.permissionFlags(beadId, resume),
        });
        return sent.retry.retried;
      };
      // A conflict with main alone goes to the session under mergeFixRetries instead (bw-xncg.4), never under verifyRetries.
      const r = await verifyFinishedSession(id, backend, this.workspaceFor, this.deps.verifyCommands(), this.deps.events, this.deps.verifyClaim?.(), sendBack, (issue) =>
        this.conflictToSession(backend, issue), this.deps.stealth?.() === true, this.deps.mergeGate?.(), this.deps.judgeRemoval?.(), this.deps.validationReuse?.(), this.deps.requiredCi?.(),
      );
      if (r?.sentBack) {
        this.deps.notify.warning(`${id}: conflicts with main, sent back to its session to resolve — ${r.reason}`);
      } else if (r) {
        const retry = sent.retry;
        // verifyFinishedSession stamps needs-merge and a question; a failure is a state only once it is not sent back for a retry.
        if (!r.passed && r.label === LABEL_WAITING && r.waitingReason !== 'question' && !retry?.retried) {
          await this.deps.events.record(id, { kind: 'state', to: 'failed' });
        }
        const msg = retry?.retried
          ? `${id}: verify failed, sent back to its session (retry ${retry.attempt}) — ${r.reason}`
          : `${id}: ${r.label}${r.waitingReason ? ` (${r.waitingReason})` : ''}${r.reason ? ` — ${r.reason}` : ''}`;
        if (r.passed) {
          this.deps.notify.info(msg);
        } else {
          this.deps.notify.warning(msg);
        }
      }
    } catch (err) {
      this.deps.notify.error(`Verify of ${id} failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.deps.requestRefresh();
    }
  };

  /**
   * A session whose process ended without ever writing a transcript never started (bw-zhwy): there is no conversation to
   * verify, retry or resume, so verify does not run, `dispatch_retry_count` is not touched and no session is started. The
   * bead lands Waiting on the user (`checks-failed`, the reason `verifyNotStarted` also uses) with a `failure_reason` that says
   * so, with the exit code when one was recorded, and the event log records it. Only a bead still running or retrying is this
   * chain's to relabel; a custom session command is skipped, since it need not write a Claude transcript at all.
   * Returns whether it was handled.
   */
  private async neverStarted(backend: IssueBackend, issue: Issue): Promise<boolean> {
    const labels = issue.labels ?? [];
    if (!this.deps.hasTranscript || !labels.some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING)) {
      return false;
    }
    if (sessionCommandOverride(this.deps.read) !== undefined || !sessionNeverStarted(issue.metadata, this.deps.hasTranscript)) {
      return false;
    }
    const code = issue.metadata?.[META_EXIT_CODE];
    const exit = code === undefined || String(code).trim() === '' ? '' : `; its process exited with status ${String(code).trim()}`;
    // The terminal that showed the launcher's error is gone with its process (bw-nxmg).
    const refused = await this.deps.launchError?.(issue.id);
    const reason = `the session never started: ${refused ?? `it wrote no transcript${exit}`}. Relaunch starts a fresh one`;
    await markWaiting(backend, issue.id, 'checks-failed', labels.filter(isDispatchLabel), { [META_FAILURE_REASON]: reason });
    await this.deps.events.record(issue.id, { kind: 'state', to: 'failed', reason: boundReason(reason), source: 'observed', cause: 'session-never-started' });
    this.deps.notify.warning(`${issue.id}: ${reason}`);
    return true;
  }

  /**
   * Verify now on a bead waiting on you or ready to merge (bw-eptd.7): re-check its current handoff and branch
   * (`recheckBead`). No session is started or typed into, pass or fail: a failure lands Waiting on you, and Show Session is
   * how the human takes it back to the session. Shares the session end's in-flight guard, so the two never overlap.
   */
  recheck = (id: string, rerun?: RerunSpec): Promise<void> =>
    this.guard
      .run(id, async () => {
        const backend = this.deps.backend();
        if (!backend) {
          return;
        }
        try {
          const r = await recheckBead(id, backend, this.workspaceFor, this.deps.verifyCommands(), this.deps.events, this.deps.verifyClaim?.(), this.deps.stealth?.() === true, this.deps.mergeGate?.(), this.deps.judgeRemoval?.(), this.deps.validationReuse?.(), this.deps.requiredCi?.(), rerun);
          if (r) {
            if (!r.passed && r.label === LABEL_WAITING && r.waitingReason !== 'question') {
              await this.deps.events.record(id, { kind: 'state', to: 'failed' });
            }
            const msg = `${id}: ${r.label}${r.waitingReason ? ` (${r.waitingReason})` : ''}${r.reason ? ` — ${r.reason}` : ''}`;
            if (r.passed) {
              this.deps.notify.info(msg);
            } else {
              this.deps.notify.warning(msg);
            }
          }
        } catch (err) {
          this.deps.notify.error(`Verify of ${id} failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          this.deps.requestRefresh();
        }
      })
      .then(() => undefined);

  /** What Verify now could re-run after `id`'s failed verify (bw-xbtm); undefined when there is nothing to reuse or narrow. */
  planRerun = async (id: string, advisor: RerunAdvisor): Promise<RerunPlan | undefined> => {
    const issue = await this.deps.backend()?.show(id);
    const prior = issue && priorFailureOf(issue.metadata?.[META_VERIFY]);
    const ws = issue && this.workspaceFor(issue);
    if (!prior || !ws) {
      return undefined;
    }
    return planRerun(prior, ws, advisor, { beadId: id, cwd: String(issue.metadata?.git_worktree_path) });
  };

  private readonly workspaceFor = (issue: Issue): VerifyWorkspace | undefined => {
    const ws = (this.deps.workspaceFor ?? ((i: Issue) => workspaceFor(i, this.deps.mediaFolders)))(issue);
    const compare = this.deps.outsideChanges;
    return ws && compare ? Object.assign(ws, { outsideChanges: () => compare(issue), outsideReaction: () => this.deps.onOutsideWrite?.() ?? 'list' }) : ws;
  };

  /**
   * A branch that only conflicts with main at verify (bw-xncg.4): handled as the merge queue handles one at Merge (bw-eptd.8),
   * through the same pieces -- the ref merged in its own worktree, the merge left paused there, and `sendMergeFix`'s instructions
   * typed into its session under `mergeFixRetries`. Not sent (a spent budget, no session): the paused merge is aborted and
   * `reason` names the files, for verify to write as `failure_reason` beside Waiting on you (`conflict`).
   */
  private async conflictToSession(backend: IssueBackend, issue: Issue): Promise<{ sent: boolean; reason: string }> {
    const meta = issue.metadata ?? {};
    const dir = typeof meta.git_worktree_path === 'string' ? meta.git_worktree_path.trim() : '';
    const branch = (typeof meta.git_branch === 'string' && meta.git_branch.trim()) || `bead/${issue.id}`;
    const root = this.deps.root();
    if (dir === '' || (!this.deps.queueGit && !root)) {
      return { sent: false, reason: 'merging the ref conflicts; no worktree to merge it in' };
    }
    const git = this.deps.queueGit?.() ?? gitQueueGit(root as string);
    const deps: IntegrationDeps = {
      git,
      events: this.deps.events,
      fixInSession: (i, failure) =>
        sendMergeFix(i.id, failure, {
          backend,
          message: (bid, text) => this.deps.message(bid, text),
          openTerminal: (bid, command, cwd) => this.deps.openTerminal(bid, command, cwd),
          hasTranscript: this.deps.hasTranscript,
          // A custom session command cannot be resumed, so it gets none (same rule as at Merge).
          retries: () => (sessionCommandOverride(this.deps.read) === undefined ? mergeFixRetries(this.deps.read) : 0),
          permissionFlags: (beadId, resume) => this.deps.permissionFlags(beadId, resume),
          targetTip: async () => git.targetTip?.(),
        }),
    };
    const merge = await mergeRefInWorktree(deps, issue.id, branch, dir);
    if (merge.ok) {
      // the ref moved between verify's own merge and this one, and the worktree's merged cleanly: nothing is paused.
      return { sent: false, reason: 'merging the ref conflicted at verify, but its worktree has since merged it cleanly: verify it again' };
    }
    if (merge.conflicts.length === 0) {
      return { sent: false, reason: `merging the ref conflicts; merging it into its worktree failed: ${merge.reason}` };
    }
    return sendToSession(deps, issue, { kind: 'conflict', files: [...merge.conflicts], at: 'verify' }, dir);
  }

  /**
   * `ended` is given when a session's own end triggers this (its exit, or undefined for a terminal end, is recorded
   * first, bw-rdcs.18); a manual verify passes none and leaves the record alone. `ended.reason === 'stopped'`
   * (bw-vbvr) means the human's Stop verb ended the session itself (`SessionControl.stop`): no push, no verify, no
   * retry -- the bead is left exactly as Stop's own doc promises (no bead field touched), so this is a pure no-op.
   */
  endSession = (id: string, ended?: { exit?: SessionExit; reason?: 'stopped' }): Promise<void> => {
    if (ended?.reason === 'stopped') {
      this.deps.requestRefresh();
      return Promise.resolve();
    }
    return this.guard
      .run(id, async () => {
        const backend = this.deps.backend();
        const root = this.deps.root();
        if (!backend || !root) {
          return;
        }
        // Stealth (bw-dfsv.5, found by the bw-dfsv.8 demo): the session-end push must be told, or bead/<id> reaches the team's origin.
        const workspaces = gitBeadWorkspaces(root, undefined, () => this.deps.stealth?.() === true);
        const recordExit = async (i: string, exit: SessionExit | undefined) => {
          const code = exit?.code === undefined ? undefined : String(exit.code);
          for (const [key, value] of [[META_EXIT_CODE, code], [META_SESSION_LOG, exit?.log]] as const) {
            await (value === undefined ? backend.unsetMetadata(i, key) : backend.setMetadata(i, key, value));
          }
        };
        // Per-bead spend (bw-hjrn.1): best-effort from the session's own transcript; silently does nothing
        // without a recorded worktree/session or a transcript that has not written its first cost-state line yet.
        const recordUsage = async (i: string) => {
          const meta = (await backend.show(i)).metadata ?? {};
          const worktree = meta.git_worktree_path;
          const session = meta.dispatch_session;
          if (typeof worktree !== 'string' || worktree === '' || typeof session !== 'string' || session === '') {
            return;
          }
          let usage: DispatchUsage | undefined;
          if (this.deps.readUsage) {
            usage = this.deps.readUsage(worktree, session);
          } else {
            try {
              usage = usageFromTranscript(fs.readFileSync(transcriptPath(claudeConfigDir(), worktree, session), 'utf8'));
            } catch {
              return;
            }
          }
          if (usage) {
            // Cumulative across the bead's sessions (bw-zasd): this session's spend is added to what is recorded.
            const existing = meta[META_DISPATCH_USAGE];
            const total = accumulateUsage(typeof existing === 'string' ? existing : undefined, session, usage);
            await backend.setMetadata(i, META_DISPATCH_USAGE, JSON.stringify(total));
            // The plan share (bw-erbt) is fixed here, at the rate of this moment, so a later rate never rewrites it.
            if (this.deps.planShare && (meta[META_BILLING_MODE] === 'plan' || meta[META_BILLING_MODE] === 'plan+extra')) {
              const share = await this.deps.planShare(totalTokens(total));
              if (share) {
                await backend.setMetadata(i, META_PLAN_SHARE, JSON.stringify(share));
              }
            }
          }
        };
        const { pushError, recordError, usageError } = await finishSession(
          id,
          {
            show: (i) => backend.show(i),
            push: (b, cwd) => workspaces.push(b, cwd),
            verify: this.verifySession,
            ...(ended ? { recordExit, recordUsage } : {}),
          },
          ended?.exit,
        );
        for (const problem of [pushError, recordError, usageError]) {
          if (problem) {
            this.deps.notify.warning(problem);
          }
        }
      })
      .then(() => undefined);
  };
}
