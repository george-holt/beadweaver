/**
 * Automatic revert (bw-zwmx.3): under `onPostMergeFailure: 'revert'` (the default), a red-main bead whose bisect
 * found a `culprit_bead` gets one revert bead -- branch `bead/<id>` from origin/main holding `git revert --no-edit
 * <culprit commit>`, a system-written handoff, and `dispatch-merging` -- so the merge queue takes it like any bead
 * and its normal gate decides whether it lands. There is no approval step. A revert that does not apply gets no
 * branch: the red-main bead goes to Needs you. Under `fixForward` no bead is created (`fixForwardRedMain`).
 * No `vscode` import: extension.ts wires the git adapter and the project setting.
 */

import { IssueBackend } from '../backend/types';
import {
  LABEL_MERGING,
  markWaiting,
  META_CULPRIT_BEAD,
  META_CULPRIT_COMMIT,
  META_FAILURE_REASON,
  META_HANDOFF_AT,
  META_REVERT_BEAD,
  META_REVERT_CONFLICT,
  META_REVERTS_COMMIT,
} from './conventions';
import { FixForwardBackend, fixForwardRedMain, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from './intervalChecks';

export type RevertResult = { ok: true } | { ok: false; reason: string };

export interface RevertGit {
  /** Whether reverting `sha` applies cleanly to a fresh origin/main; nothing is left behind either way. */
  check(sha: string): Promise<RevertResult>;
  /** Branch `branch` in a new worktree `dir`, from a fresh origin/main, holding `git revert --no-edit sha`. A revert that fails leaves neither. */
  createBranch(branch: string, dir: string, sha: string): Promise<{ ok: true; commit: string } | { ok: false; reason: string }>;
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
      description: `Reverts commit ${short(sha)}, landed by ${culpritId}, which turned "${title}" red on main. Made automatically by Beadweaver's onPostMergeFailure: revert; the merge queue's gate decides whether it lands.`,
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
    const range = `${red.metadata?.[META_RED_SINCE]}..${red.metadata?.[META_RED_COMMIT]}`;
    const finding = `Bisect of ${range} found commit ${sha}, landed by ${culpritId}, as the first commit where "${title}" fails.`;
    await backend.update(created.id, {
      metadata: {
        git_branch: branch,
        git_worktree_path: dir,
        outcome: 'done',
        summary: `Reverts ${short(sha)} (${culpritId}), which broke "${title}" on main.`,
        handoff: `Written by Beadweaver, not a session. ${finding} The revert is \`git revert --no-edit ${sha}\` on origin/main (${short(made.commit)}); the merge queue runs the usual gate on it before it lands.`,
        tests_touched: '[]',
        ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: `git revert --no-edit ${sha} applied cleanly to origin/main as ${made.commit}. ${finding}` }]),
        [META_HANDOFF_AT]: deps.now().toISOString(),
      },
      addLabels: [LABEL_MERGING],
    });
    await backend.addDependency(created.id, culpritId, 'related');
    await backend.addDependency(created.id, red.id, 'related');
    await backend.appendNotes(red.id, `Reverting ${short(sha)} (${culpritId}) through the merge queue as ${created.id} (onPostMergeFailure: revert).`);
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
