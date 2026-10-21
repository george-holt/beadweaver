/**
 * The merge queue's rebase conflict-resolution session (bw-hvjk, AC3): built as a plain `MergeQueueDeps.resolveConflict`
 * so `mergeQueue.ts` stays free of how a session is actually launched. The real implementation here spawns one
 * headless `claude -p` process, scoped to the conflicting files by its own narrower permission set
 * (`conflictResolutionPermissionFlags`, permissions.ts) and prompt, and waits for it to exit; the queue decides
 * whether it worked by re-checking `git.rebaseInProgress` afterward, not this call's return.
 */

import { promises as fs } from 'fs';
import * as path from 'path';
import { DEFAULT_CONFLICT_RESOLUTION_EFFORT, DEFAULT_CONFLICT_RESOLUTION_MODEL } from './preferences';
import { conflictResolutionPermissionFlags } from './permissions';
import { inert } from './retry';
import { runCommand, verifyLogDir } from './verifyWorkspace';

const DEFAULT_RESOLUTION_TIMEOUT_MS = 10 * 60 * 1000;

const SAFE_TOKEN = /^[A-Za-z0-9._-]+$/;

/** A setting value safe to interpolate unquoted on a command line; the configured default otherwise. */
function safeToken(value: string, fallback: string): string {
  return SAFE_TOKEN.test(value) ? value : fallback;
}

/** What the conflict-resolution session needs of the bead it is resolving a conflict for. */
export interface ConflictBead {
  id: string;
  title: string;
  description?: string;
}

/**
 * The prompt for the resolution session (bw-hvjk, AC3): the bead's own intent (its description and the handoff
 * summary of the session that built it) plus which files conflict; it is left to investigate main's own side
 * itself (`git log`/`git diff`/`git show`, already in its allowed tools) rather than have that pre-computed here.
 */
export function conflictResolutionPrompt(bead: ConflictBead, handoffSummary: string, conflicts: readonly string[]): string {
  const description = (bead.description ?? '').trim();
  const summary = handoffSummary.trim();
  return [
    `A rebase of ${bead.id}'s branch onto main is paused in this worktree (the merge queue started it) with conflicts in: ${conflicts.join(', ')}.`,
    `What ${bead.id} ("${bead.title}") was for: ${description === '' ? '(no description)' : description}`,
    `What the session that built it reported: ${summary === '' ? '(no summary)' : summary}`,
    "Investigate what main changed in those files since this branch diverged (git log, git diff, git show) and what the branch itself intended, then resolve each conflict preserving both sides' intent.",
    'When every conflicting file in the current step is resolved: git add them and run git rebase --continue (it may stop again on a later commit of this branch; repeat until it finishes).',
    // bw-jbnb.5: the session prefixed it with GIT_EDITOR=true, which its exact allow rule then refused.
    'Run git rebase --continue exactly as written, as its own command: GIT_EDITOR is already set, so it will not open an editor, and only that exact command is permitted (no environment-variable prefix, no extra flags).',
    'Never git push, git merge or bd close. If you cannot resolve a conflict, stop and leave the rebase exactly as it is -- do not run git rebase --abort yourself.',
  ].join('\n\n');
}

export interface ConflictResolutionDeps {
  /** `beadweaver.lite.conflictResolutionModel`, already read. */
  model: string;
  /** `beadweaver.lite.conflictResolutionEffort`, already read. */
  effort: string;
  timeoutMs?: number;
  /** Runs the command in `cwd` and waits for it to exit; default `runCommand` (verifyWorkspace.ts), which spawns a real process. Injectable for tests. */
  run?(command: string, cwd: string, timeoutMs: number): Promise<{ exitCode: number; output: string }>;
  /** Where the session's log goes (bw-jbnb.5); default `verifyLogDir` (verifyWorkspace.ts), the bead's own verify-log dir. Injectable for tests. */
  logDir?(worktree: string, id: string): Promise<string>;
}

/** What the resolution session did, for the queue's failure reason (bw-jbnb.5): its exit code (-1 when it never ran), the tail of its output, and its full log when one could be written. */
export interface ResolutionReport {
  exitCode: number;
  outputTail: string;
  logPath?: string;
}

/**
 * `MergeQueueDeps.resolveConflict`'s real implementation (bw-hvjk, AC3): launches the session in `worktree` and
 * waits for it to exit. Never throws -- a failure to even start the process is no different, to the queue, from
 * a session that ran and gave up: either way `git.rebaseInProgress` is still true afterward and the bead goes
 * Stuck naming the conflicting files. The returned report (bw-jbnb.5) is what the queue's failure reason says
 * about why: the exit code (-1 when the run itself rejected), the output's tail and the full log's path.
 */
export async function resolveConflictWithAgent(bead: ConflictBead & { handoffSummary?: string }, conflicts: readonly string[], worktree: string, deps: ConflictResolutionDeps): Promise<ResolutionReport> {
  const run = deps.run ?? runCommand;
  const prompt = conflictResolutionPrompt(bead, bead.handoffSummary ?? '', conflicts);
  const model = safeToken(deps.model, DEFAULT_CONFLICT_RESOLUTION_MODEL);
  const effort = safeToken(deps.effort, DEFAULT_CONFLICT_RESOLUTION_EFFORT);
  const command = `claude -p ${conflictResolutionPermissionFlags()} --model ${model} --effort ${effort} "${inert(prompt)}"`;
  const started = Date.now();
  let result: { exitCode: number; output: string };
  try {
    result = await run(command, worktree, deps.timeoutMs ?? DEFAULT_RESOLUTION_TIMEOUT_MS);
  } catch (e) {
    // Best effort: the queue's own re-check of git state (not this call) decides success; this only says why.
    result = { exitCode: -1, output: e instanceof Error ? e.message : String(e) };
  }
  const logPath = await writeResolutionLog(bead.id, worktree, command, result, Date.now() - started, deps.logDir ?? verifyLogDir);
  return { exitCode: result.exitCode, outputTail: tail(result.output), ...(logPath === undefined ? {} : { logPath }) };
}

const TAIL_CHARS = 600;

/** The last `TAIL_CHARS` of `output`, whitespace collapsed: the session's closing words, which say why it stopped. */
function tail(output: string): string {
  const flat = output.replace(/\s+/g, ' ').trim();
  return flat.length <= TAIL_CHARS ? flat : `...${flat.slice(-TAIL_CHARS)}`;
}

/**
 * The session's full output and exit code, in the bead's verify-log dir beside its verify runs (bw-jbnb.5), in the
 * same `$ command / output / [exit N, T ms]` shape; undefined when it could not be written. Never throws.
 */
async function writeResolutionLog(
  id: string,
  worktree: string,
  command: string,
  result: { exitCode: number; output: string },
  durationMs: number,
  logDir: (worktree: string, id: string) => Promise<string>,
): Promise<string | undefined> {
  try {
    const dir = await logDir(worktree, id);
    await fs.mkdir(dir, { recursive: true });
    const file = `${dir.split(path.sep).join('/')}/${new Date().toISOString().replace(/[:.]/g, '-')}-resolve-conflict.log`;
    await fs.writeFile(file, `$ ${command}\n${result.output}\n[exit ${result.exitCode}, ${durationMs} ms]\n`);
    return file;
  } catch {
    return undefined;
  }
}
