/**
 * DispatchActions (docs/design/dispatch-views.md §9): the one writer behind the cockpit's commands.
 * Sling, Attach and Relaunch go through the `Launcher`, which keeps its serialization and re-reads
 * of bd; Hand Back and Set Epic Priority are the writes made here; each reads the bead back. No
 * `vscode` import: confirmation and the note prompt are a port.
 */

import { BackendError, IssueBackend } from '../backend/types';
import { isDispatchLabel, META_FAILURE_REASON, META_SESSION_ID } from './conventions';
import { LaunchResult, RelaunchResult, SlingContext, TakeoverResult } from './launcher';
import { DispatchModel } from './model/dispatch';

export interface ActionsLauncher {
  launch(id: string, context?: SlingContext): Promise<LaunchResult>;
  relaunch(id: string): Promise<RelaunchResult>;
  takeover(id: string): Promise<TakeoverResult>;
}

/** Fresh reads: the read-back after a hand back must not come from a cached snapshot. */
export type ActionsBackend = Pick<IssueBackend, 'show' | 'removeLabel' | 'unsetMetadata' | 'appendNotes' | 'setPriority' | 'setStatus'>;

export interface ActionsUi {
  /** Resolves true only on an explicit yes. */
  confirm(message: string): Promise<boolean>;
  /** The optional note for a hand back: '' for none, undefined when the prompt was cancelled. */
  askNote(beadId: string): Promise<string | undefined>;
}

export interface ActionsDeps {
  launcher: ActionsLauncher;
  backend: ActionsBackend;
  ui: ActionsUi;
  /** The latest model; undefined before the first read. */
  model: () => DispatchModel | undefined;
  /** Called after a write, so the views re-read. */
  refresh: () => void;
}

export type SlingResult = LaunchResult | { launched: false; reason: 'none-eligible'; message: string };
/** One bead's outcome in a batch sling: the launcher's own result, or `error` when it threw. */
export type BatchSlingResult = { id: string } & (LaunchResult | { launched: false; reason: 'error'; message: string });
export type HandBackResult = { handedBack: true } | { handedBack: false; reason: 'not-held' | 'cancelled'; message: string };

export type SetEpicPriorityResult = { ok: true } | { ok: false; message: string };

export class DispatchActions {
  constructor(private readonly deps: ActionsDeps) {}

  /** Launch `id`, recording its position in the queue as the sling's rank. A bead not in the queue is still passed on: the launcher decides. */
  async sling(id: string): Promise<LaunchResult> {
    const at = this.deps.model()?.queue.indexOf(id) ?? -1;
    return this.deps.launcher.launch(id, at >= 0 ? { rank: at + 1 } : {});
  }

  /**
   * Sling `ids` one at a time, in order (docs/design/dispatch-views.md C5): each launch is awaited before the
   * next, so the launcher re-checks every bead against what the earlier ones changed. A refusal or a throw is
   * reported for its bead and the batch goes on; the batch is advice, the launcher is the enforcement point.
   */
  async slingBatch(ids: readonly string[]): Promise<BatchSlingResult[]> {
    const results: BatchSlingResult[] = [];
    for (const id of ids) {
      try {
        results.push({ id, ...(await this.sling(id)) });
      } catch (err) {
        results.push({ id, launched: false, reason: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    }
    return results;
  }

  /** Launch the #1 bead of the queue. */
  async slingNext(): Promise<SlingResult> {
    const next = this.deps.model()?.queue[0];
    if (next === undefined) {
      return { launched: false, reason: 'none-eligible', message: 'No eligible bead to sling' };
    }
    return this.sling(next);
  }

  /** Attach is the take-over (docs/design/dispatch-views.md §4.6): a focused terminal accepts input, so the bead becomes human-owned. */
  attach(id: string): Promise<TakeoverResult> {
    return this.deps.launcher.takeover(id);
  }

  relaunch(id: string): Promise<RelaunchResult> {
    return this.deps.launcher.relaunch(id);
  }

  /**
   * Return a held bead to the human: remove every `dispatch-*` label (and `failure_reason`), clear
   * `claude_session_id` (docs/decisions/product.md, "Hand back reopens the bead"; a stale session
   * tag on a reopened bead would trip the one-bead-per-worker ownership guard for whichever session
   * held it), set status `open` so the bead re-enters the Queue tree instead of showing `outside`
   * (§4.6), append the optional note, then read the bead back. `git_worktree_path`/`git_branch` are
   * left untouched: the worktree link survives so a relaunch can still find it. Throws if the
   * read-back disagrees, so a silent no-op is not reported as success.
   */
  async handBack(id: string): Promise<HandBackResult> {
    const { backend, ui } = this.deps;
    const before = await backend.show(id);
    const labels = (before.labels ?? []).filter(isDispatchLabel);
    if (labels.length === 0) {
      return { handedBack: false, reason: 'not-held', message: `${id} carries no dispatch-* label` };
    }
    const hasReason = before.metadata?.[META_FAILURE_REASON] !== undefined;
    const hasSession = before.metadata?.[META_SESSION_ID] !== undefined;
    const what = `${labels.join(', ')}${hasReason ? ` and ${META_FAILURE_REASON}` : ''}`;
    if (!(await ui.confirm(`Hand ${id} back? This removes ${what} and reopens the bead, so the dispatcher stops managing it.`))) {
      return { handedBack: false, reason: 'cancelled', message: 'Hand back cancelled' };
    }
    const asked = await ui.askNote(id);
    if (asked === undefined) {
      return { handedBack: false, reason: 'cancelled', message: 'Hand back cancelled' };
    }
    const note = asked.trim();

    for (const label of labels) {
      await backend.removeLabel(id, label);
    }
    if (hasReason) {
      await backend.unsetMetadata(id, META_FAILURE_REASON);
    }
    if (hasSession) {
      await backend.unsetMetadata(id, META_SESSION_ID);
    }
    await backend.setStatus(id, 'open');
    if (note !== '') {
      await backend.appendNotes(id, `Handed back by the human:\n${note}`);
    }
    this.deps.refresh();

    const after = await backend.show(id);
    const problems = [
      (after.labels ?? []).some(isDispatchLabel) ? 'a dispatch-* label' : '',
      hasReason && after.metadata?.[META_FAILURE_REASON] !== undefined ? META_FAILURE_REASON : '',
      hasSession && after.metadata?.[META_SESSION_ID] !== undefined ? META_SESSION_ID : '',
      after.status !== 'open' ? `status ${after.status}` : '',
      note !== '' && !after.notes?.includes(note) ? 'the note' : '',
    ].filter(Boolean);
    if (problems.length > 0) {
      throw new BackendError('bad-output', `${id} still has ${problems.join(' and ')} when read back after the hand back`);
    }
    return { handedBack: true };
  }

  /**
   * Epic order is the epics' bd priority (docs/design/dispatch-views.md Q11), so moving an epic is a
   * priority write. Refreshes so the queue re-ranks, then reads the epic back and throws if its priority
   * is not the one asked for: a silent no-op must not be reported as a move.
   */
  async setEpicPriority(id: string, priority: number): Promise<SetEpicPriorityResult> {
    const { backend } = this.deps;
    const epic = await backend.show(id);
    if (epic.issueType !== 'epic') {
      return { ok: false, message: `${id} is a ${epic.issueType}, not an epic` };
    }
    await backend.setPriority(id, priority);
    this.deps.refresh();
    const after = await backend.show(id);
    if (after.priority !== priority) {
      throw new BackendError('bad-output', `${id} is P${after.priority} when read back, not the P${priority} asked for`);
    }
    return { ok: true };
  }
}
