/**
 * The bead card's redesigned anatomy (bw-zwhb, docs/design/dispatch-views.md "Card anatomy"), as pure functions: which of
 * six kinds a card is, the icon SHAPE that says so without colour, the running card's progress mode, the optional meta
 * line, and the epic header's one-segment-per-bead bar. The webview draws these; none of it touches the layout.
 */

/** The six looks of a card. The model has more states (queued, verifying, parked...); each collapses to one of these. */
export type CardKind = 'ready' | 'running' | 'decision' | 'blocked' | 'failed' | 'done';

/** The shape each kind's icon draws (AC1): distinct by outline/fill/dash/motion alone, so a greyscale screenshot still tells them apart. */
export const KIND_SHAPE: Record<CardKind, 'hollow' | 'ring-spin' | 'filled' | 'dashed' | 'filled-cross' | 'faint-filled'> = {
  ready: 'hollow',
  running: 'ring-spin',
  decision: 'filled',
  blocked: 'dashed',
  failed: 'filled-cross',
  done: 'faint-filled',
};

/** The words the header row and the legend use for each kind. */
export const KIND_LABEL: Record<CardKind, string> = {
  ready: 'Ready',
  running: 'Running',
  decision: 'Needs the user',
  blocked: 'Waiting on other beads',
  failed: 'Checks failed',
  done: 'Done',
};

/** The order the group header's bar and legend list the kinds in: done first, blocked last. */
export const KIND_ORDER: readonly CardKind[] = ['done', 'running', 'decision', 'failed', 'ready', 'blocked'];

const RUNNING_STATES: ReadonlySet<string> = new Set(['in-session', 'queued', 'retrying', 'verifying', 'merging', 'cleanup-pending', 'yours']);
const FAILED_STATES: ReadonlySet<string> = new Set(['failed', 'session-lost', 'runner-offline', 'parked']);
const BLOCKED_STATES: ReadonlySet<string> = new Set(['waiting', 'gated', 'deferred', 'outside']);

/**
 * The kind a card is. A bead waiting on a person -- `needs-input`, a merge to approve, or any session/failure that
 * reports a `waitingReason` -- is a decision, not a failure or a run.
 */
export function cardKindOf(c: { state: string; done?: boolean; waitingReason?: string; stalled?: boolean; queueWaitReason?: string }): CardKind {
  if (c.done || c.state === 'closed') {
    return 'done';
  }
  if (c.state === 'needs-input' || c.state === 'awaiting-merge' || c.waitingReason !== undefined) {
    return 'decision';
  }
  if (FAILED_STATES.has(c.state) || (c.state === 'in-session' && c.stalled === true)) {
    return 'failed';
  }
  // A queued bead held back by its own blockers is waiting, not running (bw-kvka); other queue waits (slots, pools) are unchanged.
  if (c.state === 'queued' && c.queueWaitReason === 'blocked') {
    return 'blocked';
  }
  if (RUNNING_STATES.has(c.state)) {
    return 'running';
  }
  if (BLOCKED_STATES.has(c.state)) {
    return 'blocked';
  }
  return 'ready';
}

/**
 * The phases a reported progress timeline moves through, in order (docs/design/progress.md, `PhaseName` in events.ts):
 * `rebase` can recur and sits outside the sequence, so it has no step number.
 */
export const PHASE_SEQUENCE: readonly string[] = ['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'handoff'];

export type CardProgress = { mode: 'known'; step: number; total: number } | { mode: 'unknown' };

/**
 * The running card's progress mode (bw-zwhb): "step N of M" when the activity reports a step total -- here, when the
 * current phase is one of the {@link PHASE_SEQUENCE} -- and the sweeping "steps unknown" bar otherwise.
 */
export function progressOf(phase: { label: string } | undefined): CardProgress {
  const step = phase ? PHASE_SEQUENCE.indexOf(phase.label.split(':')[0].trim()) + 1 : 0;
  return step > 0 ? { mode: 'known', step, total: PHASE_SEQUENCE.length } : { mode: 'unknown' };
}

/** "step 3 of 8" / "steps unknown". */
export function progressText(p: CardProgress): string {
  return p.mode === 'known' ? `step ${p.step} of ${p.total}` : 'steps unknown';
}

/**
 * The bold name on a running card's live line (bw-jjgt). Every `running`-kind state draws that line, but a
 * reported phase only describes a live session (`in-session`/`retrying`, as `currentPhaseWord` has it): a bead
 * that has moved on to verifying or merging reads its own state's word, the one the Active Beads row shows.
 */
export function liveNameOf(c: { state: string; phase?: { label: string; ac?: number; behavior?: number }; word: string }): string {
  if (c.state === 'in-session' || c.state === 'retrying') {
    return c.phase ? phaseName(c.phase) : c.state === 'in-session' ? 'Working' : c.word;
  }
  return c.word;
}

/** A phase's name for the live section: "read-source" -> "Read-source"; the reported `ac.behavior` rides along when present. */
export function phaseName(phase: { label: string; ac?: number; behavior?: number }): string {
  const base = phase.label.split(':')[0].trim();
  const cased = base.charAt(0).toUpperCase() + base.slice(1);
  return phase.ac !== undefined && phase.behavior !== undefined ? `${cased} ${phase.ac}.${phase.behavior}` : cased;
}

export interface MetaFacts {
  kind: CardKind;
  /** The bead's open blockers' short ids. */
  waitingOn: readonly string[];
  /** The beads that become eligible once this closes, short ids. */
  unblocks: readonly string[];
  /** A decision card's option count, when the agent is asking a question with a fixed set. */
  options?: number;
  /** A done card: the verify result and how long ago, e.g. "2h ago". */
  verified?: { passed: boolean; ago?: string };
  /** The bead's dispatch state. `awaiting-merge` shares kind `decision` with a question, so the kind alone cannot tell them apart. */
  state?: string;
  /** How long ago, e.g. "2h ago", for a Ready to merge card's "Verify passed" line, when known. */
  ago?: string;
}

/** The card's one optional meta line, only when it is informative; `tone` colours it (green passed, amber asking). */
export function metaLineOf(f: MetaFacts): { text: string; tone?: 'green' | 'amber' } | undefined {
  if (f.kind === 'blocked' && f.waitingOn.length > 0) {
    return { text: `Waiting on ${f.waitingOn.join(', ')}` };
  }
  if (f.kind === 'done' && f.verified?.passed) {
    return { text: `✓ Verify passed${f.verified.ago ? ` · ${f.verified.ago}` : ''}`, tone: 'green' };
  }
  if (f.kind === 'decision' && f.state === 'awaiting-merge') {
    // Ready to merge is a verified, finished bead, not a question (dispatch-views.md): it gets the green line.
    return { text: `✓ Verify passed${f.ago ? ` · ${f.ago}` : ''}`, tone: 'green' };
  }
  if (f.kind === 'decision') {
    return { text: f.options !== undefined && f.options > 0 ? `Agent is asking · ${f.options} option${f.options === 1 ? '' : 's'}` : 'Agent is asking', tone: 'amber' };
  }
  if (f.kind !== 'done' && f.unblocks.length > 0) {
    return { text: `Unblocks ${f.unblocks.join(', ')}` };
  }
  return undefined;
}

export interface KindCount {
  kind: CardKind;
  count: number;
}

/** One entry per kind that has beads, in {@link KIND_ORDER}: the group header's bar segments and legend items. */
export function kindCounts(kinds: readonly CardKind[]): KindCount[] {
  return KIND_ORDER.map((kind) => ({ kind, count: kinds.filter((k) => k === kind).length })).filter((s) => s.count > 0);
}

/** "9 / 15 done"; the group's total counts the closed beads too. */
export function doneText(done: number, total: number): string {
  return `${done} / ${total} done`;
}

/** The kinds whose header row shows the elapsed time (running and decision cards only). */
export const ELAPSED_KINDS: ReadonlySet<CardKind> = new Set(['running', 'decision']);
