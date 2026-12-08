/**
 * What the Needs-you tree, the activity badge, the status bar and the notifications show
 * (docs/design/dispatch-views.md §4.1, §4.10), as plain data derived from the `DispatchModel`.
 * The model's `needsYou` list is the single source: the tree groups it, the badge counts it, and
 * notifications fire on entries that join it. No `vscode` import, so it is unit-tested without a host.
 */

import { activeBeadsGroupOf, DispatchItem, DispatchModel, NeedsYouEntry, NeedsYouKind, WAITING_REASON_PRESENTATION, waitingOnYouReasonOf, waitingWordOf } from '../dispatch/model/dispatch';
import { CapacityWindow } from '../dispatch/capacity';
import type { FrictionClass, GuardFrictionAlert } from '../metrics/guardFriction';
import { pendingLabel } from '../dispatch/pendingActions';
import { RunawayAlert } from '../dispatch/stall';
import { PendingAsk, toInteraction } from '../dispatch/permissionBroker';
import { BeadNode, Icon, PendingView } from './dispatchTreeModel';
import { DEFAULT_CAPACITY_RESERVE, WINDOW_DURATION_MS, capacityOutlook, projectedUtilization } from '../dispatch/capacityOutlook';
import { capacityWarning } from './capacityWarning';
import type { CapacityAsk } from '../dispatch/capacityGate';
import type { Issue } from '../backend/types';
import type { Ineligible } from '../dispatch/eligibility';
import { LAUNCH_APPROVAL } from '../gates/launchGate';
import { stateToken } from '../dispatch/model/stateColours';

/** Every row in this model asks the user for something, so every row wears the one Needs the user colour (bw-hfze.7):
 * the reason is told apart by its icon and word, never by a hue of its own. The one exception is `gate-label`, whose
 * bead is in the Needs setup state and wears that state's colour on every surface. */
const NEEDS_USER = stateToken('needs-user');

// The low-fuel row (bw-hjrn.9) the status bar, the panel and the strip all show; its own module so the webview can bundle it.
export type { CapacityWarning } from './capacityWarning';
export { capacityWarning };

export const NEEDS_YOU_KINDS: readonly NeedsYouKind[] = [
  'session-lost',
  'runner-offline',
  'ended-no-handoff',
  'stalled',
  'session-waiting',
  'session-stopped',
  'over-spend',
  'no-commit',
  'failed',
  'blocked',
  'criteria-unmet',
  'needs-input',
  'awaiting-merge',
  'review',
  'merged-unverified',
  'cleanup-pending',
  'session-dead',
  'stale',
  'queue-stale',
  'gate-label',
  'label-conflict',
  'billing-mismatch',
];

/** Exported for `AC6`: the agent-blocked row's own label, read by tests asserting it is not the
 * bare word "Blocked" -- that word now names the unrelated `waiting`/"Blocked" Active Beads node
 * (bw-nzzt.1, absorbing bw-uwrt's naming collision). */
export const PRESENTATION: Record<NeedsYouKind, { label: string; hint: string } & Icon> = {
  // The labels are main's words (bw-hfze.9: "Needs the user", "Session ended", "Claim idle"); every colour is this bead's
  // (bw-hfze.7): one Needs the user colour, the reason told apart by icon and label.
  'session-lost': { label: 'Session ended', hint: 'Its terminal is gone but it still holds a slot: Show Session resumes its session, or relaunch or set it aside', icon: 'debug-disconnect', color: NEEDS_USER },
  'runner-offline': { label: 'Runner offline', hint: 'Its backend is unreachable right now: wait for it to come back, or set it aside', icon: 'debug-disconnect', color: NEEDS_USER },
  'ended-no-handoff': { label: 'Ended without a handoff', hint: 'Its session is gone and wrote no fresh handoff: Verify now records the outcome (and resumes a failed one), or Show Session, relaunch, or set it aside', icon: 'debug-disconnect', color: NEEDS_USER },
  stalled: { label: 'Stalled', hint: 'No worktree change or bead update within the stall window (dispatch.lite.stallMinutes)', icon: 'clock', color: NEEDS_USER },
  'session-waiting': { label: 'Needs the user', hint: 'Its session is waiting at its prompt for the user: Show Session brings its terminal forward', icon: 'bell', color: NEEDS_USER },
  'session-stopped': { label: 'Session stopped, waiting for the user', hint: 'Its session went idle without writing a handoff, and a dispatched session gets one prompt, so only the user continues it: Show Session brings it forward', icon: 'bell', color: NEEDS_USER },
  'over-spend': { label: 'Over spend limit', hint: 'Its live session has spent past a multiple of what similar beads cost (beadweaver.cost.runawayMultiple), or past beadweaver.lite.spendAlertUsd when it is billed in real money. Nothing was stopped: Stop it, or Dismiss to be warned again at twice this amount', icon: 'credit-card', color: NEEDS_USER },
  'no-commit': { label: 'No commit', hint: 'Its session keeps working but has committed nothing for beadweaver.lite.noCommitMinutes. Nothing was stopped: Stop it, or Dismiss to be warned again at twice this long', icon: 'git-commit', color: NEEDS_USER },
  // bw-eptd.3: one state, Waiting on you; these kinds are its reasons' groups, and each row also names its own reason
  // (a `failed` row may be a failed check or a conflict). bw-eptd.7: every reason offers the same five verbs.
  failed: { label: 'Needs the user · Failed', hint: 'A check failed or the session failed, and its retries are spent: Show Session, Verify now, Merge (naming the checks to override), Set aside or Hold', icon: 'error', color: NEEDS_USER },
  blocked: { label: 'Needs the user · Decision needed', hint: "The session reported it needs a decision, not a crash: Show Session and give it the user's choice there", icon: 'debug-pause', color: NEEDS_USER },
  // bw-derz: the handoff came back and failed its acceptance criteria; the decision form shows the unmet ones with the agent's evidence.
  'criteria-unmet': { label: 'Needs the user · Acceptance criteria not met', hint: "The session handed off but did not meet its acceptance criteria: View Decision shows the unmet criteria and the agent's evidence, Show Session to send it back", icon: 'checklist', color: NEEDS_USER },
  'needs-input': { label: 'Needs the user · Question', hint: 'The session asked a question: Show Session brings its session forward to answer it there', icon: 'question', color: NEEDS_USER },
  'awaiting-merge': { label: 'Needs the user · Ready to merge', hint: 'Verified, waiting for the user to merge it; Show Session to change something first', icon: 'git-merge', color: NEEDS_USER },
  // bw-uvke.20: landed on main, kept open for its [after-merge] steps. "Review" here is this state; it is not the [review] criterion tag.
  review: { label: 'Review', hint: 'Merged to main. Do the after-merge steps below, then Done if it worked, or Didn’t work… to note what failed and file a bug', icon: 'eye', color: NEEDS_USER },
  'merged-unverified': { label: 'Merged, unverified', hint: 'Merged to main, but it was not dispatch-needs-merge, so acceptance criteria were not confirmed: Confirm Merged… accepts it and closes the bead', icon: 'git-merge', color: NEEDS_USER },
  'cleanup-pending': { label: 'Cleanup pending', hint: 'Merged, but its worktree or branch is still there and the reconciler will not remove it on its own (a dirty worktree, or no merged_commit on main): look at it, then remove it', icon: 'trash', color: NEEDS_USER },
  'session-dead': { label: 'Session ended', hint: 'Claimed in a chat session that is no longer running: set it aside to release the claim', icon: 'debug-disconnect', color: NEEDS_USER },
  stale: { label: 'Claim idle', hint: 'Held by the user and untouched past dispatch.staleAfterDays', icon: 'history', color: NEEDS_USER },
  'queue-stale': { label: 'Still queued', hint: 'Waiting for a session slot past dispatch.waitAlertMinutes: raise beadweaver.lite.maxSessions, or set it aside', icon: 'clock', color: NEEDS_USER },
  // A gated bead's state is Needs setup, not Needs the user: it wears that state's colour here as on its card and the state bar.
  'gate-label': { label: 'Needs setup', hint: 'Carries a blocking label (dispatch.gateLabels): the user must clear it', icon: 'lock', color: stateToken('needs-setup') },
  'billing-mismatch': { label: 'Billed differently', hint: "Its recorded billing mode differs from what the user's plan reports now (billing_mode vs the capacity probe). Nothing was stopped: check how it is being charged, then Stop it or carry on", icon: 'credit-card', color: NEEDS_USER },
  'label-conflict': { label: 'Label conflict', hint: 'Carries more than one dispatch-* label, which the lifecycle never does: Resolve Label Conflict… keeps the one the user chooses and removes the rest', icon: 'warning', color: NEEDS_USER },
};

/** A kind that appears in `notifyOn` when the setting is absent or invalid: those that block a session or finished work, or that cost money while nobody looks (bw-jbnb.8). */
export const DEFAULT_NOTIFY_ON: readonly NeedsYouKind[] = ['session-lost', 'runner-offline', 'ended-no-handoff', 'over-spend', 'no-commit', 'failed', 'blocked', 'criteria-unmet', 'needs-input', 'awaiting-merge', 'session-dead', 'session-waiting', 'session-stopped'];

/**
 * The Active Beads pane's Waiting on you sub-groups (bw-nzzt.1; Ready to merge joined them, bw-eptd.7): by what the
 * human does first, not by root cause -- `stalled` and `session-lost` land in the same place even though one is a live
 * process and the other a dead one, because the first move for either is the same (go look).
 */
export type NeedsYouFirstMove = 'answer' | 'merge' | 'checkOnIt' | 'tidyUp';

export const NEEDS_YOU_FIRST_MOVE: Record<NeedsYouKind, NeedsYouFirstMove | undefined> = {
  'needs-input': 'answer',
  blocked: 'answer',
  'criteria-unmet': 'answer',
  'session-waiting': 'answer',
  'session-stopped': 'answer',
  stalled: 'checkOnIt',
  'over-spend': 'checkOnIt',
  'billing-mismatch': 'checkOnIt',
  'no-commit': 'checkOnIt',
  'session-lost': 'checkOnIt',
  'ended-no-handoff': 'checkOnIt',
  failed: 'checkOnIt',
  'runner-offline': 'checkOnIt',
  'session-dead': 'checkOnIt',
  'merged-unverified': 'checkOnIt',
  'queue-stale': 'checkOnIt',
  'label-conflict': 'tidyUp',
  'cleanup-pending': 'tidyUp',
  stale: 'tidyUp',
  'gate-label': 'tidyUp',
  'awaiting-merge': 'merge',
  review: 'checkOnIt',
};

export const FIRST_MOVE_LABEL: Record<NeedsYouFirstMove, string> = {
  answer: 'Answer',
  merge: 'Ready to merge',
  checkOnIt: 'Check on it',
  tidyUp: 'Tidy up',
};

export interface GroupNode {
  kind: 'group';
  /** Stable tree id. */
  id: string;
  needsYouKind: NeedsYouKind;
  label: string;
  children: NeedsYouChild[];
  icon: string;
  color?: string;
}

export interface SummaryNode {
  kind: 'summary';
  id: string;
  label: string;
  tooltip: string;
}

/** One pending ask of a dispatched session (bw-qjxw.2): a durable entry the notification cannot be, since a toast cannot be withdrawn. */
export interface AskNode extends BeadNode {
  /** Unique in the tree: a bead can have more than one ask pending. */
  treeId: string;
  ask: { beadId: string; toolUseId: string };
}

/** The "Asking" group: sessions blocked on a human right now, so it comes before every other group. */
export interface AskingGroupNode {
  kind: 'asking';
  id: string;
  label: string;
  children: AskNode[];
  icon: string;
  color?: string;
}

export type NeedsYouNode = GroupNode | SummaryNode | AskingGroupNode;

/** One pending ask as a row: shared by the old Asking group below and the Active Beads pane's Answer
 * sub-group (bw-nzzt.2, which folds pending asks into it instead of a separate top-level group). */
function askNode(a: PendingAsk): AskNode {
  const interaction = toInteraction(a);
  return {
    id: a.beadId,
    treeId: `needsyou.asking:${a.beadId}:${a.toolUseId}`,
    ask: { beadId: a.beadId, toolUseId: a.toolUseId },
    label: `${a.beadId} ${interaction.kind}`,
    description: interaction.prompt,
    tooltip: `${a.beadId} is waiting for the user: ${interaction.kind} — ${interaction.prompt}
Click to answer. A closed notification does not answer it.`,
    contextValue: 'needsyou.asking',
    icon: 'comment-discussion',
    color: NEEDS_USER,
  };
}

function askingGroup(asks: readonly PendingAsk[]): AskingGroupNode {
  return {
    kind: 'asking',
    id: 'needsyou.asking',
    label: `Asking (${asks.length})`,
    icon: 'comment-discussion',
    color: NEEDS_USER,
    children: asks.map(askNode),
  };
}

/** Pending asks first (Asking), then one group per kind that has entries, in the model's order, then a summary of beads with no acceptance criteria. */
export function needsYouNodes(model: DispatchModel, asks: readonly PendingAsk[] = []): NeedsYouNode[] {
  const items = new Map(model.items.map((i) => [i.id, i]));
  const groups: GroupNode[] = [];
  for (const entry of model.needsYou) {
    let group = groups.find((g) => g.needsYouKind === entry.kind);
    if (!group) {
      const p = PRESENTATION[entry.kind];
      group = { kind: 'group', id: `needsyou.${entry.kind}`, needsYouKind: entry.kind, label: '', children: [], icon: p.icon, color: p.color };
      groups.push(group);
    }
    group.children.push(childNode(entry, items.get(entry.id)!));
  }
  for (const g of groups) {
    g.label = `${PRESENTATION[g.needsYouKind].label} (${g.children.length})`;
  }
  const nodes: NeedsYouNode[] = [...(asks.length > 0 ? [askingGroup(asks)] : []), ...groups];
  if (model.ledger.noCriteria > 0) {
    const n = model.ledger.noCriteria;
    nodes.push({
      kind: 'summary',
      id: 'needsyou.no-criteria',
      label: `${n} bead${n === 1 ? '' : 's'} without acceptance criteria`,
      tooltip: 'These open beads fail the criteria check, so they are never eligible until criteria are written.',
    });
  }
  return nodes;
}

/** A Needs-you bead row. `sessionLog` is the saved output of its last background session, when there is one
 * (bw-rdcs.18); `verifyLog` is the full-output log of the verify run that failed it, when one was recorded (bw-fgum). */
export interface NeedsYouChild extends BeadNode {
  sessionLog?: string;
  verifyLog?: string;
}

/** A failed bead with no `dispatch_session` (an old manual claim) has no session for Show Session to resume (bw-rdcs.19 AC3). */
const NO_SESSION_FAILED_HINT = 'No session to resume: Verify now re-checks it as it stands; otherwise set it aside and start it again.';

/**
 * A `session-dead` bead an old Take over relabelled `dispatch-human` without anything ever actually claiming it
 * (bw-seub): it has no `dispatch_session` for Show Session to resume. Reuses `NO_SESSION_FAILED_HINT`'s wording.
 */
const NEVER_CLAIMED_HINT = NO_SESSION_FAILED_HINT;

/** `failed` and `blocked` are the same underlying `dispatch-failed` state (bw-fdpq): a `blocked` bead carries the
 * same `why`/session log/verify log, and the same no-session hint, as a `failed` one. */
const FAILED_LIKE_KINDS: readonly NeedsYouKind[] = ['failed', 'blocked', 'criteria-unmet'];

/** `PRESENTATION`'s icon/colour, overridden the same way `dispatchTreeModel.ts`'s `pendingOverride` overrides a
 * lifecycle row (AC2/AC6): Retry on a Failed row marks it pending the instant it fires, so its word and icon
 * change here too, not only on the Active Beads/All Issues trees' own lifecycle rows. */
function pendingDescription(baseDescription: string, p: Icon, pending: PendingView | undefined, id: string): { description: string; icon: string; color?: string } {
  const entry = pending?.get(id);
  if (entry) {
    return { description: pendingLabel(entry), icon: 'sync', color: p.color };
  }
  const failure = pending?.failureFor(id);
  return failure ? { description: `${baseDescription} · ${failure}`, icon: 'warning', color: p.color } : { description: baseDescription, icon: p.icon, color: p.color };
}

const usd = (n: number): string => `$${n.toFixed(2)}`;

/** The row's short note for a runaway alert (bw-jbnb.8): the amount spent, or how long without a commit. */
function runawayText(a: RunawayAlert): string {
  return a.kind === 'over-spend' ? (a.extraUsage ? 'extra usage started' : `${usd(a.usd)} spent`) : `no commit for ${a.minutes}m`;
}

function runawayDetail(a: RunawayAlert): string {
  if (a.kind === 'over-spend' && a.extraUsage) {
    return `This session passed a plan limit and is now using extra usage, which bills real money at API rates (${usd(a.usd)} so far when first seen). Nothing was stopped: Stop it, or Dismiss.`;
  }
  return a.kind === 'over-spend'
    ? `Spent ${usd(a.usd)} so far this session (limit ${usd(a.limitUsd)}).`
    : `No new commit on its branch for ${a.minutes} minutes while the session keeps working (limit ${a.limitMinutes}).`;
}

/** What a person reviews for a bead the Merge gate let land under a human-after rule (bw-uvke.9). */
const REVIEW_AFTER_NOTE = 'review the diff, the handoff summary and the evidence';

/** A kind's own word without the "Waiting on you · " lead-in, for a row already under the Needs You header (bw-hbeg). */
const flatWord = (kind: NeedsYouKind): string => PRESENTATION[kind].label.replace(/^Needs the user · /, '');

/**
 * `flat` (bw-hbeg): the row stands directly under Needs You with no sub-group naming its kind, so its description
 * leads with its own state word ("Question · P2", "Session lost · P1") instead of the priority.
 */
function childNode(entry: NeedsYouEntry, item: DispatchItem, pending?: PendingView, flat = false): NeedsYouChild {
  // bw-eptd.3: a Waiting-on-you row shows its own reason's word and icon, whatever group it is in; Ready to merge is one (bw-eptd.7).
  const reasonOf = waitingOnYouReasonOf(item);
  const reason = reasonOf !== undefined ? WAITING_REASON_PRESENTATION[reasonOf] : undefined;
  const p = reason ? { ...PRESENTATION[entry.kind], icon: reason.icon } : PRESENTATION[entry.kind];
  const failedLike = FAILED_LIKE_KINDS.includes(entry.kind);
  const hint = failedLike && !item.hasDispatchSession ? NO_SESSION_FAILED_HINT : entry.kind === 'session-dead' && item.neverClaimed ? NEVER_CLAIMED_HINT : p.hint;
  const runaway = item.runaway?.kind === entry.kind ? item.runaway : undefined;
  const note =
    entry.kind === 'review' && (item.afterMergeSteps ?? []).length > 0
      ? ` · ${item.afterMergeSteps!.join('; ')}`
      : entry.kind === 'review' && item.gateReview
        ? ` · ${REVIEW_AFTER_NOTE}`
        : entry.kind === 'gate-label'
      ? ` · ${item.gateLabels.join(', ')}`
      : entry.kind === 'label-conflict'
        ? ` · ${(item.labelConflict ?? []).join(', ')}`
        : runaway
          ? ` · ${runawayText(runaway)}`
          : entry.kind === 'billing-mismatch' && item.billingMismatch
            ? ` · ${item.billingMismatch.recorded} vs ${item.billingMismatch.probe}`
            : '';
  // Relaunch is for a running-but-not-live bead only, so a dead retrying one (bw-rzuv.3) and a dead in-session one
  // (bw-zsxw: still stalled, no live process/terminal -- Stop stays offered, but not Relaunch) each get their own row kind.
  const contextValue =
    entry.kind === 'ended-no-handoff' && item.state === 'retrying'
      ? 'needsyou.ended-no-handoff-retrying'
      : entry.kind === 'ended-no-handoff' && item.state === 'in-session'
        ? 'needsyou.ended-no-handoff-in-session'
        : // A stopped session is offered the verbs of a waiting one (Show Session first): package.json's menus key on `session-waiting`.
          `needsyou.${entry.kind === 'session-stopped' ? 'session-waiting' : entry.kind}`;
  const word = reason ? ` · ${waitingWordOf(item) ?? `Needs the user · ${reason.word}`}` : '';
  const steps = entry.kind === 'review' ? (item.afterMergeSteps ?? []) : [];
  const stepsText = steps.length > 0 ? `\nAfter merge, the user will need to:\n${steps.map((s, n) => `${n + 1}. ${s}`).join('\n')}` : '';
  const gateText = entry.kind === 'review' && item.gateReview
    ? `\nMerged under "${item.gateReview.rule}". ${REVIEW_AFTER_NOTE}.${item.gateReview.summary ? `\nSummary: ${item.gateReview.summary}` : ''}${
        item.gateReview.decisions?.length ? `\nDecisions to review:\n${item.gateReview.decisions.map((d) => `- ${d}`).join('\n')}` : ''
      }`
    : '';
  const base = flat ? `${reason ? reason.word : flatWord(entry.kind)} · P${item.priority}${note}` : `P${item.priority}${note}${word}`;
  const { description, icon, color } = pendingDescription(base, p, pending, item.id);
  return {
    id: item.id,
    label: `${item.id} ${item.title}`,
    description,
    // A failed or blocked bead says what is known: why (the verify reason, or the handoff's own summary when
    // blocked, which names the exit status when there was no handoff) and where the output is.
    tooltip: `${item.id}: ${item.title}\n${hint}${stepsText}${gateText}${entry.kind === 'label-conflict' ? `
Labels: ${(item.labelConflict ?? []).join(', ')}` : ''}${entry.kind === 'billing-mismatch' && item.billingMismatch ? `\n${item.billingMismatch.cause}.` : ''}${runaway ? `\n${runawayDetail(runaway)}` : ''}${failedLike && item.why !== undefined ? `\n${item.why}` : ''}${
      failedLike && item.sessionLog !== undefined ? `\nSession output: ${item.sessionLog}` : ''
    }${failedLike && item.verifyLog !== undefined ? `\nVerify output: ${item.verifyLog}` : ''}`,
    contextValue,
    icon,
    color,
    ...(item.sessionLog !== undefined ? { sessionLog: item.sessionLog } : {}),
    ...(item.verifyLog !== undefined ? { verifyLog: item.verifyLog } : {}),
  };
}

/** The guard-friction row's id: not a bead id, so no bead verb (`viewItem != needsyou.guard-friction` in package.json) applies to it. */
export const GUARD_FRICTION_ROW_ID = 'guard-friction';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 'es'}`;

/**
 * The guard-friction row (bw-vzgs.8): one row, not one per class, while the daily check found a false-denial
 * class newly over threshold or a fixed class that regressed. Open report and File beads are its verbs.
 */
export function guardFrictionNode(alert: GuardFrictionAlert): NeedsYouChild {
  const parts = [
    ...(alert.newClasses.length > 0 ? [`${plural(alert.newClasses.length, 'new guard misfire class')}`] : []),
    ...(alert.regressed.length > 0 ? [`${alert.regressed.length} regressed`] : []),
  ];
  const line = (c: FrictionClass) => `  ${c.key}: ${c.denials} denials, ${c.sessions} sessions${c.sinceInstall !== undefined ? `, ${c.sinceInstall} since install` : ''}${c.bead ? ` (${c.bead})` : ''}`;
  return {
    id: GUARD_FRICTION_ROW_ID,
    label: `Guard friction: ${parts.join(', ')}`,
    description: `checked ${alert.at.slice(0, 10)}`,
    tooltip: [
      'The daily guard-friction check found guard denials judged false: Open report shows the guard report and the friction dry run; File beads files them (after the user confirms).',
      ...(alert.newClasses.length > 0 ? ['Over threshold, no bead yet:', ...alert.newClasses.map(line)] : []),
      ...(alert.regressed.length > 0 ? ['Fixed, but denying again since install:', ...alert.regressed.map(line)] : []),
    ].join('\n'),
    contextValue: 'needsyou.guard-friction',
    icon: 'shield',
    color: NEEDS_USER,
  };
}

/** The capacity ask's row id: not a bead id (`viewItem == needsyou.capacity-ask` carries its three verbs, bw-yjdk.4). */
export const CAPACITY_ASK_ROW_ID = 'capacity-ask';

/**
 * The wait queue's capacity ask (bw-yjdk.4) as a Needs You row: one row, not a bead, while the queue is paused on
 * "this would run the period out". Continue / Continue just this one / Hold until reset are its sidebar verbs, so
 * it can be answered from the sidebar alone (bw-eazq parity); no answer means the queued beads stay held.
 */
export function capacityAskNode(ask: CapacityAsk): NeedsYouChild {
  return {
    id: CAPACITY_ASK_ROW_ID,
    label: `Queue paused: ${ask.period} would run out`,
    description: `${ask.waiting} waiting`,
    tooltip: `${ask.text}\nNo answer holds the queued beads until the ${ask.period} resets (${ask.resetISO}); a running bead is never stopped.`,
    contextValue: 'needsyou.capacity-ask',
    icon: 'dashboard',
    color: NEEDS_USER,
  };
}

/**
 * A bead the Launch gate holds (bw-uvke.12) as a Waiting-on-you row with reason `launch-approval`. It is not a dispatched
 * bead (no `dispatch-*` label yet), so it is built from the eligibility verdict rather than a `DispatchItem`;
 * Approve launch (`needsyou.launch-approval`) writes the approval, after which eligibility passes.
 */
export function launchApprovalNode(issue: Pick<Issue, 'id' | 'title' | 'priority'>, message: string): NeedsYouChild {
  return {
    id: issue.id,
    label: `${issue.id} ${issue.title}`,
    description: `${LAUNCH_APPROVAL_WORD} · P${issue.priority}`,
    tooltip: `${issue.id}: ${issue.title}\nNeeds the user · ${LAUNCH_APPROVAL_WORD}: ${message}. Approve launch lets it start; nothing runs until then.`,
    contextValue: `needsyou.${LAUNCH_APPROVAL}`,
    icon: 'rocket',
    color: NEEDS_USER,
  };
}

/**
 * A bead whose action never reported within its limit (bw-gyke.6): a Needs-you row saying the action did not
 * finish. Built from the registry's timed-out record and the model's item, so it reads like any bead row; its
 * context value matches no menu, so no verb is offered that would act on a half-finished action.
 */
export function timedOutActionRows(
  timedOut: ReadonlyMap<string, { message: string }>,
  items: readonly Pick<DispatchItem, 'id' | 'title' | 'priority'>[] = [],
): NeedsYouChild[] {
  return [...timedOut].map(([id, t]) => {
    const item = items.find((i) => i.id === id);
    return {
      id,
      label: item ? `${id} ${item.title}` : id,
      description: `Did not finish${item ? ` · P${item.priority}` : ''}`,
      tooltip: `${id}: ${t.message}. Check its state before trying again; starting the action again clears this.`,
      contextValue: 'needsyou.action-timeout',
      icon: 'warning',
      color: NEEDS_USER,
    };
  });
}

/** The word a held-for-launch row shows after "Waiting on you · ". */
export const LAUNCH_APPROVAL_WORD = 'Launch approval';

/** The rows for the beads `checkEligibility` held at the Launch gate (and for nothing else), in the order given. */
export function launchApprovalRows(ineligible: readonly Ineligible[]): NeedsYouChild[] {
  return ineligible.flatMap((x) => {
    const hold = x.reasons.find((r) => r.waitingReason === LAUNCH_APPROVAL);
    return hold ? [launchApprovalNode(x.issue, hold.message)] : [];
  });
}

/** The Needs You kinds that are heuristics (bw-hbeg): their beads stay in Working, flagged on the row, so they never name a Needs You row. */
export const WORKING_HEURISTIC_KINDS: readonly NeedsYouKind[] = ['stalled', 'no-commit', 'queue-stale', 'stale'];

/**
 * The kind a Needs You bead's row is built as: its first entry in the model's order that is neither a Working heuristic
 * nor `label-conflict` (the conflict's own verb rides on the row's `;conflict=1;` menu fact whatever its kind), else
 * `label-conflict` itself -- the bead's only reason to be here. Undefined when the model has no entry for it.
 */
function rowKindOf(entries: readonly NeedsYouKind[]): NeedsYouKind | undefined {
  return entries.find((k) => k !== 'label-conflict' && !WORKING_HEURISTIC_KINDS.includes(k)) ?? entries.find((k) => k === 'label-conflict');
}

/**
 * The Active Beads pane's Needs You group (bw-hbeg; the Now tab's Needs You column reads it too, bw-rjtj): one flat list, pending asks first (a session blocked on you right now, even
 * when its own bead reads as Working), then every bead `activeBeadsGroupOf` puts in Needs You, newest `updated_at`
 * first whatever its state (`touchedAgeMs`; a bead with no timestamp last, then by id), then the guard-friction row.
 * Each bead row carries its own state's icon and word (`childNode`, flat).
 */
export function activeBeadsNeedsYouRows(
  model: DispatchModel,
  asks: readonly PendingAsk[] = [],
  pending?: PendingView,
  friction?: GuardFrictionAlert,
  capacityAsk?: CapacityAsk,
  /** Beads held at the Launch gate (bw-uvke.12), from `launchApprovalRows`: not dispatched yet, so not in `model.needsYou`. */
  launchRows: readonly NeedsYouChild[] = [],
): (NeedsYouChild | AskNode)[] {
  const kinds = new Map<string, NeedsYouKind[]>();
  for (const e of model.needsYou) {
    kinds.set(e.id, [...(kinds.get(e.id) ?? []), e.kind]);
  }
  const age = (i: DispatchItem): number => i.touchedAgeMs ?? Infinity;
  const beads = model.items
    .filter((i) => activeBeadsGroupOf(i) === 'needsYou')
    .sort((a, b) => age(a) - age(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((i) => {
      const kind = rowKindOf(kinds.get(i.id) ?? []);
      return kind === undefined ? [] : [childNode({ id: i.id, kind }, i, pending, true)];
    });
  return [...asks.map(askNode), ...(capacityAsk ? [capacityAskNode(capacityAsk)] : []), ...launchRows, ...beads, ...(friction ? [guardFrictionNode(friction)] : [])];
}

/**
 * THE "need you" count (bw-hfze.3): exactly the rows under the sidebar's Needs You group. The status bar, the activity-bar
 * badge, the strip's text and the group's label all show this one number, so they cannot disagree.
 */
export const activeBeadsNeedsYouCount = (model: DispatchModel, asks: readonly PendingAsk[] = [], friction?: GuardFrictionAlert, capacityAsk?: CapacityAsk, launchRows: readonly NeedsYouChild[] = []): number =>
  activeBeadsNeedsYouRows(model, asks, undefined, friction, capacityAsk, launchRows).length;

export interface StatusBarState {
  text: string;
  tooltip: string;
  /** The window will go unused at this pace while ready work waits (bw-hjrn.2), or a period is running low (bw-hjrn.9). */
  warning: boolean;
}

/**
 * A window is judged to be going unused once its projected utilization at reset falls this far short of 100%;
 * a few points below full avoids flapping the warning for noise around an essentially-full window. A single
 * UI tuning value (`.claude/kit/DECISIONS.md`'s "never a decision" list), not a setting -- bw-hjrn.5's budget
 * rule may replace it with something the dispatcher itself acts on.
 */
const UNUSED_WARNING_THRESHOLD_PCT = 5;

/** "46%", or "—" with no reading for this window yet (AC: no reading never reads as 0%). */
function pct(w: CapacityWindow | undefined): string {
  return w ? `${Math.round(Math.max(0, Math.min(100, w.utilization)))}%` : '—';
}

/**
 * `$(pulse) n need you`. The Window/Week percentages it carried (bw-hjrn.2) moved to the sidebar strip's meters,
 * the panel's own (bw-hjrn.16: users did not notice them down here); the tooltip keeps both figures, since they
 * explain the warning, which stays here as an alert rather than a meter. `now` is injectable for tests,
 * defaulting to the real clock since this is read at render time, not carried on the model. The warning background (rev-4 §6: "when the window will go unused while ready work
 * waits") projects the window's own reading to its reset at the current burn rate -- always an estimate, since
 * there is no sampled history to extrapolate from, so the tooltip names it as such. Pending asks count as
 * needing you, and are named in words: `(n asking)`.
 *
 * The low-fuel light (bw-hjrn.9): while either period is running low (`capacityWarning`, against the reserve
 * carried on the model), the same warning background, plus `$(warning) running low` in the text so colour is never
 * the only signal, and the row's own words in the tooltip. It warns whether or not work is ready. A window running
 * low is never also reported as going unused: the outlook's states are exclusive, and low fuel wins.
 */
export function statusBarState(model: DispatchModel, asking = 0, now: number = Date.now(), need: number = activeBeadsNeedsYouCount(model) + asking): StatusBarState {
  const { ledger, capacity } = model;
  const asks = asking > 0 ? ` (${asking} asking)` : '';
  const ready = ledger.byState.ready;
  const outlook = capacityOutlook(capacity, model.capacityReserve ?? DEFAULT_CAPACITY_RESERVE, now);
  const lowFuel = capacityWarning(outlook);
  const windowLow = outlook.window?.state === 'will-run-out' || outlook.window?.state === 'in-reserve';
  const windowProjected = capacity?.window ? projectedUtilization(capacity.window, WINDOW_DURATION_MS, now) : undefined;
  const unused = !windowLow && windowProjected !== undefined && windowProjected <= 100 - UNUSED_WARNING_THRESHOLD_PCT && ready > 0;
  const windowText = pct(capacity?.window);
  const weekText = pct(capacity?.week);
  return {
    text: `$(bell) ${need} need the user${asks}${lowFuel ? ' · $(warning) running low' : ''}`,
    tooltip: `Window ${windowText} and week ${weekText} utilization${capacity ? '' : ' (no capacity reading yet)'}, ${need} need the user${asks}.${
      unused
        ? ` About ${Math.round(100 - (windowProjected ?? 100))}% of this window's capacity is projected to go unused at this pace (estimated) while ${ready} ready bead${ready === 1 ? '' : 's'} wait${ready === 1 ? 's' : ''}.`
        : ''
    }${lowFuel ? ` Running low: ${lowFuel.text}. ${lowFuel.hint}` : ''}`,
    warning: unused || lowFuel !== undefined,
  };
}

/** The `beadweaver.notifications.notifyOn` value as a set of known kinds; a non-array falls back to the default. */
export function parseNotifyOn(value: unknown): ReadonlySet<NeedsYouKind> {
  if (!Array.isArray(value)) {
    return new Set(DEFAULT_NOTIFY_ON);
  }
  return new Set(value.filter((k): k is NeedsYouKind => (NEEDS_YOU_KINDS as readonly unknown[]).includes(k)));
}

/**
 * Entries in `next` that were not in `prev` (same bead, same kind) and whose kind is in `notifyOn`.
 * `prev` undefined is the first model: a baseline, so opening VS Code never announces what was already waiting.
 */
export function newNeedsYou(prev: readonly NeedsYouEntry[] | undefined, next: readonly NeedsYouEntry[], notifyOn: ReadonlySet<NeedsYouKind>): NeedsYouEntry[] {
  if (!prev) {
    return [];
  }
  const before = new Set(prev.map((e) => `${e.kind}:${e.id}`));
  return next.filter((e) => notifyOn.has(e.kind) && !before.has(`${e.kind}:${e.id}`));
}

export function notificationText(entry: NeedsYouEntry, title: string): string {
  if (entry.kind === 'session-waiting') {
    return `${entry.id} is waiting on the user`;
  }
  if (entry.kind === 'session-stopped') {
    return `${entry.id}'s session stopped and is waiting for the user`;
  }
  return `${entry.id} ${title}: ${PRESENTATION[entry.kind].label.toLowerCase()}`;
}

/** Show Session (bw-eptd.2; bw-wbkk reverted bw-eptd.7's rename): the button a `session-waiting` notification carries; it runs `beadweaver.showSessionBead`. */
export const SHOW_SESSION_ACTION = 'Show Session';

/** The buttons a Needs-you notification offers: Show session for a session waiting on the human, none otherwise. */
export function notificationActions(entry: NeedsYouEntry): string[] {
  return entry.kind === 'session-waiting' || entry.kind === 'session-stopped' ? [SHOW_SESSION_ACTION] : [];
}
