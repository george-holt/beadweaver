/**
 * What failed and why, for a validation request (bw-tfwx.7, docs/design/validation-loop.md "Failure causes"). One cause can
 * fail forty tests, so failing tests are grouped by their first error and reported as one cause with a count. A test known to
 * both pass and fail on the same code is flaky: it is rerun once before it is reported. An agent that asks again after a
 * failure states the cause in one sentence with a category. Pure: no `vscode`, no process, no file.
 */

import type { ValidationResult } from './validationResults';

/** A failing test and the first error its log shows (absent when the log shows none). */
export interface FailureDetail {
  name: string;
  error?: string;
}

/** Failing tests that share one first error. */
export interface FailureCause {
  /** The error with paths, hashes and numbers masked, so the same error from different tests is one cause. */
  signature: string;
  /** The first error as the first test showed it. */
  error: string;
  count: number;
  tests: string[];
}

/** The error with what differs between tests of one cause (paths, hashes, numbers) masked. */
export function causeSignature(error: string): string {
  return error
    .toLowerCase()
    .replace(/[a-z]:[\\/][^\s'")]+|(?:\/[\w.@~+-]+){2,}/g, '<path>')
    .replace(/\b[0-9a-f]{7,40}\b/g, '<hex>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Failing tests grouped by their first error, largest group first. A test whose log shows no error is in no group. */
export function groupByCause(failures: readonly FailureDetail[]): FailureCause[] {
  const groups = new Map<string, FailureCause>();
  for (const f of failures) {
    if (!f.error) {
      continue;
    }
    const signature = causeSignature(f.error);
    const group = groups.get(signature);
    if (group) {
      if (!group.tests.includes(f.name)) {
        group.tests.push(f.name);
        group.count += 1;
      }
    } else {
      groups.set(signature, { signature, error: f.error, count: 1, tests: [f.name] });
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** The lines of a report's `failure causes:` block; none when no failing test showed an error. */
export function formatCauses(causes: readonly FailureCause[]): string[] {
  if (causes.length === 0) {
    return [];
  }
  const lines = ['failure causes:'];
  for (const c of causes) {
    lines.push(`  - ${c.count} ${c.count === 1 ? 'test' : 'tests'}: ${c.error.length > 200 ? `${c.error.slice(0, 199)}…` : c.error}`);
    lines.push(`      first: ${c.tests[0]}`);
  }
  return lines;
}

const NAME_LINE = [/^\s*\d+\) (.+?):?\s*$/, /^\s*not ok \d+ - (.+?)\s*$/, /^\s*✖ (.+?)(?: \(\d+(?:\.\d+)?ms\))?\s*$/];
const ERROR_LINE = /\b\w*Error\b|^\s*error\b|\bERR_[A-Z_]+\b/i;
/** How many lines after a test's name are searched for its error. */
const ERROR_WINDOW = 12;

/** One log line without GitHub's job, step and timestamp prefix. */
export function cleanLogLine(raw: string): string {
  return raw.replace(/^.*?\t.*?\t\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '');
}

/**
 * The failing tests a log shows (mocha's numbered failures, node:test's `not ok` and `✖` lines), each with the first
 * error-looking line after its name and before the next test's. A name shown twice is one test, with the first error found.
 */
export function failureDetailsFromLog(text: string): FailureDetail[] {
  const lines = text.split(/\r?\n/).map(cleanLogLine);
  const nameAt = lines.map((line) => NAME_LINE.map((re) => re.exec(line)).find((m) => m)?.[1]);
  const out: FailureDetail[] = [];
  nameAt.forEach((name, i) => {
    if (!name) {
      return;
    }
    let error: string | undefined;
    for (let j = i + 1; j < lines.length && j <= i + ERROR_WINDOW && !nameAt[j]; j++) {
      if (ERROR_LINE.test(lines[j]) && !/^\s*at /.test(lines[j])) {
        error = lines[j].trim();
        break;
      }
    }
    const seen = out.find((d) => d.name === name);
    if (!seen) {
      out.push({ name, ...(error ? { error } : {}) });
    } else if (!seen.error && error) {
      seen.error = error;
    }
  });
  return out;
}

/** The names of the failing tests a log shows. */
export const failingTestNames = (text: string): string[] => failureDetailsFromLog(text).map((d) => d.name);

/** The tests of `failing` that earlier results show both passing and failing on the same tree: known flaky. */
export function knownFlaky(history: readonly ValidationResult[], validation: string, failing: readonly string[]): string[] {
  const byTree = new Map<string, ValidationResult[]>();
  for (const r of history) {
    if (r.validation === validation && (r.state === 'passed' || r.state === 'failed')) {
      byTree.set(r.tree, [...(byTree.get(r.tree) ?? []), r]);
    }
  }
  const failed = (r: ValidationResult): Set<string> => new Set([...(r.failingTests ?? []), ...(r.inheritedFailures ?? [])]);
  const flaky = new Set<string>();
  for (const results of byTree.values()) {
    const sets = results.map(failed);
    for (const t of failing) {
      if (sets.some((s) => s.has(t)) && sets.some((s) => !s.has(t))) {
        flaky.add(t);
      }
    }
  }
  return failing.filter((t) => flaky.has(t));
}

/** What a failure is put down to. `flaky` is for a test that passes on a rerun; Beadweaver records it itself. */
export const FAILURE_CATEGORIES = ['code', 'test', 'environment', 'config', 'flaky', 'other'] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export const CAUSE_MAX_LENGTH = 300;

export type CauseCheck = { ok: true; cause: string; category: FailureCategory } | { ok: false; why: string };

/** An agent asking again after a failure must say what the cause was: one sentence and a category. */
export function checkCause(cause: string | undefined, category: string | undefined): CauseCheck {
  const sentence = (cause ?? '').trim();
  const words = `--cause "<one sentence: what broke and why>" --category <${FAILURE_CATEGORIES.join('|')}>`;
  if (sentence === '' || !category) {
    return { ok: false, why: `the last result was a failure, so say what the cause was before asking again: add ${words}` };
  }
  if (!(FAILURE_CATEGORIES as readonly string[]).includes(category)) {
    return { ok: false, why: `${category} is not a category: use one of ${FAILURE_CATEGORIES.join(', ')}` };
  }
  if (/[\r\n]/.test(sentence) || sentence.length > CAUSE_MAX_LENGTH || /[.!?]\s+\S/.test(sentence)) {
    return { ok: false, why: `--cause is one sentence of at most ${CAUSE_MAX_LENGTH} characters, on one line` };
  }
  return { ok: true, cause: sentence, category: category as FailureCategory };
}
