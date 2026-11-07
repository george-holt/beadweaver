/**
 * Decision review as a validation type (bw-uvke.11). Pure: no vscode, no fs, no git.
 *
 * A Merge gate entry `{type: 'decision-review', mode}` finds the decision entries a bead's diff adds or edits (the entry
 * format is `.claude/kit/DECISIONS.md`'s: a `## <Title> (<date>, <bead>)` section carrying a `**Rule.**` line, in
 * docs/decisions.md or a file under docs/decisions/). `human-before`: Merge approves them (the confirm names the count).
 * `human-after`: the bead lands per its merge gate and the decisions wait in Needs You -> Review.
 */

export interface DecisionFile {
  path: string;
  /** The file at the merge base; absent when the branch added it. */
  before?: string;
  /** The file on the branch; absent when the branch deleted it. */
  after?: string;
}

export interface DecisionEntry {
  /** The `##` heading text, e.g. `Gates are per area (2026-11-03, bw-x)`. */
  title: string;
  path: string;
}

/** Whether a repo path can hold decision entries. */
export function isDecisionPath(path: string): boolean {
  return path === 'docs/decisions.md' || (path.startsWith('docs/decisions/') && path.endsWith('.md'));
}

/** The entries of one file by heading: only a section with a `**Rule.**` line is a decision entry. */
function entriesOf(text: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (text === undefined) { return out; }
  let title: string | undefined;
  let body: string[] = [];
  const flush = (): void => {
    if (title !== undefined && body.some((l) => l.startsWith('**Rule.**'))) { out.set(title, body.join('\n').trimEnd()); }
  };
  for (const line of text.split(/\r?\n/)) {
    const heading = /^## (.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      title = heading[1];
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  return out;
}

/** The decision entries `files` add (a new heading) or edit (the same heading with different text), in file order. */
export function detectDecisionEntries(files: readonly DecisionFile[]): DecisionEntry[] {
  const found: DecisionEntry[] = [];
  for (const f of files) {
    if (!isDecisionPath(f.path)) { continue; }
    const before = entriesOf(f.before);
    for (const [title, body] of entriesOf(f.after)) {
      if (before.get(title) !== body) { found.push({ title, path: f.path }); }
    }
  }
  return found;
}
