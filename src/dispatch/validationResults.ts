/**
 * Validation results (bw-tfwx.2, docs/design/checks.md "Validation results"): what a validation said about one exact tree of
 * files, kept so the same code is not validated twice. A result is one file under
 * `<git-common-dir>/beadweaver/validation-results/`, found by the validation's name and the git tree it ran on; a result
 * counts only for that exact tree. A GitHub CI result counts on the bead's own tip (its `commit`), whose tree is the
 * bead branch's own, not the branch merged with the target. A cancelled or stopped run is kept for the record and never
 * answers a lookup. No `vscode` import: the caller passes the tree id in.
 */

import * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { FailureCause } from './failureCauses';

/** `passed` and `failed` are conclusions; `cancelled` and `stopped` ended before one and are never a pass. */
export type ValidationState = 'passed' | 'failed' | 'cancelled' | 'stopped';

export interface ValidationResult {
  /** The validation's name, as the project's validations table gives it. */
  validation: string;
  /** The git tree id of the files it ran on (`git rev-parse <commit>^{tree}`). */
  tree: string;
  /** Who asked: `agent`, `user`, `queue`, `verify`... */
  requestedBy: string;
  state: ValidationState;
  recordedAt: string;
  /** The commit it ran on, when known: a GitHub CI result is for the bead's own tip. */
  commit?: string;
  /** Where it ran: `local` or `github-ci`. */
  where?: string;
  beads: string[];
  /** The run record (`runRecord.ts`) this result came from. */
  runId?: string;
  /** Why it was cancelled, on a `cancelled` or `stopped` result. */
  cancelReason?: string;
  /** The tests that failed, and the full log: what a later request that reuses this result shows (bw-tfwx.3). */
  failingTests?: string[];
  /** Failing tests already red on the target when this ran, so not the bead's (bw-tfwx.6). */
  inheritedFailures?: string[];
  /** Tests that failed and then passed on Beadweaver's one rerun: flaky, and not counted against the bead (bw-tfwx.7). */
  flaky?: string[];
  /** The failing tests grouped by their first error (bw-tfwx.7). */
  causes?: FailureCause[];
  logPath?: string;
}

export interface ValidationResultInput {
  validation: string;
  tree: string;
  requestedBy: string;
  state: ValidationState;
  commit?: string;
  where?: string;
  beads?: readonly string[];
  runId?: string;
  cancelReason?: string;
  failingTests?: readonly string[];
  inheritedFailures?: readonly string[];
  flaky?: readonly string[];
  causes?: readonly FailureCause[];
  logPath?: string;
  now?: Date;
}

export const KEEP_VALIDATION_RESULT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

function fileName(validation: string, tree: string, at: Date): string {
  const safe = validation.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'validation';
  const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${safe}-${tree}-${stamp}-${Math.random().toString(36).slice(2, 6)}.json`;
}

/**
 * Keeps one result. A `passed` result that carries a cancel reason is not a pass: it is kept as `cancelled`.
 * Throws when the store cannot be written; the caller decides whether that matters (a result is a convenience).
 */
export async function recordValidationResult(dir: string, input: ValidationResultInput): Promise<ValidationResult> {
  const at = input.now ?? new Date();
  const state: ValidationState = input.state === 'passed' && input.cancelReason ? 'cancelled' : input.state;
  const result: ValidationResult = {
    validation: input.validation,
    tree: input.tree,
    requestedBy: input.requestedBy,
    state,
    recordedAt: at.toISOString(),
    ...(input.commit ? { commit: input.commit } : {}),
    ...(input.where ? { where: input.where } : {}),
    beads: [...(input.beads ?? [])],
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.cancelReason ? { cancelReason: input.cancelReason } : {}),
    ...(input.failingTests && input.failingTests.length > 0 ? { failingTests: [...input.failingTests] } : {}),
    ...(input.inheritedFailures && input.inheritedFailures.length > 0 ? { inheritedFailures: [...input.inheritedFailures] } : {}),
    ...(input.flaky && input.flaky.length > 0 ? { flaky: [...input.flaky] } : {}),
    ...(input.causes && input.causes.length > 0 ? { causes: input.causes.map((c) => ({ ...c, tests: [...c.tests] })) } : {}),
    ...(input.logPath ? { logPath: input.logPath } : {}),
  };
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, fileName(input.validation, input.tree, at)), JSON.stringify(result, null, 2));
  return result;
}

async function readAll(dir: string): Promise<Array<{ file: string; result: ValidationResult }>> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: Array<{ file: string; result: ValidationResult }> = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      const result = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as ValidationResult;
      if (typeof result.validation === 'string' && typeof result.tree === 'string' && typeof result.recordedAt === 'string') {
        out.push({ file: path.join(dir, name), result });
      }
    } catch {
      // a half-written or foreign file is not a result
    }
  }
  return out;
}

/** Every kept result, oldest first. */
export async function listValidationResults(dir: string): Promise<ValidationResult[]> {
  return (await readAll(dir)).map((e) => e.result).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

/**
 * The newest conclusive (`passed` or `failed`) result of `validation` on exactly `tree`, or undefined: another tree, a
 * validation never run, and a run that was cancelled or stopped all return nothing, so none can be read as a pass.
 */
export async function lookupValidationResult(dir: string, validation: string, tree: string): Promise<ValidationResult | undefined> {
  const hits = (await listValidationResults(dir)).filter(
    (r) => r.validation === validation && r.tree === tree && (r.state === 'passed' || r.state === 'failed'),
  );
  return hits[hits.length - 1];
}

export interface PruneValidationOptions {
  now?: number;
  keepDays?: number;
  /** Ids of the open beads: the newest result naming each is kept however old. */
  openBeads?: ReadonlySet<string>;
}

/** Removes results older than 30 days, except the newest for each open bead. Returns the files removed. */
export async function pruneValidationResults(dir: string, options: PruneValidationOptions = {}): Promise<string[]> {
  const now = options.now ?? Date.now();
  const maxAge = (options.keepDays ?? KEEP_VALIDATION_RESULT_DAYS) * DAY_MS;
  const entries = (await readAll(dir)).sort((a, b) => a.result.recordedAt.localeCompare(b.result.recordedAt));
  const keep = new Set<string>();
  for (const bead of options.openBeads ?? []) {
    const newest = [...entries].reverse().find((e) => e.result.beads.includes(bead));
    if (newest) {
      keep.add(newest.file);
    }
  }
  const removed: string[] = [];
  for (const e of entries) {
    if (now - Date.parse(e.result.recordedAt) > maxAge && !keep.has(e.file)) {
      fsSync.rmSync(e.file, { force: true });
      removed.push(e.file);
    }
  }
  return removed;
}
