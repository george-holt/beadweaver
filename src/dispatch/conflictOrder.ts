/**
 * The order in which beads that conflict with each other are fixed and landed (bw-wdea). Fixing them all against the same
 * target only guarantees that whichever lands first breaks the others again, so beads whose branches conflict pairwise
 * go one at a time, the smallest conflict first (fewest conflicting files against the target; a bead with none, already
 * fixed and waiting to land, goes first of all). A bead that conflicts with no other bead in the set is never held.
 *
 * Everything is `git merge-tree --write-tree`, which writes objects only and touches no branch, index or worktree.
 * Stateless: it is recomputed against the current target each time, so once the head lands the next one becomes the head.
 */

import { GitRunner } from './landedRef';
import { parseMergeTree } from './filesChanged';

export interface OrderBead {
  id: string;
  /** The bead's branch (`bead/<id>`). */
  branch: string;
}

export interface ConflictOrder {
  /** Beads to fix now: each conflicts with no earlier-ordered bead it could be fixed behind (a component's smallest, or a bead that conflicts with none). */
  go: string[];
  /** Beads held until the bead they name has landed (the smallest conflict of their component). */
  held: Record<string, string>;
  /** Conflicting files against the target, per bead. */
  sizes: Record<string, number>;
  /** Beads whose conflicts could not be read (a missing branch, old git): treated as conflicting with nothing, never held. */
  unreadable: string[];
}

interface Trial {
  conflicts: string[];
}

async function trial(run: GitRunner, repo: string, a: string, b: string): Promise<Trial | undefined> {
  const r = await run(repo, ['merge-tree', '--write-tree', '--name-only', '-z', a, b]);
  if (r.code > 1 || r.stdout === '') {
    return undefined;
  }
  return { conflicts: r.code === 1 ? parseMergeTree(r.stdout).conflicts : [] };
}

/** Order `beads` (those parked on a conflict, or about to be sent a merge fix, plus those already fixed and waiting to land) against `target`, the merge target's commit. */
export async function orderConflicts(run: GitRunner, repo: string, target: string, beads: readonly OrderBead[]): Promise<ConflictOrder> {
  const sizes: Record<string, number> = {};
  const unreadable: string[] = [];
  const readable: OrderBead[] = [];
  for (const b of beads) {
    const t = await trial(run, repo, target, `refs/heads/${b.branch}`);
    if (!t) {
      unreadable.push(b.id);
      continue;
    }
    sizes[b.id] = t.conflicts.length;
    readable.push(b);
  }
  // Union-find over the pairs that conflict with each other.
  const parent = new Map(readable.map((b) => [b.id, b.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) {
      r = parent.get(r) as string;
    }
    return r;
  };
  for (let i = 0; i < readable.length; i++) {
    for (let j = i + 1; j < readable.length; j++) {
      const t = await trial(run, repo, `refs/heads/${readable[i].branch}`, `refs/heads/${readable[j].branch}`);
      if (t && t.conflicts.length > 0) {
        parent.set(find(readable[i].id), find(readable[j].id));
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const b of readable) {
    const root = find(b.id);
    groups.set(root, [...(groups.get(root) ?? []), b.id]);
  }
  const go: string[] = [...unreadable];
  const held: Record<string, string> = {};
  for (const members of groups.values()) {
    const ordered = [...members].sort((x, y) => sizes[x] - sizes[y] || x.localeCompare(y));
    go.push(ordered[0]);
    for (const id of ordered.slice(1)) {
      held[id] = ordered[0];
    }
  }
  return { go, held, sizes, unreadable };
}

/**
 * Why `self` waits, or undefined when its fix goes now: `peers` are the other unlanded beads that could land ahead of it
 * (parked on a conflict, fixed and waiting to land). `target` is the merge target's commit.
 */
export async function holdReason(run: GitRunner, repo: string, target: string, self: OrderBead, peers: readonly OrderBead[]): Promise<string | undefined> {
  const order = await orderConflicts(run, repo, target, [self, ...peers.filter((p) => p.id !== self.id)]);
  const head = order.held[self.id];
  return head ? `waiting for ${head}, which conflicts with it, to land first` : undefined;
}
