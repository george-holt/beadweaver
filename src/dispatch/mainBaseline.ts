/**
 * Main's own test baseline, per commit (bw-eptd.9, docs/design/conventions.md "Merge queue: parking"): what
 * is already failing on `main` itself, so the merge queue can tell a bead's own regression apart from main
 * already being red. No `vscode` import; `fileMainBaselineStore` writes plain JSON files under a directory
 * the caller picks (Beadweaver's extension global storage in production).
 */

import * as fs from 'fs/promises';
import * as path from 'path';

export interface MainBaselineStore {
  /** The failing test names recorded for `sha`; `undefined` when nothing is recorded yet. */
  get(sha: string): Promise<readonly string[] | undefined>;
  set(sha: string, failingTests: readonly string[]): Promise<void>;
}

/** One JSON file per sha under `dir`, read and written with plain `fs` (no vscode import): `dir` is the
 * caller's own choice of where to keep it (extension.ts points it at the extension's global storage). */
export function fileMainBaselineStore(dir: string): MainBaselineStore {
  const fileFor = (sha: string): string => path.join(dir, `${sha}.json`);
  return {
    async get(sha) {
      let raw: string;
      try {
        raw = await fs.readFile(fileFor(sha), 'utf8');
      } catch {
        return undefined;
      }
      try {
        const parsed = JSON.parse(raw) as { failingTests?: unknown };
        return Array.isArray(parsed.failingTests) && parsed.failingTests.every((t): t is string => typeof t === 'string') ? parsed.failingTests : undefined;
      } catch {
        return undefined;
      }
    },
    async set(sha, failingTests) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(fileFor(sha), JSON.stringify({ sha, failingTests, at: new Date().toISOString() }));
    },
  };
}

/** Which of `failingTests` is not also failing on `baseline` -- what the bead's own branch is responsible
 * for, as opposed to `main` already failing it (bw-eptd.9). No baseline at all (`undefined`) means nothing
 * can be blamed on `main`, so every failing test counts as the bead's own. */
export function notOnMain(failingTests: readonly string[], baseline: readonly string[] | undefined): string[] {
  return baseline === undefined ? [...failingTests] : failingTests.filter((t) => !baseline.includes(t));
}

/** A failing run's tests split against the target's latest finished run (bw-tfwx.6). `compared` is false when there was
 * nothing to compare with, so every failure is in `newlyFailing` and the report must say no comparison was possible. */
export interface InheritedSplit {
  newlyFailing: string[];
  inherited: string[];
  compared: boolean;
}

export function splitInherited(failingTests: readonly string[], baseline: readonly string[] | undefined): InheritedSplit {
  return {
    newlyFailing: notOnMain(failingTests, baseline),
    inherited: baseline === undefined ? [] : failingTests.filter((t) => baseline.includes(t)),
    compared: baseline !== undefined,
  };
}

/** True when the run failed on named tests, all of them already failing on the target: it counts as passed for the bead. */
export function noNewFailures(split: InheritedSplit): boolean {
  return split.compared && split.newlyFailing.length === 0 && split.inherited.length > 0;
}

/**
 * True when every one of `failingTests` is also failing on `main`'s own baseline (bw-eptd.9 AC1): nothing
 * here is this bead's own doing, so it is `main` that needs to change, not the bead's session. False (never
 * parkable) with no failing tests at all, or with `baseline` absent -- there is nothing yet to blame on
 * `main` without one (AC3).
 */
export function parkable(failingTests: readonly string[], baseline: readonly string[] | undefined): boolean {
  return failingTests.length > 0 && notOnMain(failingTests, baseline).length === 0;
}

export interface MainBaselineGate {
  /** The failing tests known for `main` at `sha`: from `store` if already recorded, else computed fresh --
   * "an on-demand run in a clean checkout" -- and cached there for next time. */
  failingTestsOnMain(sha: string): Promise<readonly string[]>;
}

/** `MainBaselineGate` backed by `store`, computing via `compute` only on a cache miss for that sha: a land's
 * own re-run (once a later bead wires it) can instead call `store.set` directly with what it already ran,
 * so this on-demand path only fires when nothing already recorded the sha. */
export function mainBaselineGate(store: MainBaselineStore, compute: (sha: string) => Promise<readonly string[]>): MainBaselineGate {
  return {
    async failingTestsOnMain(sha) {
      const cached = await store.get(sha);
      if (cached !== undefined) {
        return cached;
      }
      const computed = await compute(sha);
      await store.set(sha, computed);
      return computed;
    },
  };
}
