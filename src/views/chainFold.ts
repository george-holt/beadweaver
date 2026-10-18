/**
 * Folds a long one-blocker-one-dependent run of open beads, within one epic, into a single node the
 * beads level can draw as "N steps · a -> b" instead of N boxes wide (docs/design/dispatch-views.md).
 * Without this, `scripts/seed-bw-demo-complex.js`'s Release ladder epic -- an 18-step chain, three of
 * whose steps (rel12, rel13, rel18) also wait on another epic -- makes the beads level ~5,000px wide
 * (bw-uczr.6). Pure: no DOM, no elkjs; `depGraph.tsx` runs this before handing the result to
 * `dependencyLayout.ts`'s `layoutBeads`, which lays out whatever node/edge list it gets without
 * knowing any of them are synthetic.
 *
 * A bead folds only when it has *at most* one open blocker and *at most* one open dependent within
 * its own epic -- zero is a chain's own open end (the Release ladder's rel07 has no open blocker,
 * rel24 nothing waiting on it, and the chain still folds end to end) -- and is not flagged
 * `neverFold` by the caller (a selected bead, or one that needs you, bw-uczr.6's own rule); a whole-
 * epic wait or a cross-epic line (e.g. rel12 also waiting on i18n7) does not stop a bead joining a
 * run either, it is just carried along as its own line into or out of the collapsed node, same as
 * any other edge. What actually bounds a run is a true branch -- two or more same-epic blockers or
 * dependents -- or a `neverFold` id, either of which breaks the chain exactly where it sits. A
 * maximal run of 4 or more such beads, each the sole same-epic neighbour of the next, collapses into
 * one synthetic node; a shorter run is left exactly as given.
 */

export interface FoldBead {
  id: string;
  /** The group (epic, or Other) this bead belongs to -- a chain never crosses groups. */
  epic: string;
}

export interface FoldEdge {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
}

export interface FoldedChain {
  /** Synthetic node id, usable as a bead id anywhere a real one would be (layout, selection, expand). */
  id: string;
  epic: string;
  /** The folded beads, first to last, in chain order. */
  members: string[];
  /** `members.length`. */
  steps: number;
  /** `members[0]` -- the "a" in "N steps · a -> b". */
  from: string;
  /** `members[members.length - 1]` -- the "b". */
  to: string;
}

export interface FoldOptions {
  /** True for a bead that must stay its own node and never join a chain -- the caller's call, not this
   * module's: a selected bead, or one that needs you. */
  neverFold: (id: string) => boolean;
  /** Chain ids (from a previous call's `chains`) to render expanded -- back to their member beads and
   * edges -- instead of collapsed into one node. */
  expanded?: ReadonlySet<string>;
}

export interface FoldResult {
  beads: FoldBead[];
  edges: FoldEdge[];
  /** Every run of 4 or more found, whether expanded or still collapsed, so the caller can render a
   * collapsed one as a single box and still look up an expanded one's own chain id. */
  chains: FoldedChain[];
}

const MIN_RUN = 4;

export function foldChains(beads: readonly FoldBead[], edges: readonly FoldEdge[], options: FoldOptions): FoldResult {
  const { neverFold, expanded } = options;
  const epicOf = new Map(beads.map((b): [string, string] => [b.id, b.epic]));
  const sameEpic = edges.filter((e) => epicOf.get(e.from) === epicOf.get(e.to));

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const inEdge = new Map<string, FoldEdge>();
  const outEdge = new Map<string, FoldEdge>();
  for (const e of sameEpic) {
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }
  for (const e of sameEpic) {
    if (outDeg.get(e.from) === 1) {
      outEdge.set(e.from, e);
    }
    if (inDeg.get(e.to) === 1) {
      inEdge.set(e.to, e);
    }
  }

  const foldable = (id: string): boolean => (inDeg.get(id) ?? 0) <= 1 && (outDeg.get(id) ?? 0) <= 1 && !neverFold(id);

  const next = (id: string): string | undefined => {
    const e = outEdge.get(id);
    return e && foldable(e.to) ? e.to : undefined;
  };
  const prev = (id: string): string | undefined => {
    const e = inEdge.get(id);
    return e && foldable(e.from) ? e.from : undefined;
  };

  const chains: FoldedChain[] = [];
  for (const b of beads) {
    if (!foldable(b.id) || prev(b.id) !== undefined) {
      continue; // not foldable, or not the start of its run (a predecessor already covers it)
    }
    const members = [b.id];
    for (let cur = next(b.id); cur !== undefined; cur = next(cur)) {
      members.push(cur);
    }
    if (members.length < MIN_RUN) {
      continue;
    }
    chains.push({
      id: `chain:${members[0]}..${members[members.length - 1]}`,
      epic: epicOf.get(b.id)!,
      members,
      steps: members.length,
      from: members[0],
      to: members[members.length - 1],
    });
  }

  const collapsedAt = new Map<string, FoldedChain>();
  for (const c of chains) {
    if (!expanded?.has(c.id)) {
      for (const m of c.members) {
        collapsedAt.set(m, c);
      }
    }
  }

  const outBeads: FoldBead[] = [];
  const addedChain = new Set<string>();
  for (const b of beads) {
    const c = collapsedAt.get(b.id);
    if (!c) {
      outBeads.push(b);
    } else if (!addedChain.has(c.id)) {
      outBeads.push({ id: c.id, epic: c.epic });
      addedChain.add(c.id);
    }
  }

  const idOf = (id: string): string => collapsedAt.get(id)?.id ?? id;
  const outEdges: FoldEdge[] = [];
  const seenEdge = new Set<string>();
  for (const e of edges) {
    const from = idOf(e.from);
    const to = idOf(e.to);
    if (from === to) {
      continue; // internal to a collapsed chain
    }
    const key = `${from}>${to}`;
    if (seenEdge.has(key)) {
      continue;
    }
    seenEdge.add(key);
    outEdges.push({ from, to });
  }

  return { beads: outBeads, edges: outEdges, chains };
}
