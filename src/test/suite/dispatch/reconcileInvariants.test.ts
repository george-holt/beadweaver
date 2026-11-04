import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import {
  isDispatchLabel,
  LABEL_CLEANUP_PENDING,
  LABEL_HOLD,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_HUMAN,
  LEGACY_LABEL_NEEDS_INPUT,
  LEGACY_LABEL_SUBMITTED,
} from '../../../dispatch/conventions';
import { Proposal, ReconcileFacts, reconcileBead, releaseHold, verifyOwed } from '../../../dispatch/reconcile';
import { bead, NOW } from './model/fixture';

/**
 * Invariants of reconcileBead, verifyOwed and releaseHold (bw-jztx.8; src/dispatch/reconcile.ts, docs/design/
 * conventions.md "Reconcile (lite)" rule table). Every combination of status x labels x worktree x handoff/verify
 * records x live session x session status x verify in flight x grace, checked against rules written from the table.
 */

const GRACE_MS = 120_000;
const AT = { old: '2026-10-09T23:00:00Z', mid: '2026-10-10T00:00:00Z', new: '2026-10-10T01:00:00Z' };
const verifyRecord = (at: string) => JSON.stringify({ at, outcome: 'passed' });

const LABEL_SETS: string[][] = [
  [],
  [LABEL_RUNNING],
  [LABEL_RETRYING],
  [LABEL_VERIFYING],
  [LABEL_WAITING],
  [LABEL_NEEDS_MERGE],
  [LABEL_MERGING],
  [LABEL_PARKED],
  [LABEL_QUEUED],
  [LABEL_CLEANUP_PENDING],
  [LABEL_PR_OPEN],
  [LEGACY_LABEL_NEEDS_INPUT],
  [LEGACY_LABEL_FAILED],
  [LEGACY_LABEL_HUMAN],
  [LEGACY_LABEL_SUBMITTED],
  [LABEL_RUNNING, LABEL_HOLD],
  [LABEL_NEEDS_MERGE, LABEL_HOLD],
  [LABEL_RUNNING, LABEL_MERGING],
];

/** handoff_at / verify record combinations: none, a handoff only, a verify only, handoff after verify, verify after handoff. */
const RECORDS: { name: string; meta: Record<string, unknown> }[] = [
  { name: 'no records', meta: {} },
  { name: 'handoff only', meta: { handoff_at: AT.mid } },
  { name: 'verify only', meta: { verify: verifyRecord(AT.mid) } },
  { name: 'handoff after verify', meta: { handoff_at: AT.new, verify: verifyRecord(AT.old) } },
  { name: 'verify after handoff', meta: { handoff_at: AT.old, verify: verifyRecord(AT.new) } },
];

interface Case {
  name: string;
  issue: Issue;
  facts: ReconcileFacts;
  proposal: Proposal;
}

function cases(): Case[] {
  const out: Case[] = [];
  for (const status of ['open', 'in_progress', 'closed'] as const) {
    for (const labels of LABEL_SETS) {
      for (const worktree of ['', 'wt/bw-x']) {
        for (const rec of RECORDS) {
          for (const live of [false, true]) {
            for (const sessionStatus of [undefined, 'waiting', 'busy'] as const) {
              for (const verifyInFlight of [false, true]) {
                for (const notLive of [undefined, NOW - 1000, NOW - 600_000]) {
                  const issue = bead('bw-x', { status, labels, metadata: { ...rec.meta, ...(worktree ? { git_worktree_path: worktree } : {}) } });
                  const facts: ReconcileFacts = { live, sessionStatus, verifyInFlight, notLiveSinceMs: notLive, now: NOW, graceMs: GRACE_MS };
                  const name = `${status} [${labels.join(',')}] ${worktree ? 'worktree' : 'no worktree'} ${rec.name} ${live ? 'live' : 'dead'}${sessionStatus ? ` ${sessionStatus}` : ''}${verifyInFlight ? ' in-flight' : ''} notLiveSince ${notLive === undefined ? 'unseen' : NOW - notLive}`;
                  out.push({ name, issue, facts, proposal: reconcileBead(issue, facts) });
                }
              }
            }
          }
        }
      }
    }
  }
  return out;
}

const NOT_VERIFIABLE = [LABEL_MERGING, LABEL_PR_OPEN, LABEL_PARKED, LABEL_QUEUED, LABEL_CLEANUP_PENDING];

suite('reconcile invariants, every state x claim x verify result x live session (bw-jztx.8)', () => {
  const started = performance.now();
  const all = cases();
  const buildMs = performance.now() - started;
  const violations = (holds: (c: Case) => boolean): string[] => all.filter((c) => !holds(c)).map((c) => c.name);

  test('the enumeration is non-trivial', () => {
    assert.strictEqual(all.length, 3 * LABEL_SETS.length * 2 * RECORDS.length * 2 * 3 * 2 * 3);
    assert.ok(new Set(all.map((c) => c.proposal.kind)).size >= 8, 'most rule kinds are reached');
  });

  // reconcile.ts:296-304 and the table's R3 / R3b rows: a closed bead only ever gets the cleanup rules, never a verify or a relabel.
  test('a closed bead only ever gets a cleanup rule or none', () => {
    assert.deepStrictEqual(violations((c) => c.issue.status !== 'closed' || (['retry-cleanup', 'mark-cleanup-pending', 'none'].includes(c.proposal.kind) && c.proposal.relabel === undefined)), []);
  });

  // reconcile.ts:305-309 (bw-eptd.5): "a held bead is skipped before anything else proposes to touch it".
  test('a held open bead is skipped whatever its labels, records and session', () => {
    assert.deepStrictEqual(
      violations((c) => c.issue.status === 'closed' || !(c.issue.labels ?? []).includes(LABEL_HOLD) || (c.proposal.mode === 'skip' && c.proposal.kind === 'none')),
      [],
    );
  });

  // The table's verifyOwed definition (reconcile.ts:210-229, "The fresh-handoff rule"), re-stated here as an independent oracle.
  test('verifyOwed is exactly: open, not held, a worktree, a verifiable dispatch label, and a fresh handoff or dispatch-verifying', () => {
    const oracle = (issue: Issue): boolean => {
      const labels = issue.labels ?? [];
      const meta = issue.metadata ?? {};
      const handoff = typeof meta.handoff_at === 'string' ? Date.parse(meta.handoff_at) : NaN;
      const verified = typeof meta.verify === 'string' ? Date.parse((JSON.parse(meta.verify) as { at: string }).at) : undefined;
      const fresh = !Number.isNaN(handoff) && (verified === undefined || handoff > verified);
      return issue.status !== 'closed' && !labels.includes(LABEL_HOLD) && meta.git_worktree_path !== undefined && labels.some(isDispatchLabel) && !labels.some((l) => NOT_VERIFIABLE.includes(l)) && (labels.includes(LABEL_VERIFYING) || fresh);
    };
    assert.deepStrictEqual(violations((c) => verifyOwed(c.issue) === oracle(c.issue)), []);
  });

  // The description's candidate "verify owed iff handed off with no verify result" holds in its two readable halves, asserted
  // here; as a bare iff it is too coarse against the table (bw-eptd.6): a handoff newer than an OLD verify result is owed too,
  // and dispatch-verifying is owed with no handoff at all. The table is the spec, so the refined rule above is what is pinned.
  test('a handoff with no verify record is owed in a verifiable state; no handoff and not verifying is never owed', () => {
    const verifiable = (c: Case): boolean =>
      c.issue.status !== 'closed' && !(c.issue.labels ?? []).includes(LABEL_HOLD) && c.issue.metadata?.git_worktree_path !== undefined && (c.issue.labels ?? []).some(isDispatchLabel) && !(c.issue.labels ?? []).some((l) => NOT_VERIFIABLE.includes(l));
    assert.deepStrictEqual(violations((c) => !(verifiable(c) && c.issue.metadata?.handoff_at !== undefined && c.issue.metadata?.verify === undefined) || verifyOwed(c.issue)), []);
    assert.deepStrictEqual(violations((c) => c.issue.metadata?.handoff_at !== undefined || (c.issue.labels ?? []).includes(LABEL_VERIFYING) === verifyOwed(c.issue) || !verifiable(c)), []);
  });

  // reconcile.ts:386-405, table R1: verify-handoff is only ever proposed for a bead owed a verify; applied (auto) only with no
  // verify in flight, and (unless Verifying) only after the grace counted from first sighting.
  test('verify-handoff is proposed only for a bead owed a verify, and applied only with no verify in flight and the grace served', () => {
    assert.deepStrictEqual(violations((c) => c.proposal.kind !== 'verify-handoff' || verifyOwed(c.issue)), []);
    assert.deepStrictEqual(
      violations(
        (c) =>
          !(c.proposal.kind === 'verify-handoff' && c.proposal.mode === 'auto') ||
          (!c.facts.verifyInFlight && ((c.issue.labels ?? []).includes(LABEL_VERIFYING) || (c.facts.notLiveSinceMs !== undefined && c.facts.now - c.facts.notLiveSinceMs >= c.facts.graceMs))),
      ),
      [],
    );
  });

  // Table R1b ("not live past the grace, not owed a verify") and reconcile.ts:431-445: "never applied alone", never for a live session.
  // This is the "never release a bead whose session is live" rule: the only proposal that gives a bead up as ended is this offer.
  test('a bead with a live session is never offered as ended without a handoff, and a bead owed a verify never is', () => {
    assert.deepStrictEqual(violations((c) => !(c.proposal.kind === 'verify-lost-session' && c.proposal.mode === 'offer') || (!c.facts.live && !verifyOwed(c.issue))), []);
    assert.deepStrictEqual(
      violations((c) => !(c.proposal.kind === 'verify-lost-session' && c.proposal.mode === 'offer') || (!c.facts.verifyInFlight && c.facts.notLiveSinceMs !== undefined && c.facts.now - c.facts.notLiveSinceMs >= c.facts.graceMs)),
      [],
    );
  });

  // Table R2: status open + a dispatcher-owned label is repaired to in_progress; only that, and only for those.
  test('status-matches-label fires only on an open bead carrying a dispatcher-owned label', () => {
    assert.deepStrictEqual(
      violations((c) => c.proposal.kind !== 'status-matches-label' || (c.issue.status === 'open' && (c.issue.labels ?? []).some((l) => isDispatchLabel(l) && l !== LABEL_CLEANUP_PENDING && l !== LABEL_PARKED))),
      [],
    );
  });

  // reconcile.ts:62-72: `relabel` is the write for an auto proposal; a skip or an offer changes nothing.
  test('only an auto proposal carries a relabel, and it adds a label it also removes nothing of', () => {
    assert.deepStrictEqual(violations((c) => c.proposal.relabel === undefined || (c.proposal.mode === 'auto' && !c.proposal.relabel.from.includes(c.proposal.relabel.to))), []);
  });

  // Table R7/R9/R10/R11: "once, since the label no longer matches". Apply the relabel and reconcile again: the same rule does not re-fire.
  test('a migration or relabel rule does not fire twice: after its write the same rule has nothing to do', () => {
    const relabelling = ['migrate-waiting', 'migrate-retrying', 'migrate-manual', 'verify-cannot-start', 'session-waiting', 'merge-fix-idle'];
    const again = all.flatMap((c) => {
      const r = c.proposal.relabel;
      if (!relabelling.includes(c.proposal.kind) || r === undefined) {
        return [];
      }
      const labels = [...(c.issue.labels ?? []).filter((l) => !r.from.includes(l)), r.to];
      const next = reconcileBead({ ...c.issue, status: 'in_progress', labels, metadata: { ...c.issue.metadata, ...(r.waitingReason ? { waiting_reason: r.waitingReason } : {}) } }, c.facts);
      return next.kind === c.proposal.kind ? [`${c.name}: ${c.proposal.kind} again`] : [];
    });
    assert.deepStrictEqual(again, []);
  });

  // reconcile.ts:575-598 (releaseHold, bw-eptd.5): a fresh handoff verifies; otherwise a live session is left running and
  // nothing else is done -- a held bead with a live session is never verified, restarted or released as ended.
  test('releaseHold verifies only for a handoff at or after hold_at, and leaves a live session running', () => {
    const bad: string[] = [];
    for (const handoffAt of [undefined, AT.old, AT.mid, AT.new, 'garbage']) {
      for (const live of [false, true]) {
        const r = releaseHold({ live, handoffAt, holdAt: AT.mid });
        const fresh = handoffAt === AT.mid || handoffAt === AT.new;
        const ok = fresh ? r.kind === 'verify' : r.kind === 'none' && (live ? r.reason.includes('live session') : !r.reason.includes('live'));
        if (!ok) {
          bad.push(`handoff ${handoffAt} live ${live} -> ${r.kind}: ${r.reason}`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  test('the whole enumeration runs in well under a second', () => {
    assert.ok(buildMs < 1000, `${Math.round(buildMs)} ms for ${all.length} cases`);
  });
});
