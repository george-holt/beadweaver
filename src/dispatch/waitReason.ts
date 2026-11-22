/**
 * What a `dispatch-queued` bead waits for, derived from the snapshot (bw-szyr.1). The stored `dispatch_wait_reason`
 * used to be the source, which cost a bead-store write per skipped bead per change; now the sidebar row and the bead
 * panel read this, and the store keeps a reason only for a bead the wait queue held (a capacity `window:`/`week:` hold)
 * or skipped for overlap, i.e. facts the snapshot cannot derive. Pure; no I/O.
 */
import type { Issue } from '../backend/types';
import { fullPool, poolOccupancy } from './eligibility';
import { effectiveBlockers } from './epicSling';
import { slotsUsed } from './slots';
import { budgetFromWaitReason, META_DISPATCH_WAIT_REASON, poolFromWaitReason, waitReasonPool, WAIT_REASON_BLOCKED, WAIT_REASON_HEADROOM, WAIT_REASON_SESSIONS } from './conventions';

/** What the derivation reads, computed once per snapshot. */
export interface WaitReasonContext {
  issues: readonly Issue[];
  /** `beadweaver.lite.maxSessions`. */
  max: number;
  /** Slots in use: running beads plus beads with a live session (slots.ts). */
  slotsUsed: number;
  poolSizes: Readonly<Record<string, number>>;
  occupancy: ReturnType<typeof poolOccupancy>;
  /** Admission is holding starts back (bw-szyr.2, `Admission.isWaiting`): queued beads with a free slot wait for headroom. */
  headroomWait: boolean;
}

export function waitReasonContext(issues: readonly Issue[], live: ReadonlySet<string>, max: number, poolSizes: Readonly<Record<string, number>> = {}, headroomWait = false): WaitReasonContext {
  return { issues, max, slotsUsed: slotsUsed(issues, live), poolSizes, occupancy: poolOccupancy(issues), headroomWait };
}

/**
 * The wait reason `issue` shows, in the stored vocabulary (`blocked`, `pool:<name>`, `sessions`, `window:<ISO>`...):
 * open blockers first, then a capacity hold the wait queue recorded, a full pool, a full session cap, and last a
 * stored reason nothing in the snapshot contradicts (`overlap:<file> with <id>`). Undefined: nothing to wait for
 * but the next pass.
 */
export function deriveWaitReason(issue: Issue, ctx: WaitReasonContext): string | undefined {
  const raw = issue.metadata?.[META_DISPATCH_WAIT_REASON];
  const stored = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined;
  if (effectiveBlockers(issue, ctx.issues).length > 0) {
    return WAIT_REASON_BLOCKED;
  }
  if (budgetFromWaitReason(stored) !== undefined) {
    return stored;
  }
  const full = fullPool(issue.labels ?? [], { sizes: ctx.poolSizes, ...ctx.occupancy });
  if (full?.pool !== undefined) {
    return waitReasonPool(full.pool);
  }
  if (ctx.slotsUsed >= ctx.max) {
    return WAIT_REASON_SESSIONS;
  }
  // A free slot and a pool with room, yet nothing starts: admission is waiting for headroom (a stored overlap reason still wins below).
  if (ctx.headroomWait && (stored === undefined || stored === WAIT_REASON_SESSIONS || stored === WAIT_REASON_BLOCKED)) {
    return WAIT_REASON_HEADROOM;
  }
  // A stored `blocked`/`sessions` the snapshot no longer backs reads the same as no reason (waitingFor): "a session slot".
  const storedPool = poolFromWaitReason(stored);
  // A stored pool reason for a pool whose size is known and not full is stale; with no size known (no settings), keep it.
  return storedPool !== undefined && ctx.poolSizes[storedPool] !== undefined ? undefined : stored;
}
