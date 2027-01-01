/**
 * The data placement table (bw-turs, epic bw-kxaq; docs/design/data-placement.md): the home of every bead metadata
 * key and every event kind. It moves no data; it records where each one belongs, so a new key or kind cannot be
 * added without choosing a home (`src/test/suite/dispatch/dataPlacement.test.ts` fails on an unassigned one).
 *
 * Three homes, chosen by the data's shape:
 * - `bead`: current state and durable outcomes. Something another machine, the pack or a later session reads
 *   after the fact, written once per lifecycle transition (handoff, evidence, verify result, merged commit,
 *   branch, worktree, cost total).
 * - `journal`: what happened, and every measurement. A value nobody needs to read back from another machine, or
 *   one that is rewritten at every attempt. Kept on this machine (`<beads dir>/bw-events/`, bw-kszn).
 * - `coordination`: a machine-local lease, meaningful only to processes on this machine, so it needs no Dolt commit.
 */

export type DataHome = 'bead' | 'journal' | 'coordination';

export const DATA_HOMES: readonly DataHome[] = ['bead', 'journal', 'coordination'];

export interface Placement {
  home: DataHome;
  /** Why it lives there, in a clause; shown on the spec page. */
  why: string;
}

const bead = (why: string): Placement => ({ home: 'bead', why });
const journal = (why: string): Placement => ({ home: 'journal', why });
const coordination = (why: string): Placement => ({ home: 'coordination', why });

/** Every bead metadata key (the `META_*` constants, `HANDOFF_KEYS`, and the keys the kit hooks and the pack write). */
export const METADATA_PLACEMENT: Readonly<Record<string, Placement>> = {
  // Lifecycle state and ownership
  waiting_reason: bead('current state: why the bead waits on the user'),
  hold_at: bead('current state: when Hold was set'),
  dispatch_wait_reason: bead('current state: why a queued bead still waits'),
  dispatch_enqueue_set: bead('repair marker: the ids of one enqueue write'),
  dispatch_backend: bead('current state: which engine owns the bead'),
  dispatch_sling: bead('the sling record; the reconciler tells a never-started bead from a resumable one by it'),
  dispatch_session: bead('ownership: the session id resume needs'),
  session_boundary: bead('what bounded the session\'s writes; the guards and the decision page read it'),
  claude_session_id: bead('ownership: the claim hooks\' tag, the Agent badge'),
  dispatch_started_at: bead('the reconciler compares it with handoff_at'),
  dispatch_retry_count: bead('the retry budget is decided from it'),
  merge_fix_count: bead('the merge-fix budget is decided from it'),
  merge_fix_target: bead('the merge-fix budget is decided from it: the target tip the last fix was sent against'),
  merge_fix_total: bead('the merge-fix total cap is decided from it'),
  parked_on: bead('current state: the main sha the bead is parked against'),
  billing_mode: bead('a fact stamped at launch that the cost reading needs'),
  // Branch and worktree (the pack reads these)
  git_branch: bead('the pack and every view read it'),
  git_worktree_path: bead('the pack and every view read it'),
  git_repo_root: bead('the kit hooks find the repo by it'),
  git_workspaces: bead('the kit hooks resolve a multi-repo bead by it'),
  git_declared_repos: bead('the kit hooks resolve a multi-repo bead by it'),
  // Handoff (the pack reads these)
  outcome: bead('handoff: a durable outcome'),
  summary: bead('handoff: a durable outcome'),
  question: bead('handoff: legacy free-text ask'),
  decision: bead('handoff: the structured ask'),
  tests_touched: bead('handoff: a durable outcome'),
  handoff: bead('handoff: a durable outcome'),
  ac_evidence: bead('handoff: the evidence the user judges at Merge'),
  handoff_at: bead('handoff: freshness stamp the reconciler compares'),
  // Verify, review and approval
  verify: bead('the verify result; Merge and the gate read it'),
  validation_summary: bead('a durable outcome: the validation loop in one line (rounds, stop reason, what met the bar), written when the bead reaches Ready to merge so Merge reads it without the journal (bw-tfwx.15)'),
  failure_reason: bead('why a bead waits on a failure; Needs You shows it'),
  verify_override: bead('the user\'s override of failed checks'),
  review_approval: bead('the user\'s approval of [review] criteria; the merge gate refuses without it'),
  merge_unwatched: bead('the user\'s Merge anyway over recorded criteria not watched'),
  review_rejection: bead('the user\'s rejection, recorded before the session resumes'),
  review_done: bead('the after-merge outcome'),
  review_failed: bead('the after-merge outcome'),
  ai_review: bead('the AI review result'),
  gate_approval: bead('a durable approval'),
  gate_decision: bead('a durable decision'),
  gate_override: bead('a durable override'),
  verify_claim: coordination('a lease: only a second window on this machine reads it; held in <beads dir>/bw-coord/verify-<id>.json, never written to the bead (bw-akqa)'),
  // Landing
  merged_commit: bead('a durable outcome: "is merged" checks read it'),
  merged_unverified: bead('a durable outcome'),
  push_pending: bead('state: a land that has not reached origin'),
  pr_url: bead('a durable outcome of a Stealth land'),
  pr_branch: bead('a durable outcome of a Stealth land'),
  cleanup_terminal: bead('state: a cleanup no retry can fix'),
  // Red main and revert
  red_main_test: bead('state of a red-main bead'),
  red_main_commit: bead('state of a red-main bead'),
  red_main_since: bead('state of a red-main bead'),
  red_main_tier: bead('state of a red-main bead'),
  red_main_seen_at: bead('state of a red-main bead: when its failure was last seen (bw-ghwn)'),
  culprit_commit: bead('state of a red-main bead'),
  culprit_bead: bead('state of a red-main bead'),
  red_main_run: bead('state of a red-main bead: the run that filed it (bw-tbws)'),
  red_main_log: bead('state of a red-main bead: that run\'s log path (bw-tbws)'),
  culprit_runs: bead('state of a red-main bead: the bisect steps that decided its culprit (bw-tbws)'),
  culprit_logs: bead('state of a red-main bead: those steps\' log paths (bw-tbws)'),
  reverts_commit: bead('state of a revert bead'),
  revert_bead: bead('state of a red-main bead'),
  revert_conflict: bead('state of a red-main bead'),
  reverted_by: bead('stops a second revert pass'),
  revert_reason: bead('the user\'s reason, kept with the bead'),
  // Planning
  stack_rank: bead('current state: the bead\'s order'),
  rank_value: bead('the user\'s judgment'),
  rank_flywheel: bead('the user\'s judgment'),
  rank_size: bead('the user\'s judgment'),
  judged_at: bead('the user\'s judgment'),
  judged_children: bead('the user\'s judgment'),
  footprint: bead('planning input'),
  closeout_report: bead('a durable outcome: the path of the newest report'),
  cost_explanation: bead('a durable outcome'),
  // Cost and measurements
  dispatch_usage: bead('one JSON string: the cost total and the per-model breakdown are read together, so it stays whole on the bead (bw-puau)'),
  dispatch_plan_share: bead('one JSON string: a finished bead\'s share of the week and the 5-hour window, fixed at handoff so a later rate never rewrites it (bw-erbt)'),
  dispatch_exit_code: journal('what happened at one session end; rewritten at every end'),
  dispatch_session_log: journal('where one session end\'s output was saved; rewritten at every end'),
  first_commit_at: journal('a measurement taken once at merge'),
  branch_commit_count: journal('a measurement taken once at merge'),
  dx_rating: journal('a measurement: the user\'s rating of one merge'),
  dx_note: journal('a measurement: the user\'s note on one merge'),
  // Gas City bridge (the pack owns these)
  gas_city_bead: bead('the bridge\'s link to the city bead'),
  bw_origin: bead('the bridge\'s origin tag'),
  'gc.work_outcome': bead('the pack\'s outcome'),
  'gc.session_id': bead('the pack\'s session id'),
  'gc.claimed_at': bead('the pack\'s claim time'),
  'gc.routed_to': bead('the pack\'s routing'),
};

/**
 * Every event kind (`BeadEvent['kind']`, src/dispatch/events.ts). The routing is `isLocalEvent`
 * (src/backend/localEvents.ts); the test checks the two agree. `state` is split by its target: see `STATE_TO_BEAD`.
 */
export const EVENT_PLACEMENT: Readonly<Record<string, Placement>> = {
  verb: journal('a user verb, display and telemetry'),
  sling: journal('a launch, display and telemetry'),
  reconcile: journal('a repair, display and telemetry'),
  verify: bead('one verify attempt: a low-frequency outcome that should survive a lost disk'),
  state: journal('a state change; the terminal targets in STATE_TO_BEAD stay on the bead'),
  'dependency-repair': journal('a step, display and telemetry'),
  'conflict-resolved': bead('a low-frequency outcome (read only, never written)'),
  conflict: bead('a low-frequency outcome'),
  phase: journal('a self-reported phase, display only'),
  step: journal('an observed step, display only'),
  session: journal('a session lifecycle edge, display and telemetry'),
  'decision-pick': journal('a user interaction, telemetry'),
  'decision-detail': journal('a user interaction, telemetry'),
  'decision-discuss': journal('a user interaction, telemetry'),
  request: journal('what the user confirmed, read back at activation to restore a pending action; never a bead write (bw-gyke.5)'),
  result: journal('what came of a request: done, or failed with the reason; ends the pending action (bw-gyke.5)'),
  validation: journal('an agent\'s validation request and its result; the durable result is the validation-results store (bw-tfwx.3)'),
};

/** `state` events to these targets are durable outcomes another machine or a later session needs: they stay on the bead. */
export const STATE_TO_BEAD: readonly string[] = ['needs-merge', 'needs-input', 'failed', 'merged', 'parked'];
