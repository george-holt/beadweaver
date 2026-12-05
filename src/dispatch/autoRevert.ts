/**
 * Automatic revert (bw-zwmx.3): under `onPostMergeFailure: 'revert'` (the default), a red-main bead whose bisect
 * found a `culprit_bead` gets one revert bead -- branch `bead/<id>` from origin/main holding `git revert --no-edit
 * <culprit commit>`, a system-written handoff, and `dispatch-merging` -- so the merge queue takes it like any bead
 * and its normal gate decides whether it lands. There is no approval step. A revert that does not apply gets no
 * branch: the red-main bead goes to Needs you. Under `fixForward` no bead is created (`fixForwardRedMain`).
 * No `vscode` import: extension.ts wires the git adapter and the project setting.
 */

import { Issue, IssueBackend } from '../backend/types';
import {
  isDispatchLabel,
  LABEL_MERGING,
  META_CULPRIT_BEAD,
  META_CULPRIT_COMMIT,
  META_FAILURE_REASON,
  META_HANDOFF_AT,
  META_MERGED_COMMIT,
  META_REVERT_BEAD,
  META_REVERT_CONFLICT,
  META_REVERT_REASON,
  META_REVERTS_COMMIT,
  META_REVIEW_REJECTION,
  META_VERIFY,
} from './conventions';
import { dropDispatchLabels, markWaiting, transitionChanges } from './lifecycle';
import { FixForwardBackend, fixForwardRedMain, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from './intervalChecks';

export type RevertResult = { ok: true } | { ok: false; reason: string };

export interface RevertGit {
  /** Whether reverting `sha` applies cleanly to a fresh origin/main; nothing is left behind either way. */
  check(sha: string): Promise<RevertResult>;
  /** Branch `branch` in a new worktree `dir`, from a fresh origin/main, holding `git revert --no-edit sha`. A revert that fails leaves neither. */
  createBranch(branch: string, dir: string, sha: string): Promise<{ ok: true; commit: string } | { ok: false; reason: string }>;
  /**
   * The tests `sha` added (bw-ksjc): the path of each test file it created and the name of each test it added to a file that
   * already existed. Reverting `sha` removes exactly these, so they become the revert's `tests_touched`.
   */
  addedTests?(sha: string): Promise<string[]>;
}

/** The revert's `tests_touched` (bw-ksjc): each test the reverted commit added, so test-integrity finds every removal explained. */
async function revertTestsTouched(git: RevertGit, sha: string, revertId: string, culpritId: string): Promise<string> {
  const tests = (await git.addedTests?.(sha)) ?? [];
  return JSON.stringify(tests.map((test) => ({ test, reason: `reverted with ${culpritId}: the revert ${revertId} removes what ${culpritId} added` })));
}

export type AutoRevertBackend = Pick<IssueBackend, 'list' | 'create' | 'update' | 'close' | 'addDependency' | 'appendNotes' | 'setMetadata' | 'unsetMetadata' | 'relabel'>;

export interface AutoRevertDeps {
  backend: AutoRevertBackend;
  git: RevertGit;
  /** Where the revert bead's worktree goes (the bead worktree convention, `<repo>/.beads/worktrees/<id>`). */
  worktreeDir(id: string): string;
  now(): Date;
}

/** The reason the red-main bead waits, shown in Needs you. */
export const REVERT_CONFLICT_REASON = 'revert does not apply cleanly';

const short = (sha: string): string => sha.slice(0, 10);

/**
 * For each open red-main bead of `titles` with a `culprit_bead` and `culprit_commit`, once: one revert bead, related
 * to the culprit and to the red-main bead, labelled `dispatch-merging` only after its branch, worktree and handoff
 * are stamped (so the queue never sees the label without them). The red-main bead records `revert_bead` (or
 * `revert_conflict`), which is what makes a second call do nothing.
 */
export async function revertCulprits(deps: AutoRevertDeps, titles: readonly string[]): Promise<void> {
  const { backend, git } = deps;
  const all = await backend.list();
  const open = all.filter((i) => i.status !== 'closed');
  for (const title of titles) {
    const red = open.find((i) => i.metadata?.[META_RED_TEST] === title);
    const culpritId = red?.metadata?.[META_CULPRIT_BEAD];
    const sha = red?.metadata?.[META_CULPRIT_COMMIT];
    if (!red || typeof culpritId !== 'string' || culpritId === '' || typeof sha !== 'string' || sha === '') {
      continue;
    }
    if (red.metadata?.[META_REVERT_BEAD] || red.metadata?.[META_REVERT_CONFLICT]) {
      continue;
    }
    // One revert bead per culprit commit, even when several red-main beads share it (one bisect, several titles).
    const existing = open.find((i) => i.metadata?.[META_REVERTS_COMMIT] === sha);
    if (existing) {
      await backend.setMetadata(red.id, META_REVERT_BEAD, existing.id);
      continue;
    }
    const checked = await git.check(sha);
    if (!checked.ok) {
      await needsYou(backend, red.id, checked.reason);
      continue;
    }
    const culprit = all.find((i) => i.id === culpritId);
    const created = await backend.create({
      title: `Revert ${culprit?.title ?? culpritId} (${culpritId})`.slice(0, 200),
      issueType: 'task',
      priority: 1,
      description: `Reverts commit ${short(sha)}, landed by ${culpritId}, which turned "${title}" red on main. Made automatically by Beadweaver's onPostMergeFailure: revert; the merge queue's merge checks decide whether it lands.`,
      acceptanceCriteria: `The change ${short(sha)} made is reverted on main, and nothing else.`,
    });
    // Stamped before the label: the merge queue reads the branch, worktree and handoff the moment it sees dispatch-merging.
    await backend.setMetadata(created.id, META_REVERTS_COMMIT, sha);
    await backend.setMetadata(red.id, META_REVERT_BEAD, created.id);
    const branch = `bead/${created.id}`;
    const dir = deps.worktreeDir(created.id);
    const made = await git.createBranch(branch, dir, sha);
    if (!made.ok) {
      await backend.close(created.id, `no revert branch: ${made.reason}`);
      await backend.unsetMetadata(red.id, META_REVERT_BEAD);
      await needsYou(backend, red.id, made.reason);
      continue;
    }
    const testsTouched = await revertTestsTouched(git, sha, created.id, culpritId);
    const range = `${red.metadata?.[META_RED_SINCE]}..${red.metadata?.[META_RED_COMMIT]}`;
    const finding = `Bisect of ${range} found commit ${sha}, landed by ${culpritId}, as the first commit where "${title}" fails.`;
    await backend.update(
      created.id,
      transitionChanges({
        from: null,
        to: LABEL_MERGING,
        metadata: {
          git_branch: branch,
          git_worktree_path: dir,
          outcome: 'done',
          summary: `Reverts ${short(sha)} (${culpritId}), which broke "${title}" on main.`,
          handoff: `Written by Beadweaver, not a session. ${finding} The revert is \`git revert --no-edit ${sha}\` on origin/main (${short(made.commit)}); the merge queue runs the usual merge checks on it before it lands.`,
          tests_touched: testsTouched,
          ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: `git revert --no-edit ${sha} applied cleanly to origin/main as ${made.commit}. ${finding}` }]),
          [META_HANDOFF_AT]: deps.now().toISOString(),
        },
      }),
    );
    await backend.addDependency(created.id, culpritId, 'related');
    await backend.addDependency(created.id, red.id, 'related');
    await backend.appendNotes(red.id, `Reverting ${short(sha)} (${culpritId}) through the merge queue as ${created.id} (onPostMergeFailure: revert).`);
  }
}

// --- Revert… (bw-jktu): a human reverts a merged bead --------------------------------------------------------------

/** Whether the Revert… verb is offered: a closed bead the merge queue merged (`merged_commit`). */
export function canRevert(issue: Pick<Issue, 'status' | 'metadata'>): boolean {
  const sha = issue.metadata?.[META_MERGED_COMMIT];
  return issue.status === 'closed' && typeof sha === 'string' && sha !== '';
}

/** The Revert… prompt's starting text: the reason of the bead's last `review_rejection`, else empty. */
export function revertReasonPrefill(issue: Pick<Issue, 'metadata'>): string {
  try {
    const parsed = JSON.parse(String(issue.metadata?.[META_REVIEW_REJECTION] ?? '')) as { reason?: unknown };
    return typeof parsed.reason === 'string' ? parsed.reason : '';
  } catch {
    return '';
  }
}

export type HumanRevertResult = { ok: true; revertId: string } | { ok: false; reason: 'not-merged' | 'reason-required' | 'conflict' | 'branch-failed'; message: string };

export type HumanRevertBackend = AutoRevertBackend & Pick<IssueBackend, 'show' | 'reopen' | 'removeLabel'>;

/**
 * Revert… on a merged bead (bw-jktu), with the human's `reason`: one revert bead made the way `revertCulprits` makes
 * one (branch from origin/main holding `git revert --no-edit <merged_commit>`, a system-written handoff, then
 * `dispatch-merging`), and the original reopened, blocked on it, carrying the reason, with no `dispatch-*` label so it
 * is not dispatched before the revert lands. When the revert merges, the reconciler writes `reverted_by`
 * (`humanRevertReturns`). A revert that does not apply creates no bead and no branch, and nothing on the original
 * changes. A second call finds the revert bead (`reverts_commit`) and only finishes the original's side, so a call that
 * failed halfway is simply made again.
 */
export async function revertMergedBead(deps: AutoRevertDeps & { backend: HumanRevertBackend }, id: string, reason: string): Promise<HumanRevertResult> {
  const { backend, git } = deps;
  const why = reason.trim();
  if (why === '') {
    return { ok: false, reason: 'reason-required', message: 'Revert needs a reason' };
  }
  const original = await backend.show(id);
  // Already reverting (a second call, or one that failed halfway): finish the original's side, make nothing new.
  const pendingRevert = String(original.metadata?.[META_REVERT_BEAD] ?? '');
  if (pendingRevert !== '' && original.metadata?.[META_REVERT_REASON] !== undefined && (await backend.list()).some((i) => i.id === pendingRevert && i.status !== 'closed')) {
    await returnToAgent(backend, original, pendingRevert, original.metadata[META_REVERT_REASON] as string);
    return { ok: true, revertId: pendingRevert };
  }
  if (!canRevert(original)) {
    return { ok: false, reason: 'not-merged', message: `${id} is not a merged bead (closed, with a merged_commit), so there is nothing to revert` };
  }
  const sha = String(original.metadata?.[META_MERGED_COMMIT]);
  const existing = (await backend.list()).find((i) => i.metadata?.[META_REVERTS_COMMIT] === sha && i.status !== 'closed');
  if (existing) {
    await returnToAgent(backend, original, existing.id, why);
    return { ok: true, revertId: existing.id };
  }
  const checked = await git.check(sha);
  if (!checked.ok) {
    return { ok: false, reason: 'conflict', message: `${REVERT_CONFLICT_REASON}: ${checked.reason}` };
  }
  const created = await backend.create({
    title: `Revert ${original.title} (${id})`.slice(0, 200),
    issueType: 'task',
    priority: 1,
    description: `Reverts commit ${short(sha)}, landed by ${id}. Reverted by the user: ${why}`,
    acceptanceCriteria: `The change ${short(sha)} made is reverted on main, and nothing else.`,
  });
  await backend.setMetadata(created.id, META_REVERTS_COMMIT, sha);
  const branch = `bead/${created.id}`;
  const dir = deps.worktreeDir(created.id);
  const made = await git.createBranch(branch, dir, sha);
  if (!made.ok) {
    await backend.close(created.id, `no revert branch: ${made.reason}`);
    return { ok: false, reason: 'branch-failed', message: `${REVERT_CONFLICT_REASON}: ${made.reason}` };
  }
  const finding = `The user reverted ${id}'s merge ${sha}: ${why}`;
  await backend.update(
    created.id,
    transitionChanges({
      from: null,
      to: LABEL_MERGING,
      metadata: {
        git_branch: branch,
        git_worktree_path: dir,
        outcome: 'done',
        summary: `Reverts ${short(sha)} (${id}) at the user's request.`,
        handoff: `Written by Beadweaver, not a session. ${finding} The revert is \`git revert --no-edit ${sha}\` on origin/main (${short(made.commit)}); the merge queue runs the usual merge checks on it before it lands.`,
        tests_touched: await revertTestsTouched(git, sha, created.id, id),
        ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: `git revert --no-edit ${sha} applied cleanly to origin/main as ${made.commit}. ${finding}` }]),
        [META_HANDOFF_AT]: deps.now().toISOString(),
      },
    }),
  );
  await backend.addDependency(created.id, id, 'related');
  await returnToAgent(backend, original, created.id, why);
  return { ok: true, revertId: created.id };
}

/** The original's side of Revert…, each step idempotent: blocked on the revert, the reason, no record of the undone merge, then reopened. */
async function returnToAgent(backend: HumanRevertBackend, original: Issue, revertId: string, why: string): Promise<void> {
  const id = original.id;
  if (!original.dependencies.some((d) => d.dependsOnId === revertId)) {
    await backend.addDependency(id, revertId, 'blocks');
  }
  await backend.setMetadata(id, META_REVERT_BEAD, revertId);
  await backend.setMetadata(id, META_REVERT_REASON, why);
  await backend.setMetadata(id, META_FAILURE_REASON, `Reverted by the user: ${why}`);
  if (original.status === 'closed') {
    await backend.appendNotes(id, `Reverted by the user (${revertId}): ${why}`);
    await dropDispatchLabels(backend, id, original.labels ?? []);
    for (const key of [META_MERGED_COMMIT, META_HANDOFF_AT, META_VERIFY]) {
      if (original.metadata?.[key] !== undefined) {
        await backend.unsetMetadata(id, key);
      }
    }
    await backend.reopen(id);
  }
}

async function needsYou(backend: AutoRevertBackend, redId: string, reason: string): Promise<void> {
  const why = `${REVERT_CONFLICT_REASON}: ${reason}`;
  await backend.setMetadata(redId, META_REVERT_CONFLICT, why);
  await backend.setMetadata(redId, META_FAILURE_REASON, why);
  await markWaiting(backend, redId, 'conflict', []);
}

/** What a red post-merge gate does next, per the project's `onPostMergeFailure`. */
export async function respondToRedMain(mode: 'revert' | 'fixForward', deps: AutoRevertDeps & { backend: AutoRevertBackend & FixForwardBackend }, titles: readonly string[]): Promise<void> {
  if (mode === 'fixForward') {
    await fixForwardRedMain(deps.backend, titles);
  } else {
    await revertCulprits(deps, titles);
  }
}
