/**
 * What a failed test row can do with what the run log recorded of it (bw-hxaa, docs/design/checks.md "Failed tests in Test
 * Results"): find the first stack frame inside the repo (Go to Test, and the location Test Results jumps to), and write the
 * failure as text for the clipboard (Copy Failure). Pure, no `vscode` import.
 */

import * as path from 'path';

/** The failure as these functions need it (a `ClassifiedFailure` satisfies it). */
export interface FailureText {
  test: string;
  message?: string;
  stack?: string;
}

export interface StackFrame {
  /** The function, when the frame names one (`Context.<anonymous>`). */
  label?: string;
  file: string;
  line: number;
  column: number;
}

/** `at fn (path:line:col)` or `at path:line:col`, the form node, mocha and jest write; a Windows drive path keeps its colon. */
const FRAME = /^\s*at\s+(?:(.*?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;

/** The frames of a recorded stack, in order; lines that are not frames are skipped. */
export function parseStack(stack: string | undefined): StackFrame[] {
  const out: StackFrame[] = [];
  for (const raw of (stack ?? '').split('\n')) {
    const m = FRAME.exec(raw);
    if (m) {
      out.push({ ...(m[1] ? { label: m[1] } : {}), file: m[2].replace(/^file:\/\/\/?/, ''), line: Number(m[3]), column: Number(m[4]) });
    }
  }
  return out;
}

const insideAny = (file: string, roots: readonly string[]): boolean => {
  const f = path.resolve(file);
  return roots.some((r) => {
    const rel = path.relative(path.resolve(r), f);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
};

/**
 * The first frame whose file is inside one of `roots` and not under `node_modules` or Node's own (`node:`) frames: where the
 * test's own code failed. Undefined when the stack names no such file, and Go to Test is not offered.
 */
export function firstRepoFrame(stack: string | undefined, roots: readonly string[]): StackFrame | undefined {
  return parseStack(stack).find((f) => !f.file.startsWith('node:') && path.isAbsolute(f.file) && !/[\\/]node_modules[\\/]/.test(f.file) && insideAny(f.file, roots));
}

/** VS Code's command that brings Test Results forward on the most recent run. Kept here, outside `src/views/`, because the State colours check reads any `testing.*` string there as a theme colour id. */
export const REVEAL_TEST_RESULTS_COMMAND = 'testing.showMostRecentOutput';

/** How many stack frames Copy Failure keeps. */
export const COPIED_FRAMES = 3;

/** Copy Failure's text: the test's title, its message, then its first stack frames. */
export function copyFailureText(f: FailureText): string {
  const frames = (f.stack ?? '').split('\n').filter((l) => /^\s*at\s/.test(l)).slice(0, COPIED_FRAMES).map((l) => `    ${l.trim()}`);
  return [f.test, ...(f.message ? [f.message] : []), ...frames].join('\n');
}
