/**
 * The failed tests under a step (bw-nabw, docs/design/checks.md "Failed tests under a step"). Two sources, both pure here:
 * a JUnit XML file the step's runner wrote (`parseJunit`, node --test, mocha and pytest dialects), and this repo's own run
 * log (`runs.jsonl` lines, matched to the step by command and time, `logFailuresForStep`). No `vscode` import.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { FinishedRun } from './backgroundRuns';

/** A failed test as a step shows it. */
export interface FailedTest {
  name: string;
  message?: string;
  /** The first stack frames and the assertion's values, when this repo's run log recorded them (bw-hxaa); JUnit gives neither. */
  stack?: string;
  expected?: string;
  actual?: string;
}

/** A step shows at most this many failed tests, then how many more there are. */
export const MAX_FAILED_TESTS_SHOWN = 20;

/** Where a command writes its results when the project's settings do not say: tried in order, relative to the checkout. */
export const DEFAULT_RESULT_PATHS: readonly string[] = ['junit.xml', 'test-results/junit.xml', 'reports/junit.xml', 'test-report.xml'];

const decode = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    out[m[1]] = decode(m[3] ?? m[4] ?? '');
  }
  return out;
}

/**
 * The failed tests of a JUnit XML document: every `<testcase>` holding a `<failure>` or `<error>`. The name is
 * `classname name` when the runner gives a classname that is not just a repeat of the name (pytest's `tests.test_a`, mocha's
 * suite title) and the bare name otherwise (node --test uses `classname="test"`, which says nothing). A document that is not
 * JUnit (no `<testcase>`) gives none.
 */
export function parseJunit(xml: string): FailedTest[] {
  const out: FailedTest[] = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[3];
    if (body === undefined) {
      continue;
    }
    const bad = /<(failure|error)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    if (!bad) {
      continue;
    }
    const tc = attrs(m[1]);
    const name = tc.name ?? '(unnamed test)';
    const cls = tc.classname;
    const fa = attrs(bad[2]);
    const text = (bad[4] ?? '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');
    const message = (fa.message ?? decode(text)).trim().split('\n')[0]?.trim();
    out.push({
      name: cls && cls !== 'test' && !name.includes(cls) ? `${cls} ${name}` : name,
      ...(message ? { message } : {}),
    });
  }
  return out;
}

/** The first `max` failed tests and how many more there are. */
export function capFailedTests<T>(tests: readonly T[], max = MAX_FAILED_TESTS_SHOWN): { shown: T[]; more: number } {
  return { shown: tests.slice(0, max), more: Math.max(0, tests.length - max) };
}

/** How long after a step ends its test results may still be written to the run log and be read as that step's. */
const RESULT_SLACK_MS = 15_000;

/** Does a run-log line's command belong to this step's command (the line's tier command is the step's, or part of it)? */
function sameCommand(logged: string, step: string): boolean {
  const a = logged.trim();
  const b = step.trim();
  return a === b || b.includes(a) || a.includes(b);
}

/**
 * The failing tests this repo's run log (`runs.jsonl`) recorded for a step: the lines of the same run source whose command
 * is the step's and that ended while the step ran. Empty when none matched.
 */
export function logFailuresForStep(
  step: { command: string; startedAt?: number; endedAt?: number },
  source: string,
  finished: readonly FinishedRun[],
): FailedTest[] {
  if (step.startedAt === undefined) {
    return [];
  }
  const end = (step.endedAt ?? Number.MAX_SAFE_INTEGER - RESULT_SLACK_MS) + RESULT_SLACK_MS;
  const byName = new Map<string, FailedTest>();
  for (const r of finished) {
    if (r.source === source && r.endedAt >= step.startedAt && r.endedAt <= end && sameCommand(r.command, step.command)) {
      for (const name of r.failingTests) {
        const d = r.failures?.find((f) => f.test === name);
        byName.set(name, { name, ...(d?.message ? { message: d.message } : {}), ...(d?.stack ? { stack: d.stack } : {}), ...(d?.expected !== undefined && d.actual !== undefined ? { expected: d.expected, actual: d.actual } : {}) });
      }
    }
  }
  return [...byName.values()];
}

/**
 * The failed tests a command's runner wrote under `checkout`: the file the project's `testResultsPaths` names for the command,
 * else the first of `DEFAULT_RESULT_PATHS` that exists. A path that leaves the checkout is ignored. Undefined when there is no
 * file or it holds no JUnit results.
 */
export async function readResultsFile(checkout: string, command: string, declared: Record<string, string> = {}): Promise<FailedTest[] | undefined> {
  const root = path.resolve(checkout);
  const candidates = declared[command] !== undefined ? [declared[command]] : [...DEFAULT_RESULT_PATHS];
  for (const rel of candidates) {
    const file = path.resolve(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      continue;
    }
    try {
      const xml = await fs.readFile(file, 'utf8');
      if (/<testcase\b/.test(xml)) {
        return parseJunit(xml);
      }
    } catch {
      // not there: try the next
    }
  }
  return undefined;
}

/** What a failed step with no test-level results says. */
export const noResultsWords = (command: string): string => `Beadweaver has no test-level results for \`${command}\``;
