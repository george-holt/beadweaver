/**
 * Reference model for the merge path's histories (bw-jztx.10): what must hold after each step of a random sequence of
 * operations on ONE bead, written without git. `mergeSequences.test.ts` runs the same operations against real git and the
 * real MergeQueue in a sealed temp repo and compares the two after every step. Sources of the rules:
 * docs/design/conventions.md "Merge queue" (steps 0-4) and src/dispatch/mergeQueue.ts `one()` / `finish()` / `cleanup()`.
 *
 * Files are a name -> content map. The branch forks from `BASE`; a squash is a three-way merge of (BASE, main, branch),
 * which is what `git merge --squash` does when the branch tip is not an ancestor of main.
 */

export type Files = Readonly<Record<string, string>>;

export const BASE: Files = { 'shared.txt': 'base\n', root: 'root' };

export type Op =
  | 'commit' // a commit on the bead branch adding a new file
  | 'commitShared' // a commit on the bead branch rewriting shared.txt
  | 'dirty' // uncommitted work in the bead's worktree
  | 'clean' // ... removed again
  | 'push' // the bead branch pushed to origin
  | 'mainClean' // main moves: a new file
  | 'mainConflict' // main moves: shared.txt rewritten
  | 'queue' // handed off / retried: dispatch-merging
  | 'unqueue' // released: dispatch-merging removed
  | 'merge' // a pass of a fresh MergeQueue (a restart each time)
  | 'crashClose' // a pass whose bd close fails once
  | 'crashStamp' // a pass whose merged_commit write fails once
  | 'cleanup'; // retryCleanup

export const OPS: readonly Op[] = ['commit', 'commitShared', 'dirty', 'clean', 'push', 'mainClean', 'mainConflict', 'queue', 'unqueue', 'merge', 'crashClose', 'crashStamp', 'cleanup'];

export type Kind = 'merged' | 'cleanup-pending' | 'stuck' | 'error';

export interface ModelState {
  main: Files;
  /** Commits on main beyond the initial one. */
  mainCommits: number;
  /** Which main commit (1-based, beyond the initial) each squash of this bead made. */
  landed: number[];
  branch: Files | undefined; // undefined: deleted
  worktree: boolean;
  dirty: boolean;
  originBranch: boolean;
  status: 'open' | 'closed';
  queued: boolean; // dispatch-merging
  waiting: boolean; // dispatch-waiting
  cleanupPending: boolean;
  /** The main commit (1-based) merged_commit names, 0 when it is unset, or STAMPED_AT_BASE for the initial commit. */
  stamped: number;
}

/** merged_commit names the initial commit: what an empty branch (nothing to land) is stamped with. */
export const STAMPED_AT_BASE = -1;

/** Deliberate wrong rules, to prove the harness catches and shrinks a failing history (docs/testing.md). */
export type Fault = 'conflictMerges' | 'dirtyCleans' | 'closeKeepsQueued';

export function initial(): ModelState {
  return { main: BASE, mainCommits: 0, landed: [], branch: BASE, worktree: true, dirty: false, originBranch: false, status: 'open', queued: false, waiting: false, cleanupPending: false, stamped: 0 };
}

export function applicable(s: ModelState, op: Op): boolean {
  const live = s.status === 'open' && s.worktree && s.branch !== undefined;
  switch (op) {
    case 'commit':
    case 'commitShared':
      return live;
    case 'dirty':
      return s.worktree && !s.dirty;
    case 'clean':
      return s.worktree && s.dirty;
    case 'push':
      return live;
    case 'mainClean':
    case 'mainConflict':
      return true;
    case 'queue':
      return s.status === 'open' && !s.queued;
    case 'unqueue':
      return s.status === 'open' && s.queued;
    case 'merge':
    case 'crashClose':
    case 'crashStamp':
      return s.status === 'open' && s.queued && live;
    case 'cleanup':
      return s.status === 'closed' && s.cleanupPending;
  }
}

function threeWay(base: Files, ours: Files, theirs: Files): Files | undefined {
  const out: Record<string, string> = {};
  for (const name of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
    const b = base[name];
    const o = ours[name];
    const t = theirs[name];
    if (t === b) {
      if (o !== undefined) out[name] = o;
    } else if (o === b || o === t) {
      if (t !== undefined) out[name] = t;
    } else {
      return undefined;
    }
  }
  return out;
}

const same = (a: Files, b: Files): boolean => {
  const ak = Object.keys(a).sort();
  const bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((k, i) => k === bk[i] && a[k] === b[k]);
};

/** The file a step `i` writes, so the real harness and the model agree on contents. */
export const fileFor = (op: 'commit' | 'mainClean', i: number): { name: string; content: string } =>
  op === 'commit' ? { name: `c${i}.txt`, content: `c${i}` } : { name: `m${i}.txt`, content: `m${i}` };
export const sharedFor = (op: 'commitShared' | 'mainConflict', i: number): string => (op === 'commitShared' ? `branch ${i}\n` : `main ${i}\n`);

/** What a pass must report for the state, and the state after it. `i` is the step number. */
export function step(s: ModelState, op: Op, i: number, fault?: Fault): { next: ModelState; kind?: Kind } {
  const n: ModelState = { ...s, landed: [...s.landed] };
  switch (op) {
    case 'commit': {
      const f = fileFor('commit', i);
      n.branch = { ...s.branch, [f.name]: f.content };
      return { next: n };
    }
    case 'commitShared':
      n.branch = { ...s.branch, 'shared.txt': sharedFor('commitShared', i) };
      return { next: n };
    case 'dirty':
      n.dirty = true;
      return { next: n };
    case 'clean':
      n.dirty = false;
      return { next: n };
    case 'push':
      n.originBranch = true;
      return { next: n };
    case 'mainClean':
      n.main = { ...s.main, [fileFor('mainClean', i).name]: fileFor('mainClean', i).content };
      n.mainCommits += 1;
      return { next: n };
    case 'mainConflict':
      n.main = { ...s.main, 'shared.txt': sharedFor('mainConflict', i) };
      n.mainCommits += 1;
      return { next: n };
    case 'queue':
      n.queued = true;
      n.waiting = false;
      return { next: n };
    case 'unqueue':
      n.queued = false;
      return { next: n };
    case 'cleanup':
      if (!s.dirty) removeWorkspace(n);
      if (!s.dirty) n.cleanupPending = false;
      return { next: n };
    case 'merge':
    case 'crashClose':
    case 'crashStamp':
      return pass(s, n, op, fault);
  }
}

function removeWorkspace(n: ModelState): void {
  n.worktree = false;
  n.branch = undefined;
  n.originBranch = false;
  n.dirty = false;
}

function pass(s: ModelState, n: ModelState, op: 'merge' | 'crashClose' | 'crashStamp', fault?: Fault): { next: ModelState; kind: Kind } {
  const stuck = (): { next: ModelState; kind: Kind } => {
    n.queued = false;
    n.waiting = true;
    return { next: n, kind: 'stuck' };
  };
  /** finish(): stamp, close, un-queue, then cleanup (kept, labelled, when the worktree has uncommitted work). */
  const finish = (commit: number): { next: ModelState; kind: Kind } => {
    n.stamped = commit;
    if (op === 'crashClose') return stuck();
    n.status = 'closed';
    n.queued = fault === 'closeKeepsQueued' ? n.queued : false;
    if (s.dirty && fault !== 'dirtyCleans') {
      n.cleanupPending = true;
      return { next: n, kind: 'cleanup-pending' };
    }
    removeWorkspace(n);
    return { next: n, kind: 'merged' };
  };

  // Recovery: an earlier pass landed and stamped but died before closing. Never squash twice.
  if (s.stamped !== 0) return finish(s.stamped);

  // Nothing to land (bw-wsfx, mergeQueue.ts one()): a branch with no commit of its own is already on main, so a clean
  // worktree closes the bead as merged at once, stamping the branch tip (the initial commit: STAMPED_AT_BASE). A dirty
  // worktree skips this and falls through to the squash path below, which finds nothing to add.
  if (same(s.branch as Files, BASE) && !s.dirty) {
    if (op === 'crashStamp') return { next: n, kind: 'error' };
    return finish(STAMPED_AT_BASE);
  }

  const result = threeWay(BASE, s.main, s.branch as Files);
  if (result === undefined && fault !== 'conflictMerges') return stuck();
  const merged = result ?? { ...s.main, ...(s.branch as Files) };
  if (same(merged, s.main)) {
    // "adds nothing": a single earlier squash by this bead's subject on main is taken as this land (bw-buqh).
    if (s.landed.length === 1) {
      if (op === 'crashStamp') return { next: n, kind: 'error' };
      return finish(s.landed[0]);
    }
    return stuck();
  }
  n.main = merged;
  n.mainCommits += 1;
  n.landed.push(n.mainCommits);
  if (op === 'crashStamp') return { next: n, kind: 'error' };
  return finish(n.mainCommits);
}

// ---- generation and shrinking ------------------------------------------------------------------------------------

/** mulberry32: a small seeded generator, so a seed replays the same sequence. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Relative weights: passes and hand-offs are the interesting steps, so they come up often. */
const WEIGHT: Record<Op, number> = { commit: 3, commitShared: 2, dirty: 1, clean: 1, push: 2, mainClean: 2, mainConflict: 2, queue: 3, unqueue: 1, merge: 4, crashClose: 1, crashStamp: 1, cleanup: 2 };

/** A sequence of `length` applicable operations, chosen by the seed against the model's state. */
export function generate(seed: number, length: number): Op[] {
  const next = rng(seed);
  const ops: Op[] = [];
  let s = initial();
  for (let i = 0; i < length; i++) {
    const options = OPS.filter((o) => applicable(s, o));
    const total = options.reduce((t, o) => t + WEIGHT[o], 0);
    let pick = next() * total;
    const op = options.find((o) => (pick -= WEIGHT[o]) < 0) ?? options[options.length - 1];
    ops.push(op);
    s = step(s, op, i).next;
  }
  return ops;
}

/**
 * Delta-debugging style reduction: drop ever smaller chunks while `fails` still holds, ending at a sequence from which no
 * single operation can be removed. An operation not applicable in the reduced sequence is skipped by the runner, so a
 * removal never has to keep the rest valid by hand. `budget` bounds the number of `fails` calls (each is a real-git run).
 */
export async function shrink(ops: readonly Op[], fails: (candidate: readonly Op[]) => Promise<boolean>, budget = 200): Promise<Op[]> {
  let current = [...ops];
  let calls = 0;
  let size = Math.max(1, Math.floor(current.length / 2));
  while (size >= 1 && calls < budget) {
    let removedAny = false;
    for (let at = 0; at < current.length && calls < budget; ) {
      const candidate = [...current.slice(0, at), ...current.slice(at + size)];
      calls += 1;
      if (candidate.length > 0 && (await fails(candidate))) {
        current = candidate;
        removedAny = true;
      } else {
        at += size;
      }
    }
    if (size === 1 && !removedAny) break;
    if (size > 1) size = Math.max(1, Math.floor(size / 2));
  }
  return current;
}

/** The operations the runner would actually apply (the rest are skipped as inapplicable), so a printed history replays as is. */
export function applied(ops: readonly Op[]): Op[] {
  let s = initial();
  const out: Op[] = [];
  ops.forEach((op, i) => {
    if (applicable(s, op)) {
      out.push(op);
      s = step(s, op, i).next;
    }
  });
  return out;
}
