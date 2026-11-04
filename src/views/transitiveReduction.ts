/**
 * Implied dependency lines (bw-ubdh, docs/design/dependency-graph.md "Implied lines"). A line A->C is implied when
 * some other path A->...->C exists in the same edge set: the reader already sees C waits on A through that path, and
 * the extra line only crosses columns. The Graph view lays out and routes the reduced set once and draws an implied
 * line only while a selection has one of its ends.
 */
export interface Ends {
  from: string;
  to: string;
}

const byEnds = (a: Ends, b: Ends): number => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0);

/**
 * `edges` split into those drawn at rest (`kept`) and those implied by a path through them (`implied`), each in the
 * order the caller gave them. Edges are tried in order of their ends, not the caller's, and each is judged against
 * the edges still kept, so the answer does not depend on input order and a cycle can never cut a bead off from what
 * it reaches (two beads that imply each other's line keep one of them). A line with no other path is never implied;
 * a self-line and a duplicate are left to the caller.
 */
export function splitImplied<E extends Ends>(edges: readonly E[]): { kept: E[]; implied: E[] } {
  const out = new Map<string, Set<string>>();
  for (const e of edges) out.set(e.from, (out.get(e.from) ?? new Set()).add(e.to));
  const impliedSet = new Set<E>();
  for (const e of [...edges].sort(byEnds)) {
    if (e.from === e.to) continue;
    // Is `e.to` reachable from `e.from` without this one edge?
    const seen = new Set<string>([e.from]);
    const stack = [...(out.get(e.from) ?? [])].filter((n) => n !== e.to);
    let found = false;
    while (stack.length > 0 && !found) {
      const n = stack.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      for (const m of out.get(n) ?? []) {
        if (m === e.to) {
          found = true;
          break;
        }
        stack.push(m);
      }
    }
    if (found) {
      out.get(e.from)!.delete(e.to);
      impliedSet.add(e);
    }
  }
  return { kept: edges.filter((e) => !impliedSet.has(e)), implied: edges.filter((e) => impliedSet.has(e)) };
}

/** The implied lines that have `selected` as an end: what a selection draws. */
export function impliedAt<E extends Ends>(selected: string | undefined, implied: readonly E[]): E[] {
  return selected === undefined ? [] : implied.filter((e) => e.from === selected || e.to === selected);
}
