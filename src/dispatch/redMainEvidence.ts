/**
 * What shows a Red main bead's test fixed besides a scheduled check of its tier (bw-ghwn, docs/design/checks.md "The
 * main row"): the checks a bead passed just before it landed, and the test having left main altogether. Pure, no `vscode`
 * import.
 */

/** The checks of a landed bead as the run log has them: the commands that passed, and the tests that did not. */
export interface LandedRun {
  commands: string[];
  failingTests: string[];
}

/**
 * The full-suite runs of `bead`'s own checks (`verify` and the queue's) on the newest commit they ran on: that is the
 * code that landed, since the queue skips its rerun only for the tree verify passed. A command counts when it passed
 * whole; a quarantined failure still counts as failing. `logText` is `runs.jsonl`, oldest first.
 */
export function landedRun(logText: string, bead: string): LandedRun {
  const lines: Record<string, unknown>[] = [];
  for (const text of logText.split('\n')) {
    try {
      const r = JSON.parse(text) as Record<string, unknown>;
      const own = (r.source === 'verify' || r.source === 'queue') && Array.isArray(r.beads) && r.beads.includes(bead);
      if (own && !r.rerunSkipped && !r.stopped && !r.setupFailed) {
        lines.push(r);
      }
    } catch {
      // a blank or torn line
    }
  }
  const commit = lines[lines.length - 1]?.commit;
  const commands = new Set<string>();
  const failing = new Set<string>();
  for (const r of lines.filter((l) => l.commit === commit)) {
    const failed = Array.isArray(r.failingTests) ? (r.failingTests as string[]) : [];
    const quarantined = Array.isArray(r.quarantined) ? (r.quarantined as { test: string }[]).map((q) => q.test) : [];
    for (const t of [...failed, ...quarantined]) {
      failing.add(t);
    }
    if (r.scope === 'full' && failed.length === 0 && !r.failed && typeof r.command === 'string') {
      commands.add(r.command);
    }
  }
  return { commands: [...commands], failingTests: [...failing] };
}

/** A title the node runner records: `<name> (<test file>)` (`scripts/test-run-log-reporter.js`). */
const FILE_TITLE = /^(.*) \(([^()]+\.[cm]?[jt]sx?)\)$/s;

/** A test or suite declared with a name the source does not spell out: a template with a value, a variable, a join. */
const COMPUTED_NAME = /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(?:`[^`]*\$\{|[A-Za-z_$]|'[^'\n]*'\s*\+|"[^"\n]*"\s*\+)/;

/**
 * Whether the test `title` names is gone from main: its file was deleted, or no longer holds its name. `read` gives a
 * repo path's text at main's tip, `null` for a file deleted from main, `undefined` when that cannot be told. False
 * whenever unsure -- a title with no file, or a file with computed test names that may still make this one.
 */
export async function testGone(title: string, read: (file: string) => Promise<string | null | undefined>): Promise<boolean> {
  const match = FILE_TITLE.exec(title);
  if (!match) {
    return false;
  }
  const text = await read(match[2].replace(/\\/g, '/'));
  if (text === null) {
    return true;
  }
  if (text === undefined) {
    return false;
  }
  return !text.replace(/\\(['"`\\])/g, '$1').includes(match[1]) && !COMPUTED_NAME.test(text);
}
