/**
 * Did a bead's recorded `dispatch_session` ever begin a conversation (bw-jrmm)? Claude Code writes
 * `<config dir>/projects/<encoded worktree>/<session>.jsonl` on the first turn; a session whose process ended before
 * that has no file, and `claude --resume <id>` on it only prints "No conversation found". This is the one check every
 * place that would resume a recorded session asks (Show Session in launcher.ts, the verify retry and the merge-fix
 * send in retry.ts) and the views use to offer Relaunch. Pure, with the existence test injected (the disk one is
 * `transcriptOnDisk`, sessionTranscriptOnDisk.ts): the webview bundle imports this through retry.ts, so no node imports here.
 */

/** Whether a transcript exists for `session` run in `worktree`; both already shape-checked by the caller. */
export type TranscriptCheck = (worktree: string, session: string) => boolean;

/** A claude session id is a UUID; it goes into a command line, so nothing else is accepted. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A dispatcher-launched bead (it has a sling record) whose recorded, well-formed `dispatch_session` has no transcript in
 * its recorded worktree. A manual `/bead` claim is left out: its session started in the main checkout, so its transcript
 * is not under the worktree and absence there says nothing (sessionActivity.ts).
 */
export function sessionNeverStarted(meta: Readonly<Record<string, unknown>> | undefined, check: TranscriptCheck): boolean {
  const session = String(meta?.dispatch_session ?? '').trim();
  const worktree = meta?.git_worktree_path;
  return meta?.dispatch_sling !== undefined && SESSION_ID.test(session) && typeof worktree === 'string' && worktree !== '' && !check(worktree, session);
}

/** The refusal text where a resume was asked for a session that has no transcript; names Relaunch, the one way out. */
export function neverStartedMessage(id: string): string {
  return `${id}'s recorded session never started (no transcript was written), so there is nothing to resume. Relaunch starts a fresh session in its worktree.`;
}
