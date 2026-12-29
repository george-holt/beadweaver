/**
 * The merge queue's target branch failing (bw-ycay, docs/design/notifications.md): a persistent error alert
 * (`PersistentAlerts`, bw-cbxp) naming the branch and what failed. Two sources, both about the head the queue last
 * landed (the integration ref, a local ref):
 *   1. GitHub's checks on that commit, read with `gh` (`ChecksHost`, landChecks.ts);
 *   2. an open Red main bead (check-main-health.js / intervalChecks.ts) whose `red_main_commit` is that commit.
 *
 * Idle cost: `TargetBranchChecks` reads GitHub once per head commit, and again only while the answer is still "running",
 * "nothing reported yet" (a fresh push) or "only cancelled" (a rerun may follow; a bounded number of times), never on a
 * settled head. The head itself is read from local refs.
 *
 * A cancelled check is not a failure (bw-nqnp): alone it raises nothing, next to a real failure it is counted.
 *
 * No `vscode` import.
 */

import type { Issue } from '../backend/types';
import { META_RED_COMMIT, META_RED_TEST } from '../dispatch/conventions';
import type { ChecksHost, ChecksState } from '../dispatch/landChecks';
import type { Alert } from './persistentAlerts';

export const OPEN_CHECK_BUTTON = 'Open the failing check';
export const OPEN_RED_MAIN_BUTTON = 'Open the Red main bead';

/** The alert key for `branch`: a target change is a different condition, so it may raise again. */
export function targetBranchAlertKey(branch: string): string {
  return `target-branch:${branch}`;
}

/** The open Red main bead filed against `head` (check-main-health.js stores the full sha), if any. */
export function redMainAtHead(issues: readonly Issue[], head: string | undefined): Issue | undefined {
  if (!head) {
    return undefined;
  }
  return issues.find((b) => {
    const commit = b.metadata?.[META_RED_COMMIT];
    return b.status !== 'closed' && typeof b.metadata?.[META_RED_TEST] === 'string' && typeof commit === 'string' && commit !== '' && (commit === head || head.startsWith(commit));
  });
}

export interface TargetBranchHealth {
  branch: string;
  head: string;
  /** What GitHub says about `head`; undefined when it cannot be read (no CI, gh missing or not signed in): said nothing about, never an error. */
  checks: ChecksState | undefined;
  redMain: Issue | undefined;
}

export interface TargetBranchActions {
  openChecks(head: string): void;
  openBead(id: string): void;
}

const short = (sha: string): string => sha.slice(0, 12);

/** The alert while the target branch is failing, undefined while it is not (or while nothing is known to be wrong). */
export function targetBranchAlert(h: TargetBranchHealth, act: TargetBranchActions): Alert | undefined {
  // bw-nqnp: only a check that really failed counts. A cancelled one is not a failure: alone it raises nothing, and next to a
  // failure it is counted, not named.
  const failing = h.checks?.state === 'failed' ? h.checks.failing : [];
  const cancelled = h.checks?.state === 'failed' ? h.checks.cancelled.length : 0;
  if (failing.length === 0 && !h.redMain) {
    return undefined;
  }
  const where = `${h.branch}, the branch Beadweaver merges into`;
  const parts: string[] = [];
  const buttons: string[] = [];
  if (failing.length > 0) {
    parts.push(`GitHub's checks failed on ${where}. Failed on commit ${short(h.head)}: ${failing.join(', ')}.`);
    if (cancelled > 0) {
      parts.push(cancelled === 1 ? '1 other check was cancelled.' : `${cancelled} other checks were cancelled.`);
    }
    buttons.push(OPEN_CHECK_BUTTON);
  }
  if (h.redMain) {
    const bead = `${h.redMain.title} (${h.redMain.id}).`;
    parts.push(failing.length > 0 ? `Beadweaver's own check failed too: ${bead}` : `Beadweaver's own check failed on ${where}: ${bead}`);
    buttons.push(OPEN_RED_MAIN_BUTTON);
  }
  const redMain = h.redMain;
  return {
    message: parts.join(' '),
    buttons,
    act: (button) => (button === OPEN_RED_MAIN_BUTTON && redMain ? act.openBead(redMain.id) : act.openChecks(h.head)),
  };
}

export interface TargetBranchPorts {
  /** The branch the merge queue lands on now (Set Target Branch, else the default); undefined with no repo open. */
  branch(): string | undefined | Promise<string | undefined>;
  /** That branch's head as the queue last landed it: a local ref, no network. */
  head(branch: string): Promise<string | undefined>;
  /** The beads already in memory. */
  issues(): Promise<readonly Issue[]>;
}

/** One sync step: reads the target and its head, asks the checks and the Red main beads, and tells `alerts` the condition's value. */
export class TargetBranchWatch {
  private raisedFor: string | undefined;

  constructor(
    private readonly ports: TargetBranchPorts,
    private readonly checks: TargetBranchChecks,
    private readonly alerts: { sync(key: string, alert: Alert | undefined): void },
    private readonly act: TargetBranchActions,
  ) {}

  async sync(): Promise<void> {
    const branch = await this.ports.branch();
    const head = branch ? await this.ports.head(branch) : undefined;
    // A different target is a different condition: the old branch's alert is over (the window cannot take it back, but it will not block a new one).
    if (this.raisedFor !== undefined && this.raisedFor !== branch) {
      this.alerts.sync(targetBranchAlertKey(this.raisedFor), undefined);
      this.raisedFor = undefined;
    }
    if (!branch || !head) {
      return;
    }
    const redMain = redMainAtHead(await this.ports.issues(), head);
    const checks = await this.checks.read(head);
    const alert = targetBranchAlert({ branch, head, checks, redMain }, this.act);
    this.alerts.sync(targetBranchAlertKey(branch), alert);
    this.raisedFor = alert ? branch : undefined;
  }
}

/** A re-read of a still-running or not-yet-reported head waits at least this long (one read per interval, only while unsettled). */
export const CHECKS_REREAD_MS = 2 * 60 * 1000;
/** ...and at most this many times for "nothing reported": no CI at all is the usual reason, and is not worth asking about forever. */
const MAX_NONE_REREADS = 2;
/**
 * A head whose checks were only cancelled is asked about again this many times (bw-nqnp), so a rerun that fails is seen;
 * then it is left alone (20 minutes at {@link CHECKS_REREAD_MS}; a later rerun is not seen until the head moves).
 */
export const MAX_CANCELLED_REREADS = 10;

interface Reading {
  head: string;
  state: ChecksState | undefined;
  at: number;
  rereads: number;
}

/** Reads GitHub's checks on a head at most once while it stays settled; see the file header. */
export class TargetBranchChecks {
  private last: Reading | undefined;

  constructor(
    private readonly host: ChecksHost | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** How many times GitHub has been asked: what the "no extra calls while idle" test counts. */
  calls = 0;

  async read(head: string): Promise<ChecksState | undefined> {
    if (!this.host) {
      return undefined;
    }
    const last = this.last;
    if (last && last.head === head && !this.due(last)) {
      return last.state;
    }
    const rereads = last && last.head === head ? last.rereads + 1 : 0;
    this.calls++;
    let state: ChecksState | undefined;
    try {
      state = await this.host.read(head);
    } catch {
      state = undefined; // gh missing, not signed in, no GitHub remote: no CI to speak of, and not asked again for this head
    }
    this.last = { head, state, at: this.now(), rereads };
    return state;
  }

  private due(last: Reading): boolean {
    if (this.now() - last.at < CHECKS_REREAD_MS) {
      return false;
    }
    if (last.state?.state === 'pending') {
      return true;
    }
    if (last.state?.state === 'cancelled') {
      return last.rereads < MAX_CANCELLED_REREADS;
    }
    return last.state?.state === 'none' && last.rereads < MAX_NONE_REREADS;
  }
}
