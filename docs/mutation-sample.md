# Mutation-testing sample (bw-jztx.4)

A one-off sample to find out whether mutation testing tells us anything coverage does not, at what
cost, on this machine. It ran Stryker on five modules that do not import `vscode`, with their tests
under plain mocha (no extension host). The question was whether to keep mutation testing, and in
what form. The recommendation comes [first](#recommendation); the data follows.

A second run on 2026-10-28 widened it to all 63 modules under `src/dispatch` against every unit
test file that runs outside the extension host ([below](#second-run-all-of-srcdispatch-2026-10-28)),
after an attempt at all 131 `vscode`-free modules proved too slow to finish.

Parent epic: bw-jztx (test results you can trust at Merge).

## How the lists are derived, and the fresh-worktree steps (bw-jztx.17)

`stryker.full.conf.js` and `stryker.dispatch.conf.js` (the JSON configs they replace held hand-written
lists that went stale within days) take their `mutate` and `mochaOptions.spec` lists from
`.stryker-lists.json` (gitignored), which `scripts/mutation/derive-lists.js` writes. The `test:mutation:full`
and `test:mutation:dispatch` npm scripts run it first, so adding a file needs no edit anywhere:

- **`mutate`**: every `src/**/*.ts` module outside `src/test/` whose compiled `out/` JS has no top-level
  `require("vscode")` (a require at column 0, where tsc puts imports; a lazy one inside a function does not
  count), minus `MUTATE_EXCLUDE` (`views/zoom.ts` and `views/issuesListModel.ts`: stringified into webview page
  script, where Stryker's helpers do not exist). The dispatch config keeps only `src/dispatch/`.
- **`spec`**: every `out/test/suite/**/*.test.js` with no top-level `vscode` require, then **run once per
  file under plain mocha** with `scripts/mutation/mocha-setup.js` (the seal and the process guard), four at a
  time. A file that exits non-zero for any reason is left out, and the script prints each one as `not in spec`.
  That catches a test that reaches `vscode` through a helper (`views/actionCatalogue.test.ts` imports
  `views/dispatchTrees.ts`, which does) as well as one that fails sealed. `SPEC_EXCLUDE` names files that pass
  but cannot run instrumented (`retiredLabels`, which greps source text instrumentation rewrites;
  `mochaTimeout`, which asserts the 30 s timeout Stryker's runner turns off).
- **`grep`**: one pattern for both configs, from `GREP_EXCLUDE` in the same file: the capacity fallback test
  (spawns the real `claude`), the gallery-fixtures suite and the reconciler's R3b test. The full config had
  none of the R3b exclusion and no `reconciler.test.js` before this, which is why it scored `reconciler.ts` at 23 %.

To see the lists without running a mutation: `npm run test:mutation:lists`, or
`node scripts/mutation/derive-lists.js --no-probe` for the candidates without the per-file run.
`scripts/mutation/derive-lists.test.js` (in `npm run test:scripts`) checks the derivation on a fixture tree,
including that a file added later appears in the next derivation.
`stryker.integration.conf.json` (bw-jztx.6) is still a hand-kept list of eight integration tests; it is not
derived.

**From a fresh (detached) worktree**, with `node_modules` junctioned or installed, these steps alone are enough:

```
npm run test:mutation:lists                               # builds dist/build-identity.json if absent, tsc -> out/, derives and probes
npx stryker run stryker.full.conf.js --dryRunOnly         # or: npm run test:mutation:full -- --dryRunOnly
```

`derive-lists.js` runs `node esbuild.js` itself when `dist/build-identity.json` is missing (the build-identity
test and the sandbox copy of `dist/` need it; without it the dry run fails with ENOENT) and compiles `out/`
with `tsc -p tsconfig.json`, so no separate `npm run compile` is needed.

## Recommendation

**Run it as a scheduled machine-time job. Do not set a per-module floor, and do not drop it.**

- **Not drop.** The sample found real untested behavior that line coverage reports as covered.
  The two clearest cases:
  - `mergeBatch.ts:185`: the batch path's `[review]` approval gate. Replacing the condition
    with `false` (never stop a bead with unapproved `[review]` criteria) survives every test.
  - `costTimeline.ts:168-169`: the 5-minute cache-write price and the fallback for transcripts
    without the cache split. Replacing `*` with `/` survives.

  Coverage shows both as covered. Only mutation shows that no test fails when they break.
- **Not a per-module floor.** By a hand read, roughly a third of the survivors are equivalent or near-equivalent
  mutants, which no test can or should kill:
  - string constants asserted nowhere (`conventions.ts` has 36);
  - memo-cache early returns that only change speed (`graph.ts:117/138/164`);
  - id-sort comparators run over input that is already sorted (`graph.ts:56`).

  A floor would push agents to write assertions against those, which is test theatre: the
  opposite of what bw-jztx is for. Scores also depend on which test files are in the spec list,
  not only on how good the tests are. `conventions.ts` scores 39.9% here because only its own
  test file ran, while 143 of its mutants are covered by tests outside the sample. A floor on
  that number would be a floor on config. The second run bears this out: with every unit test
  file in play, `conventions.ts` rose to 56.8%, `graph.ts` to 76.3% and `capacity.ts` to 79.5%,
  with no test changed. And `mergeGit.ts` scores 0% only because its tests are in the integration
  tier (real git), which mutation does not run.
- **Scheduled job.** It is cheap enough to run unattended and noisy enough that a human (or an
  agent) should read the survivors list, not a gate. Suggested shape: weekly, or nightly while
  bw-jztx is active, over `src/dispatch` (`npm run test:mutation:dispatch`, measured at 28 min),
  using Stryker's `--incremental` mode so only changed code is re-mutated. It writes the survivor
  list as a report, not a pass/fail. Not per-merge: even the dispatch run is far too slow to gate on.

### Cost

| | Sample (5 modules) | `src/dispatch` (63 modules) | All 131 `vscode`-free modules |
|---|---|---|---|
| Source lines mutated | 1,580 | 13,739 | 27,101 |
| Mutants | 1,226 | 14,425 (247 static skipped) | 29,187 (static included) |
| Wall time, concurrency 4 | 40-61 s | 1,676 s (28 min) | not finished: stopped at 48 min with Stryker estimating ~13 h left (concurrency 8) |
| Peak sandbox (`.stryker-tmp/`) | 19.3 MB | ~266 MB (same copy set as the full run's peak, not sampled again) | 265.7 MB |
| Install | `@stryker-mutator/core` + `mocha-runner` 10.1.1 (3.2 MB itself; lockfile +~1,600 lines) | same | same |

The first projection here was ~15-20 minutes for all 133 modules, assuming time scales with
mutant count. That was wrong by more than an order of magnitude: **static mutants** (module-level
values, which no single test covers) make Stryker rerun the whole suite for each one. With all
131 modules instrumented the suite took 4 min 52 s per pass (22 s uninstrumented); the heavy
layout code in `src/views` is what slows it, since with only `src/dispatch` instrumented the same
2,695 tests took 12 s. Narrowing to `src/dispatch` and skipping static mutants (`ignoreStatic`)
together brought the run to 28 minutes. The full run also ran out of memory at concurrency 8 and was stopped by the
host. A full run over all 131 modules with `ignoreStatic` has not been measured; by line count
it should be roughly twice the dispatch run, but the `src/views` tests are heavier.

### Proposed follow-up beads (not created)

1. **Test the batch path's `[review]` gate and already-landed shortcut**
   (`mergeBatch.ts:180`, `:185`). The single-bead queue has these tests; the batch path does not.
   A bead with an unapproved `[review]` criterion could land through a batch with no test failing.
2. **Price-test 5-minute cache writes and the pre-split `cache_creation_input_tokens` fallback**
   (`costTimeline.ts:167-169`). Add a transcript fixture with both shapes and assert the
   per-entry cost.
3. **Assert that a failing per-bead check excludes that bead in `mergeBatch`**
   (`mergeBatch.ts:195`). The test named "a bead that fails its cheap per-bead checks is
   excluded" covers 163 mutants and kills none of them.
4. **Scheduled mutation job.** Turn `stryker.conf.json` into a weekly job over the
   `vscode`-free modules, with `--incremental`, writing the survivor list where the cockpit or a
   bead can read it. This needs a home for the report and a decision on who reads it.
5. *(Optional, small)* **`capacity.ts:194-198`**: the probe timeout's message and the
   `catch` branch survive. A test that checks the timeout reason would kill them.
6. **A unit test starts a real `claude` process.** `capacity.test.ts`'s "falls back to the bare
   specifier when nothing is vendored" calls the SDK's `query()`, which spawns `claude`. Under
   plain mocha with the unit tier's process guard installed it fails with "unit tests may not
   start processes"; in `npm test` it passes, which suggests the guard does not reach the SDK's
   spawn inside the extension host. The mutation configs exclude it by `grep`.
7. **Low-scoring `src/dispatch` modules with real logic:** `reconciler.ts` (21.5%, 178 survived),
   `sessionEndChain.ts` (30.5%), `events.ts` (52.3%) and `model/dispatch.ts` (517 survived, the
   most of any module). Read their survivors before writing tests; many will be equivalent.
8. **Mutation over the integration tier.** `mergeGit.ts`, `beadWorkspaces.ts` and most of
   `verifyWorkspace.ts` show no coverage only because their tests use real git
   (`src/test/integration/`). Whether to mutate that tier too (slower, real processes) is open.
9. **The `edgeQuality: gallery fixtures` suite** (`dispatchEdges.test.ts`) never finished
   in 30 minutes when `src/views` was instrumented, and is excluded from the mutation runs. A full
   run over `src/views` needs it made cheaper or left out.

## How it ran

`npm run test:mutation` runs `stryker run stryker.conf.json`:

- **Mutates** `src/dispatch/{conventions,mergeBatch,capacity,costTimeline}.ts` and
  `src/dispatch/model/graph.ts`.
- **Builds** the sandbox with `npx tsc -p tsconfig.json --outDir out`. Stryker's mutant schemata
  plus `// @ts-nocheck` let the whole project compile once for all mutants.
- **Tests** with the mocha runner, `ui: tdd`, on those five modules' own compiled test files,
  with `perTest` coverage analysis.
- **Sandbox** is `.stryker-tmp/`, holding only `src/`, `scripts/`, `kit/`, `tsconfig.json` and
  `package.json`. `verifyWorkspace.ts` requires `scripts/test-log.js`, which requires
  `kit/scripts/run-measure.js`. `node_modules` is not copied: the sandbox sits inside the
  worktree, so module resolution walks up to the worktree's install.
- **Cleanup:** `cleanTempDir: always` deletes `.stryker-tmp/` after every run. The JSON report
  goes to `reports/mutation/` (gitignored) and was deleted after reading.
- **Sealed and guarded.** Stryker runs the compiled test files directly, bypassing
  `src/test/runTest.ts` and `src/test/suite/index.ts`, so `scripts/mutation/mocha-setup.js`
  (`mochaOptions.require`) gives each worker what those give the unit tier: the sealed environment
  from `scripts/test-env.js` and the process guard. The sealed folder goes under `.stryker-tmp/`
  because Stryker kills its workers, so their exit-time cleanup never runs (in `TEMP` it leaked 91
  folders). The first two sample runs below predate this: they ran unsealed, and the capacity
  fallback test spawned real `claude` processes. Rerun sealed, the sample scores 58.24% overall
  (`capacity.ts` 70.54%, one fewer kill, since that test is now excluded); the other four modules
  are unchanged.
- **No per-test timeout.** Stryker's mocha runner sets mocha's `timeout` to 0
  (`node_modules/@stryker-mutator/mocha-runner/src/mocha-test-runner.ts:85`) and `mochaOptions`
  has no timeout key. The only hang protection is Stryker's per-mutant limit: 1.5 × the test's
  dry-run time + `timeoutMS` (10 s).

Stryker drove these tests without trouble, so no hand-rolled mutator was needed.

## Results

Two runs (2026-10-27) gave identical scores, so the run is deterministic.

| Module | Score (total) | Score (covered) | Killed | Timeout | Survived | No coverage | Mutants |
|---|---|---|---|---|---|---|---|
| `dispatch/model/graph.ts` | 66.67 | 71.88 | 131 | 7 | 54 | 15 | 207 |
| `dispatch/capacity.ts` | 71.43 | 80.81 | 77 | 3 | 19 | 13 | 112 |
| `dispatch/conventions.ts` | 39.89 | 66.06 | 144 | 0 | 74 | 143 | 361 |
| `dispatch/costTimeline.ts` | 69.78 | 74.92 | 224 | 0 | 75 | 22 | 321 |
| `dispatch/mergeBatch.ts` | 57.33 | 70.11 | 122 | 7 | 55 | 41 | 225 |
| **All** | **58.32** | **72.08** | **698** | **17** | **277** | **234** | **1,226** |

### Wall time and disk

| | Run 1 | Run 2 (isolated `TEMP`) |
|---|---|---|
| Wall time, `npm run test:mutation` | 52.2 s (Stryker: "Done in 49 seconds") | 60.9 s (Stryker: "Done in 56 seconds") |
| Peak `.stryker-tmp/` size, sampled every 2 s | 19.3 MB | 19.3 MB |
| Largest drop in C: free space during the window | 317 MB* | 222 MB* |
| `.stryker-tmp/` after the run | gone | gone |
| Entries left in `TEMP` by Stryker | none | none |

\*Whole-drive free space, with other dispatched sessions running at the same time. It is an upper
bound, not Stryker's own use. Run 1's sampling window also covered three failed config attempts.

C: had about 222 GB free during the sample.

Run 2 pointed `TEMP`/`TMP` at an empty directory for the run. Afterwards it held only:

- `node-compile-cache/`: Node 22's module compile cache;
- `claude/fswatch-probe-*`: the Claude Code shell's own probe.

Neither came from Stryker's sandbox. The temp dirs the sampled tests create
(`bw-tui-usage-*` and `bw-etns-vendor-*`, from `capacity.test.ts`) are removed by those tests.

### What the survivors are

Grouped by kind, for reading the full list below:

- **Real gaps (tests missing or not asserting):**
  - `mergeBatch.ts:180`, `:185`, `:190`, `:195`, `:258`: the batch path's already-landed, review,
    no-worktree, failed-check and merged-commit branches;
  - `costTimeline.ts:167-169`: cache-write pricing;
  - `costTimeline.ts:116-122`: row-shape guards (each `typeof` check can be dropped one at a time);
  - `conventions.ts:331`: `approvedReviewCriteria` with a string value;
  - `conventions.ts:488`: the legacy-sling branch of `noSessionMessage`;
  - `capacity.ts:194-198`: the probe timeout;
  - `graph.ts:146`: the `DEPTH_GUARD` boundary, `>=` vs `>`.
- **Equivalent or near-equivalent (no test should chase these):**
  - memo-cache early returns and `visiting` bookkeeping in `graph.ts` (`:117`, `:128`, `:138`,
    `:154`, `:164`, `:175`);
  - id-sort comparators over already-sorted input (`graph.ts:56`, `mergeBatch.ts:172`);
  - string constants asserted nowhere (`conventions.ts`, 36 `StringLiteral`);
  - anchors dropped from regexes that are only ever fed well-formed input (`conventions.ts:182`,
    `:502`, `:540-541`);
  - error-message text (`StringLiteral` in `throw new Error(...)`).
- **No coverage in this sample but covered elsewhere:** most of `conventions.ts`'s 143. Its
  helpers are exercised by tests for other modules, which were not in the spec list.

## Second run: all of `src/dispatch` (2026-10-28)

`npm run test:mutation:dispatch` runs `stryker run stryker.dispatch.conf.js` (lists derived, see [above](#how-the-lists-are-derived-and-the-fresh-worktree-steps-bw-jztx17)):

- **Mutates** all 63 modules under `src/dispatch/` (13,739 lines), with `ignoreStatic: true`.
- **Tests** with every compiled unit test file that loads and passes under plain mocha with the
  seal and guard: 148 files, 2,695 tests. The other 36 unit test files import `vscode` and need
  the extension host. Also left out:
  - `retiredLabels.test.ts`, which greps `src/*.ts` text that instrumentation rewrites;
  - `mochaTimeout.test.ts`, which asserts the harness's 30 s timeout that Stryker turns off;
  - by `grep`, the capacity fallback test (follow-up 6) and the gallery-fixture suite (follow-up 9).
- **Sandbox** copies the whole project except `out/`, `video/`, `reports/`, `.beads/`,
  `coverage/` and `test-results/`, since tests read webview, docs and resource files.
- **Result:** exit 0, 1,676 s wall (Stryker's dry run: 2,695 tests in 12 s), 4 workers.
  `.stryker-tmp/` was gone afterwards and the isolated `TEMP` held only `node-compile-cache/`.

`stryker.full.conf.js` (`npm run test:mutation:full`) is the same setup over all 131
`vscode`-free modules, minus `src/views/zoom.ts` and `src/views/issuesListModel.ts`: their
functions are stringified into webview page script, where Stryker's helpers do not exist. It did
not finish (see [Cost](#cost)).

Score counts no-coverage mutants as survivors; covered score leaves them out. Sorted by score:

| Module | Score | Covered score | Killed | Timeout | Survived | No cov | Static (skipped) | Mutants |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `beadWorkspaces.ts` | 0.0 | 0.0 | 0 | 0 | 4 | 185 | 2 | 191 |
| `mergeGit.ts` | 0.0 | – | 0 | 0 | 0 | 852 | 6 | 858 |
| `slingProgress.ts` | 0.0 | – | 0 | 0 | 0 | 12 | 0 | 12 |
| `verifyWorkspace.ts` | 12.7 | 88.3 | 91 | 0 | 12 | 616 | 20 | 739 |
| `reconciler.ts` | 21.5 | 32.8 | 80 | 7 | 178 | 139 | 6 | 410 |
| `sessionEndChain.ts` | 30.5 | 46.2 | 54 | 0 | 63 | 60 | 0 | 177 |
| `stallAdapters.ts` | 34.6 | 78.3 | 47 | 0 | 13 | 76 | 4 | 140 |
| `humanNotes.ts` | 35.3 | 54.5 | 6 | 0 | 5 | 6 | 2 | 19 |
| `toolVersion.ts` | 42.9 | 97.8 | 45 | 0 | 1 | 59 | 0 | 105 |
| `events.ts` | 52.3 | 58.1 | 79 | 0 | 57 | 15 | 0 | 151 |
| `sessionActivity.ts` | 54.4 | 80.2 | 93 | 0 | 23 | 55 | 9 | 180 |
| `claudeExecutable.ts` | 56.3 | 85.3 | 58 | 0 | 10 | 35 | 10 | 113 |
| `conventions.ts` | 56.8 | 60.5 | 205 | 0 | 134 | 22 | 0 | 361 |
| `mergeBatch.ts` | 58.5 | 70.4 | 124 | 7 | 55 | 38 | 1 | 225 |
| `capacityHistory.ts` | 61.3 | 64.7 | 119 | 0 | 65 | 10 | 5 | 199 |
| `mergeQueue.ts` | 63.9 | 73.9 | 466 | 4 | 166 | 100 | 6 | 742 |
| `cityJoin.ts` | 64.4 | 70.1 | 47 | 0 | 20 | 6 | 0 | 73 |
| `store.ts` | 66.5 | 75.5 | 105 | 0 | 34 | 19 | 1 | 159 |
| `model/dispatch.ts` | 67.3 | 68.0 | 1099 | 1 | 517 | 17 | 22 | 1656 |
| `model/landed.ts` | 68.4 | 68.4 | 67 | 0 | 31 | 0 | 0 | 98 |
| `testRuns.ts` | 69.4 | 70.3 | 111 | 0 | 47 | 2 | 0 | 160 |
| `costTimeline.ts` | 69.8 | 74.9 | 224 | 0 | 75 | 22 | 0 | 321 |
| `demoCapacity.ts` | 70.0 | 75.0 | 84 | 0 | 28 | 8 | 1 | 121 |
| `verify.ts` | 70.4 | 73.0 | 636 | 0 | 235 | 33 | 0 | 904 |
| `stall.ts` | 71.1 | 75.8 | 160 | 0 | 51 | 14 | 2 | 227 |
| `reconcile.ts` | 72.5 | 79.7 | 251 | 0 | 64 | 31 | 0 | 346 |
| `launcher.ts` | 72.8 | 77.5 | 476 | 0 | 138 | 40 | 5 | 659 |
| `claudeSessionFiles.ts` | 73.9 | 81.0 | 17 | 0 | 4 | 2 | 0 | 23 |
| `waitQueue.ts` | 75.0 | 83.2 | 98 | 1 | 20 | 13 | 1 | 133 |
| `costExplanation.ts` | 75.2 | 75.8 | 200 | 0 | 64 | 2 | 4 | 270 |
| `permissionBroker.ts` | 75.3 | 80.8 | 194 | 4 | 47 | 18 | 0 | 263 |
| `actions.ts` | 75.5 | 80.2 | 732 | 0 | 181 | 56 | 13 | 982 |
| `followUp.ts` | 76.0 | 76.0 | 19 | 0 | 6 | 0 | 0 | 25 |
| `retry.ts` | 76.2 | 79.9 | 163 | 0 | 41 | 10 | 14 | 228 |
| `model/graph.ts` | 76.3 | 77.5 | 154 | 4 | 46 | 3 | 0 | 207 |
| `estimate.ts` | 76.8 | 81.1 | 43 | 0 | 10 | 3 | 1 | 57 |
| `permissions.ts` | 78.3 | 78.3 | 119 | 0 | 33 | 0 | 35 | 187 |
| `mergeWatcher.ts` | 78.6 | 83.3 | 124 | 1 | 25 | 9 | 3 | 162 |
| `bill.ts` | 79.0 | 80.1 | 170 | 3 | 43 | 3 | 0 | 219 |
| `capacity.ts` | 79.5 | 82.4 | 86 | 3 | 19 | 4 | 0 | 112 |
| `claudeConfigDir.ts` | 80.0 | 80.0 | 8 | 0 | 2 | 0 | 0 | 10 |
| `cityBridge.ts` | 80.1 | 86.5 | 230 | 0 | 36 | 21 | 9 | 296 |
| `isolation.ts` | 81.3 | 81.3 | 13 | 0 | 3 | 0 | 0 | 16 |
| `model/timeline.ts` | 81.7 | 82.3 | 107 | 0 | 23 | 1 | 0 | 131 |
| `capacityOutlook.ts` | 81.8 | 83.5 | 81 | 0 | 16 | 2 | 7 | 106 |
| `epicSling.ts` | 83.2 | 83.2 | 120 | 9 | 26 | 0 | 8 | 163 |
| `sessionEvents.ts` | 84.8 | 89.7 | 140 | 0 | 16 | 9 | 0 | 165 |
| `sessionExit.ts` | 84.8 | 84.8 | 28 | 0 | 5 | 0 | 0 | 33 |
| `claudeSessions.ts` | 85.5 | 85.5 | 106 | 0 | 18 | 0 | 6 | 130 |
| `sessions.ts` | 86.7 | 92.4 | 182 | 0 | 15 | 13 | 1 | 211 |
| `footprint.ts` | 87.1 | 87.1 | 203 | 6 | 31 | 0 | 0 | 240 |
| `mainBaseline.ts` | 87.2 | 87.2 | 41 | 0 | 6 | 0 | 0 | 47 |
| `commandShadow.ts` | 87.3 | 87.3 | 59 | 3 | 9 | 0 | 0 | 71 |
| `model/epicReorder.ts` | 88.2 | 88.2 | 45 | 0 | 6 | 0 | 0 | 51 |
| `model/goalback.ts` | 91.9 | 93.4 | 44 | 13 | 4 | 1 | 0 | 62 |
| `eligibility.ts` | 92.8 | 95.3 | 142 | 0 | 7 | 4 | 0 | 153 |
| `preferences.ts` | 94.1 | 94.1 | 144 | 0 | 9 | 0 | 5 | 158 |
| `demoMedia.ts` | 95.7 | 95.7 | 22 | 0 | 1 | 0 | 4 | 27 |
| `pendingActions.ts` | 96.6 | 96.6 | 57 | 0 | 2 | 0 | 16 | 75 |
| `costPrices.ts` | 100.0 | 100.0 | 2 | 0 | 0 | 0 | 16 | 18 |
| `installCommands.ts` | 100.0 | 100.0 | 39 | 0 | 0 | 0 | 2 | 41 |
| `noAsarFs.ts` | 100.0 | 100.0 | 4 | 0 | 0 | 0 | 0 | 4 |
| `pluginDir.ts` | 100.0 | 100.0 | 3 | 0 | 0 | 0 | 0 | 3 |
| **All src/dispatch** | 61.6 | 75.7 | 8666 | 66 | 2800 | 2646 | 247 | 14425 |

The 2,800 survivors and 2,646 no-coverage mutants are not listed here; rerun the command and read `reports/mutation/dispatch.json` (the HTML viewer at stryker-mutator.io reads it too). The sample's 277 survivors below remain the hand-read set.

## Third run: the coordination modules' real gaps (bw-jztx.5, 2026-10-29)

bw-jztx.5 read the survivors of six dispatch-core modules: `launcher.ts`, `model/dispatch.ts`,
`mergeQueue.ts`, `reconcile.ts`, `reconciler.ts` and `sessionEndChain.ts`. Each survivor was
classified, and tests were written for the real gaps. The work was judged by real gaps closed,
not by score.

### Config changes

- `stryker.dispatch.conf` now ran `reconciler.test.js`. Before, that file imported
  `SnapshotSource` from `snapshot.ts` (which imports `vscode`) at the top level, so it could not load
  under plain mocha. That import now happens inside the one test that needs it (R3b). The config's
  grep now also leaves out that test (`R3b acts the same whichever read path served the list`). This change
  alone took `reconciler.ts` from 21.5 % to 64.8 %.
- The sandbox copies `dist/`, and tests read `dist/build-identity.json` and `dist/extension.js`. A
  fresh worktree must run `npm run compile` before `npm run test:mutation:dispatch`, or the dry run
  fails with ENOENT.
- At the default 4 workers the full run was stopped for low system memory on this machine. The
  after-run used `npm run test:mutation:dispatch -- --concurrency 2`.

### Before and after

There are three runs:
- **jztx.4**: the second run above.
- **Baseline**: the same command on this branch before any new tests. It differs from jztx.4 only
  by `reconciler.test.js`, plus a rebase onto main, which shifted mutant totals slightly. It took
  2,440 s at 4 workers.
- **After**: the same command with the new tests, exit 0, 3,367 s at 2 workers.

Survived and no-coverage counts per module:

| Module | jztx.4 score | Baseline score | After score | Baseline survived | After survived | Baseline no cov | After no cov |
|---|---:|---:|---:|---:|---:|---:|---:|
| `launcher.ts` | 72.8 | 73.0 | 93.3 | 141 | 34 | 40 | 11 |
| `model/dispatch.ts` | 67.3 | 67.4 | 78.4 | 519 | 356 | 17 | 4 |
| `mergeQueue.ts` | 63.9 | 63.7 | 95.1 | 170 | 33 | 102 | 4 |
| `reconcile.ts` | 72.5 | 81.9 | 87.6 | 75 | 55 | 7 | 1 |
| `reconciler.ts` | 21.5 | 64.8 | 87.2 | 96 | 41 | 47 | 11 |
| `sessionEndChain.ts` | 30.5 | 34.8 | 86.2 | 95 | 24 | 23 | 1 |

All of `src/dispatch` went from 61.6 % to 68.0 %.

### Classification

Every baseline survivor and no-coverage mutant in the six modules was classified one by one into
these categories:

- **Real gap**: a behavior change no test notices.
- **Equivalent**: no observable difference. Examples are a speed-only cache, a sort over input
  that is already sorted, message wording nothing reads, and an unreachable guard.
- **Integration-tier**: covered only by the real-git tests in `src/test/integration`, which this
  config does not run.
- **Static artifact**: a module-level constant (see below).

Counts are survived + no coverage:

| Module | Real gap | Killed | Left | Equivalent | Integration-tier | Static artifact |
|---|---:|---:|---:|---:|---:|---:|
| `launcher.ts` | 90 + 25 | 115 | 0 | 51 + 15 | 0 | 0 |
| `model/dispatch.ts` | 293 + 13 | 177 | 129 | 133 + 4 | 0 | 93 |
| `mergeQueue.ts` | 134 + 96 | 230 | 0 | 36 + 6 | 0 | 0 |
| `reconcile.ts` | 23 + 3 | 26 | 0 | 52 + 4 | 0 | 0 |
| `reconciler.ts` | 54 + 27 | 81 | 0 | 42 + 20 | 0 | 0 |
| `sessionEndChain.ts` | 74 + 18 | 89 | 3 | 18 + 5 | 3 | 0 |

The after-run's survivors are the equivalent, integration-tier and static ones, plus the real gaps
left below. A few equivalent mutants also died as a side effect of the new tests.

### Real gaps left, and why

- **`model/dispatch.ts`, 127 mutants in module-level constants**, such as
  `ACTIVE_BEADS_NODE_ORDER` and the lane and label tables. These constants are now asserted, but
  this config cannot kill their mutants. Under `ignoreStatic` with `perTest` coverage, Stryker does
  not reload a module for a mutant that is also covered when the module loads. So the constant is
  built before the mutant switches on. The evidence: an existing AC7 test asserts
  `ACTIVE_BEADS_NODE_ORDER` with `deepStrictEqual`, and all 8 of its mutants still survive. The
  same applies to assertions on models built at suite level, outside the test body, so the new
  tests build their models inside the test body. To kill these, run that file without
  `ignoreStatic`, which costs a module reload per mutant.
- **`model/dispatch.ts`, 2 mutants left on purpose (7713, 8809).** Killing them would pin
  behavior that is a bug: bw-hgxk and bw-zxgk below.
- **`sessionEndChain.ts`, 3 mutants.** 11987 and 11988 cover the post-verify push and its
  `pushed_commit` stamp. They have no seam: `gitBeadWorkspaces(root)` is real git, so they belong
  to the integration tier. 11826 is the `{beadId}` in the verify log line, which only a logger spy
  could assert. Separately, 11814, 11817 and 11821 (integration-tier) are covered by
  `src/test/integration`.

### Bugs found (filed, not fixed here)

- **bw-hgxk** (P2): the session badge says *live* for a stalled `in-session` bead with no live
  session. `sessionPresenceOf` (`model/dispatch.ts`) returns `'live'` for `in-session`, while the
  same model's `endedNoHandoff` counts that bead as ended.
- **bw-zxgk** (P3): `startGraceLeftMs` gives a start stamp up to 60 s in the future up to 60 s of
  grace. Its doc says "a future one gives none".

### Notes for whoever reads these tests

- In `mergeQueue.ts` the empty-argument guards are real. Without them, `mergeGit` resolves
  `path.join('', '.git')` against the current directory. The bw-hfhc test's "stale snapshot" was
  never stale. The close reason is a parsed contract (`closeout/evidence.ts`), not wording.
- In `reconciler.ts`, the existing test "re-reads the bead before applying..." did not test what
  its name says: its bead produces an offer. The new tests pin the re-read. `unpark?.(id)` is
  treated as unreachable.
- In `launcher.ts`, the metadata rollback stringifies numeric metadata. That is a quirk, not a bug.

## Fourth run: the merge path over the integration tier (bw-jztx.6, 2026-11-02) — PARTIAL

`npm run test:mutation:integration` (`stryker.integration.conf.json`) mutates `mergeGit.ts`,
`beadWorkspaces.ts` and `verifyWorkspace.ts` against `mergeGit`, `beadWorkspaces`, `verifyWorkspace`,
`mergePathInvariants` (bw-jztx.7), `mergeQueue`, `mergeBatch`, `revertVerb` and `autoRevert`
integration tests (real git in sealed temp repos). The setup variant `scripts/mutation/mocha-setup-integration.js`
seals HOME/APPDATA/TEMP/git config and installs the vscode guard but, unlike the unit configs, no process guard
(these tests start git/node/npm). `scripts/mutation/mutant-log-reporter.js` appends one JSON line per mutant as it
is tested (`reports/mutation/mutants-*.jsonl`), because Stryker writes its own report only at the end.

**The run did not finish.** Two stops, so the numbers below are for the mutants that ran, not the module:

1. Run 1 reached 1,495 of 2,213 tested after 2 h 29 m (218 survived, 63 timed out), then **`node_modules` of the
   worktree was deleted while it ran** and Stryker's workers died (`Cannot find module .../@stryker-mutator/core/...`).
   The same had happened in an earlier attempt. The mutants running at that moment (ids 1321, 1324, 1327, 1331,
   around `verifyWorkspace.ts:78-93`, `finishesWithin`) are the only candidates the log allows; none was shown to be
   the cause. The sandbox's `node_modules` is a symlink to the real one, so any mutant that makes code run a
   recursive remove or `npm ci` against the sandbox cwd reaches the real install.
2. The resume (`verifyWorkspace.ts` from line 131) was killed by Claude Code for low system memory after 254 log
   lines, and was not restarted.

Scores over the mutants that ran (killed+timeout over killed+timeout+survived+no coverage; "covered" excludes no coverage):

| File | Killed | Timeout | Survived | No coverage | Score | Covered score |
| --- | --- | --- | --- | --- | --- | --- |
| `mergeGit.ts` | 573 | 59 | 163 | 225 | 62.0 | 79.5 |
| `beadWorkspaces.ts` | 169 | 4 | 49 | 37 | 66.8 | 77.9 |
| `verifyWorkspace.ts` (lines 1-130 only) | 73 | 11 | 24 | 350* | not comparable | 77.8 |

\* `verifyWorkspace.ts` no-coverage mutants include those logged up front for lines 131 onward; roughly 440-480
mutants there that have coverage never ran, so its overall score is not stated.

**Wall time:** about 2 h 30 m for 1,495 mutants at concurrency 4 (~6 s each, dominated by real git and `npm ci`);
a full run is estimated at 3.5-4 h. **Peak disk: not measured.** **Cleanup:** `.stryker-tmp/` is removed (checked
with `ls`). The sealed folders are created under it, so none should remain; the real `%TEMP%` still holds 93
`bw-*` entries newer than 10 hours (`bw-sealed-*`, `bw-repair-*`, ...) that were not attributed to this run and not
deleted. The unit and integration suites of other sessions also write there.

### Survivors, classified by pattern (not mutant by mutant)

236 survived (163 + 49 + 24), listed by `file:line` in `reports/mutation/mutants-part1.jsonl` and `-part2.jsonl`
(gitignored). I grouped them by what the mutated expression is; I did not prove each equivalent.

- **Diagnostic text, likely equivalent or low value (about 40%):** `stderr && stdout`, `` `exit ${code}` ``,
  `.split(/\r?\n/)[0]`, `""` for message strings (`mergeGit.ts:177,209,290,419,432,522`; `beadWorkspaces.ts:109`). No
  test reads the failure detail text of these paths.
- **Real gaps, merge-commit and remote handling:** `mergeGit.ts:516-517` (`parents <= 1`, `parents >= 1`: the
  revert-a-merge-commit boundary), `:501` (`remote get-url origin` success check and its args), `:193` (`localTip !== ''`
  ||`localHolds`, the branch-delete safety condition), `:247` (`leftover === undefined && !result.ok`), `:363-370`
  (`.git` existence check before removal).
- **Real gaps, worktree listing parse:** `beadWorkspaces.ts:132-137` (porcelain `worktree`/`branch` regexes and
  `?.[1].trim`), `:64` (line-split of a block), `:78` (`metadata.json` store check).
- **Possibly equivalent, retry/timing options:** `maxRetries`, `retryDelay`, `{ recursive, force }` option objects.

### Does this belong in the scheduled job?

Not as it stands. A full run is about 4 hours, needs memory beyond what this machine had free, and has twice
deleted the install it ran from. Before scheduling it: run it from a disposable copy of the worktree with its own
`node_modules` (not a symlink to a shared one), at concurrency 2, and find the `node_modules`-deleting mutant first
(bisect the four in-flight ids above). Cost then: ~4 h per run, weekly at most.

### Follow-up beads for the real gaps (not created)

- Test the revert of a merge commit at the 1-parent boundary (`mergeGit.ts:516-517`).
- Test branch-delete safety with an empty local tip (`mergeGit.ts:193`) and the missing-`origin` path (`:501`).
- Test worktree-list parsing with a detached HEAD and a path containing a trailing space (`beadWorkspaces.ts:132-137`).
- Finish the run: `verifyWorkspace.ts:131-end`, and find the mutant that deletes `node_modules`.

## Fifth run: every `vscode`-free module, `ignoreStatic` (bw-jztx.18, 2026-11-02)

The all-modules run that was stopped at 48 minutes in run 2 (estimated ~13 h left) finishes in under an hour once
static mutants are skipped. Command, from a detached worktree at local `main` `4baa28ac` (54 commits behind
`origin/main` at the time) with `node_modules` junctioned to the main checkout's:

```
node esbuild.js   # dist/build-identity.json; without it the dry run fails (see run 3's Config changes)
npx stryker run stryker.full.conf.js --ignoreStatic --concurrency 4
```

Wall time **55 min 32 s**; the dry run took 14 s per suite pass (run 2 measured 4 min 52 s with static mutants
instrumented). The junctioned `node_modules` survived: the unit configs install the process guard, unlike run 4's
integration setup. Report (gitignored, main checkout): `reports/mutation/full-2026-11-02.json` and `.log`.

| | Killed | Timeout | Survived | No coverage | Static (skipped) | Score | Covered score |
|---|---|---|---|---|---|---|---|
| All 129 modules | 18,324 | 113 | 5,684 | 4,721 | 870 | 63.9 % | 76.4 % |
| `src/dispatch` | 10,140 | 74 | 2,651 | 2,915 | | 64.7 % | 79.4 % |
| `src/views` | 6,179 | 37 | 2,380 | 1,454 | | 61.9 % | 72.3 % |
| `src/backend` | 1,377 | 2 | 398 | 244 | | 68.2 % | 77.6 % |
| `src/closeout` | 290 | 0 | 156 | 39 | | 59.8 % | 65.0 % |
| `src/settings` | 143 | 0 | 60 | 3 | | 69.4 % | 70.4 % |
| `src/metrics` | 164 | 0 | 38 | 43 | | 66.9 % | 81.2 % |

### Read this before any per-module number: the config's lists are stale (bw-jztx.17)

`stryker.full.conf.json`'s `spec` and `mutate` lists (since replaced, see the top of this page) were written by hand on 2026-10-28. On `origin/main`
`f410bbbf`, 79 of 223 `src/test/suite` test files are not in `spec`; some were left out on purpose (they do not
pass under plain mocha), but others were added since and import nothing from `vscode`. Ten `vscode`-free source
files added since are not mutated at all (e.g. `dispatch/autoRevert.ts`, `culprit.ts`, `shadowRuns.ts`,
`closeout/reason.ts`, `views/money.ts`). So a low score here can mean a missing test file, not a missing test:

- `reconciler.ts` scores 23.2 % here, but the full config has no `reconciler.test.js` (run 3 added it, with the R3b
  exclusion, to the dispatch config only), where it scores 64.8 %.
- `views/actionCatalogue.ts`: 445 no-coverage mutants; `actionCatalogue.test.ts` exists but is not `vscode`-free: it imports `views/dispatchTrees.ts`, which imports `vscode` (found by bw-jztx.17), so it cannot run here.
- `views/beadContext.ts` (18.4 %), `closeout/evidence.ts` (59.8 %), `conventions.ts` and `dependencyLayout.ts` also
  have `vscode`-free test files missing from `spec`.
- `mergeGit.ts`'s 1,020 no-coverage mutants are the integration tier's, measured by run 4.

### Low scores whose own tests all ran

Every `vscode`-free test file importing these modules was in `spec`, so these numbers are worth reading survivors
for (covered score, survivors): `views/decisionHtml.ts` 47.0 %, 229; `views/matrixModel.ts` 46.3 %, 73;
`views/minimapModel.ts` 50.5 %, 51; `views/rootCause.ts` 60.6 %, 63. `views/issuesListHtml.ts` (20.0 %, 56) is
mainly tested by `issuesList.test.ts`, which imports `vscode` and so cannot run here.

### Not a signal: tests that kill nothing

The report attributes each kill only to the first test that failed (Stryker stops a mutant at its first kill), so
the 1,122 tests with zero kills are mostly tests that some other test beat to it, not tests that assert nothing.
For that, use the assertion check in [testing.md](testing.md#every-test-asserts-something-bw-jztx2), not this report.

## Sixth run: the kit guards (bw-ckzb, 2026-11-03) — PARTIAL

`stryker.kit.conf.json` mutates the kit guards against the kit's own tests. Those tests are standalone scripts
(`kit/test/test-*.js`) or `node:test` files that drive the guard as a child process, so Stryker's mocha runner cannot
load them. `scripts/mutation/kit-spec.js` wraps each file in one mocha test (spawn `node <file>`, fail on a non-zero
exit) and passes the active mutant to the child through `__STRYKER_ACTIVE_MUTANT__`. Child-process coverage never
reaches the runner, so `coverageAnalysis` is `off`: every mutant runs every listed file, and Stryker stops at the first
failing one (list the fast file first). `BW_KIT_SPECS` (comma-separated, relative to the repo root) picks the files; the
target is `--mutate`. The three commands (`ignoreStatic` is off; the json report always lands in
`reports/mutation/kit.json`, so copy it before the next run):

```
npx stryker run stryker.kit.conf.json                      # merge-gate.js, default specs
BW_KIT_SPECS=kit/test/test-close-guard-invariants.js npx stryker run stryker.kit.conf.json --mutate kit/hooks/lib/close-decision.js
BW_KIT_SPECS=kit/test/test-close-guard-invariants.js,kit/test/test-close-guard.js npx stryker run stryker.kit.conf.json --mutate kit/hooks/bd-close-guard.js
```

**Scope, as decided with the human:** `bd-claim-guard.js` (1,482 lines) is not run here. Its invariants test alone takes
261 s and its other tests spawn the guard too, so a full run is days; the human asked for it to be split into parts that
each finish in 8 h or less, filed as new beads (listed below, not created). `bd-close-guard.js` was **stopped at 101 of 220
mutants** after 4 h 03 m when the system ran low on memory; the rest goes in a follow-up bead.

| File | Tests run | Mutants run | Killed | Survived | Score | Wall time |
|---|---|---|---:|---:|---:|---|
| `scripts/dispatch/merge-gate.js` | `merge-gate.test.js`, `merge-gate.invariants.test.js` | 402 of 402 | 304 | 98 | **75.6 %** | 28 m 49 s |
| `kit/hooks/lib/close-decision.js` | `test-close-guard-invariants.js` | 80 of 80 | 79 | 1 | **98.75 %** | 1 m 16 s |
| `kit/hooks/bd-close-guard.js` | `test-close-guard-invariants.js`, `test-close-guard.js` | **101 of 220** | 87 | 14 | 86.1 % of those run (**not** a file score) | 4 h 03 m, then stopped |

`close-decision.js` is the pure decision `bd-close-guard.js` calls; it is listed because the invariants test is the only
fast test that kills its mutants. The `bd-close-guard.js` figure is for mutant ids 0-104 in source order (lines 64-129);
the main `checkCloseCommand` flow from line 113 on is mostly unrun. The merge-gate dry run (2 tests) took 4 s, one pass of
`test-close-guard.js` takes 307 s, which is why that file's mutants dominate.

**Disk and cleanup.** `.stryker-tmp/` peaked at 296 MB (measured during the close-guard run; `kit/`, `scripts/` and
`docs/` copied, `node_modules` resolved by walking up). The merge-gate and close-decision runs removed it themselves
(`cleanTempDir: always`); the stopped close-guard run left it, and it was deleted by hand (`ls` confirms it is gone).
Reports and the per-mutant logs are in `reports/mutation/kit-*.json` and `kit-*.jsonl` (gitignored).

### Survivors, classified by reading (not proven mutant by mutant)

**`merge-gate.js`, real gaps in deny conditions (98 survivors in all):**

- `pushTouchesMain` `--all` / `--mirror` (`:136`, 4 survivors): the `||` can become `&&` and the check can be removed
  with no test failing. A `git push --all` or `--mirror` that should be denied is not pinned.
- `branchHasNoWorkBeyondMain` (`:174`, `:176`, `:179`): the guards for a missing worktree, a missing base ref and a
  dirty status can each be removed. These decide whether `bd close` of a bead with a branch is allowed, so they are
  deny conditions with no test.
- The command-matching regexes lose their `^` anchor (`:71`, `:193`, `:196`, `:200`) and the `bd close` / `bd-merge.js`
  / `git push` match survives. A command that merely mentions these (`echo bd close bw-x`) may match.
- `:239` `queueOnlyEnabled(process.env)` replaced by `true`, and `:246-248`, the process-level flow that writes the
  deny: nothing runs the script end to end, only the pure functions.
- `targetIds` argument parsing (`:56-66`): `FLAGS_WITH_VALUE` emptied or an `i++` turned into `i--` survives.

**`merge-gate.js`, equivalent or low value:** the version-stamp memo (`:45-47`), the text of the deny reasons (`:94-96`,
`:115`, `:120`, `:194`, `:198`), `catch {}` blocks that return the same fallback as the thrown path (`:81`, `:111`,
`:221`, `:235`), and `windowsHide` (`:148`).

**`close-decision.js`:** `:56` `facts.entries || []` becomes `["Stryker was here"]`. Equivalent: the invariants test
always passes `entries`.

**`bd-close-guard.js`, 14 survivors in the 101 run:**

- Real gaps: `:92-93` (`resolveIntegrationBranch`: `'master'` emptied, `branchExists` forced true), `:105` and
  `:108-109` (`isAncestor`'s catch: an unreadable git state must not deny, a status-1 answer must), `:117`
  (`checkWorkspace(cwd) !== 'workspace'` forced false, so the guard would check outside a workspace).
- Unclear, not read to the end: `:66-67` (`allow()` without `process.exit`: execution continues past the allow, which
  the follow-up must check).
- Equivalent or low value: `:101-102` (`stdio` and `windowsHide` options), `:129` (the `catch { continue }` for an unreadable bead).

### Follow-up beads (listed, not created)

1. **Pin `merge-gate.js`'s deny conditions:** `pushTouchesMain` with `--all` / `--mirror`, the three
   `branchHasNoWorkBeyondMain` guards, the anchored command regexes, and one test that runs the script end to end over
   stdin with `BW_QUEUE_ONLY=1`.
2. **Pin `bd-close-guard.js`'s integration-branch and ancestor logic** (`:92-93`, `:105-109`, `:117`).
3. **Finish `bd-close-guard.js`:** mutant ids 105-219 (about 5 h at 4 workers, memory permitting).
4. **`bd-claim-guard.js`, split into parts of 8 h or less each**, one bead per part, each mutating a line range
   (`--mutate kit/hooks/bd-claim-guard.js:<from>-<to>`) against its fast tests. The 261 s invariants test is the limit:
   at 4 workers about 55 mutants per hour if every mutant reaches it, so a part is at most ~400 mutants (a survivor
   runs it, a mutant killed by an earlier fast test does not). Get the mutant count first with `--dryRunOnly`, then cut
   the file at function boundaries. Add a faster claim-guard test for the deny conditions before running.
5. **`bd-claim.js`, `bd-merge.js`, `bd-session-release.js`** (named in the bead's description) are not run at all.

## Surviving mutants by file:line

All 277 surviving mutants, from run 2's `reports/mutation/mutation.json`. Lines are in the `.ts`
source at the branch's base commit. "Replacement" is what Stryker put in place of the original
code.

### src/dispatch/capacity.ts

| line | mutator | replacement | original |
|---|---|---|---|
| 65 | ConditionalExpression | `false` | `if (raw.trim() === '') {` |
| 65 | MethodExpression | `raw` | `if (raw.trim() === '') {` |
| 65 | StringLiteral | `"Stryker was here!"` | `if (raw.trim() === '') {` |
| 65 | BlockStatement | `{}` | `if (raw.trim() === '') {` |
| 74 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 74 | LogicalOperator | `row.type === 'cost-state' \|\| typeof row.total...` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 74 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 74 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 78 | ConditionalExpression | `false` | `if (last === undefined \|\| last.totalCostUSD === undefined) {` |
| 143 | ConditionalExpression | `false` | `if (!raw \|\| typeof raw.utilization !== 'number' \|\| typeof raw.r...` |
| 155 | ConditionalExpression | `false` | `if (!raw \|\| raw.rate_limits_available !== true \|\| !raw.rate_lim...` |
| 186 | ArrowFunction | `() => undefined` | `export async function probeCapacity(openQuery: () => CapacityQuery ...` |
| 190 | ConditionalExpression | `false` | `if (!q) {` |
| 190 | BlockStatement | `{}` | `if (!q) {` |
| 194 | StringLiteral | `""` | `setTimeout(() => reject(new Error('capacity probe timed out')), tim...` |
| 196 | ObjectLiteral | `{}` | `const raw = await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_...` |
| 196 | BooleanLiteral | `false` | `const raw = await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_...` |
| 198 | BlockStatement | `{}` | `} catch {` |
| 295 | BlockStatement | `{}` | `} catch {` |

### src/dispatch/conventions.ts

| line | mutator | replacement | original |
|---|---|---|---|
| 8 | StringLiteral | `""` | `export const DISPATCH_COMMAND = 'bw-dispatch';` |
| 17 | StringLiteral | `""` | `export const LABEL_HUMAN_ONLY = 'human-only';` |
| 18 | StringLiteral | `""` | `export const HUMAN_ONLY_REASON = 'human-only: work it with /bead';` |
| 28 | StringLiteral | `""` | `export const LABEL_HOLD = 'hold';` |
| 30 | StringLiteral | `""` | `export const META_HOLD_AT = 'hold_at';` |
| 33 | BlockStatement | `{}` | `export function isHeld(issue: { labels?: readonly string[] }): bool...` |
| 34 | LogicalOperator | `issue.labels && []` | `return (issue.labels ?? []).includes(LABEL_HOLD);` |
| 52 | StringLiteral | `""` | `export const LEGACY_LABEL_NEEDS_INPUT = 'dispatch-needs-input';` |
| 54 | StringLiteral | `""` | `export const LEGACY_LABEL_FAILED = 'dispatch-failed';` |
| 62 | StringLiteral | `""` | `export const LEGACY_LABEL_HUMAN = 'dispatch-human';` |
| 68 | StringLiteral | `""` | `export const LEGACY_LABEL_SUBMITTED = 'dispatch-submitted';` |
| 182 | Regex | `/^Customer value:\s*([\s\S]*)/` | `const CUSTOMER_VALUE_LABEL = /^Customer value:\s*([\s\S]*)$/;` |
| 182 | Regex | `/^Customer value:\S*([\s\S]*)$/` | `const CUSTOMER_VALUE_LABEL = /^Customer value:\s*([\s\S]*)$/;` |
| 182 | Regex | `/^Customer value:\s([\s\S]*)$/` | `const CUSTOMER_VALUE_LABEL = /^Customer value:\s*([\s\S]*)$/;` |
| 182 | Regex | `/Customer value:\s*([\s\S]*)$/` | `const CUSTOMER_VALUE_LABEL = /^Customer value:\s*([\s\S]*)$/;` |
| 186 | MethodExpression | `description ?? ''` | `const firstParagraph = (description ?? '').trim().split(/\n\s*\n/, ...` |
| 186 | StringLiteral | `"Stryker was here!"` | `const firstParagraph = (description ?? '').trim().split(/\n\s*\n/, ...` |
| 186 | Regex | `/\n\S*\n/` | `const firstParagraph = (description ?? '').trim().split(/\n\s*\n/, ...` |
| 187 | OptionalChaining | `CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim()...` | `const value = CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim())?.[1]...` |
| 187 | MethodExpression | `CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim()...` | `const value = CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim())?.[1]...` |
| 187 | MethodExpression | `firstParagraph` | `const value = CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim())?.[1]...` |
| 205 | StringLiteral | `""` | `export const SCOPE_ASK_HEADER = 'Scope';` |
| 206 | StringLiteral | `""` | `export const SCOPE_OPTION_ADD = 'Add to this bead';` |
| 207 | StringLiteral | `""` | `export const SCOPE_OPTION_DEFER = 'Defer to a new bead';` |
| 208 | StringLiteral | `""` | `export const SCOPE_OPTION_DROP = 'Drop';` |
| 257 | StringLiteral | `""` | `export const META_DISPATCH_STARTED_AT = 'dispatch_started_at';` |
| 264 | StringLiteral | `""` | `export const META_EXIT_CODE = 'dispatch_exit_code';` |
| 265 | StringLiteral | `""` | `export const META_SESSION_LOG = 'dispatch_session_log';` |
| 268 | StringLiteral | `""` | `export const META_HANDOFF_AT = 'handoff_at';` |
| 304 | StringLiteral | `""` | `export const META_FIRST_COMMIT_AT = 'first_commit_at';` |
| 307 | StringLiteral | `""` | `export const META_BRANCH_COMMIT_COUNT = 'branch_commit_count';` |
| 313 | StringLiteral | `""` | `export const META_MERGED_UNVERIFIED = 'merged_unverified';` |
| 319 | StringLiteral | `""` | `export const META_MERGE_FIX_COUNT = 'merge_fix_count';` |
| 326 | StringLiteral | `""` | `export const META_REVIEW_APPROVAL = 'review_approval';` |
| 329 | BlockStatement | `{}` | `export function approvedReviewCriteria(raw: unknown): number[] {` |
| 331 | ConditionalExpression | `true` | `if (typeof v === 'string') {` |
| 331 | ConditionalExpression | `false` | `if (typeof v === 'string') {` |
| 331 | EqualityOperator | `typeof v !== 'string'` | `if (typeof v === 'string') {` |
| 331 | StringLiteral | `""` | `if (typeof v === 'string') {` |
| 339 | ArrayDeclaration | `["Stryker was here"]` | `return Array.isArray(list) ? list.filter((n): n is number => Number...` |
| 345 | MethodExpression | `required` | `return required.filter((n) => !approved.has(n));` |
| 345 | ArrowFunction | `() => undefined` | `return required.filter((n) => !approved.has(n));` |
| 354 | StringLiteral | `""` | `export const META_VERIFY_OVERRIDE = 'verify_override';` |
| 406 | StringLiteral | `""` | `export const META_REVIEW_REJECTION = 'review_rejection';` |
| 414 | StringLiteral | `""` | `export const META_DX_RATING = 'dx_rating';` |
| 415 | StringLiteral | `""` | `export const META_DX_NOTE = 'dx_note';` |
| 427 | StringLiteral | `""` | `export const META_DISPATCH_WAIT_REASON = 'dispatch_wait_reason';` |
| 430 | StringLiteral | `""` | `export const WAIT_REASON_SESSIONS = 'sessions';` |
| 432 | StringLiteral | `""` | `export const WAIT_REASON_BLOCKED = 'blocked';` |
| 450 | ConditionalExpression | `false` | `return poolFromWaitReason(reason) === undefined ? undefined : reaso...` |
| 475 | StringLiteral | `""` | `export const META_PARKED_ON = 'parked_on';` |
| 484 | MethodExpression | `String(meta?.[META_DISPATCH_SESSION] ?? '')` | `const session = String(meta?.[META_DISPATCH_SESSION] ?? '').trim();` |
| 484 | OptionalChaining | `meta[META_DISPATCH_SESSION]` | `const session = String(meta?.[META_DISPATCH_SESSION] ?? '').trim();` |
| 485 | OptionalChaining | `meta[META_SLING]` | `if (meta?.[META_SLING] === undefined && session === '') {` |
| 488 | ConditionalExpression | `true` | `if (meta?.[META_SLING] !== undefined && session === '') {` |
| 488 | OptionalChaining | `meta[META_SLING]` | `if (meta?.[META_SLING] !== undefined && session === '') {` |
| 488 | LogicalOperator | `meta?.[META_SLING] !== undefined \|\| session =...` | `if (meta?.[META_SLING] !== undefined && session === '') {` |
| 488 | ConditionalExpression | `true` | `if (meta?.[META_SLING] !== undefined && session === '') {` |
| 488 | ConditionalExpression | `true` | `if (meta?.[META_SLING] !== undefined && session === '') {` |
| 491 | StringLiteral | ```` | `return `${id} records no resumable session (${META_DISPATCH_SESSION...` |
| 502 | Regex | `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/` | `const SLING_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;` |
| 502 | Regex | `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)Z$/` | `const SLING_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;` |
| 502 | Regex | `/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/` | `const SLING_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;` |
| 511 | StringLiteral | ```` | `throw new Error(`sling time is not a UTC ISO timestamp: ${rec.at}`);` |
| 516 | StringLiteral | ```` | `throw new Error(`sling rank must be a positive integer: ${rec.rank}`);` |
| 522 | StringLiteral | ```` | `throw new Error(`sling score component not encodable: ${name}=${val...` |
| 540 | Regex | `/^r(\d)$/` | `const rank = /^r(\d+)$/.exec(part);` |
| 540 | Regex | `/^r(\d+)/` | `const rank = /^r(\d+)$/.exec(part);` |
| 540 | Regex | `/r(\d+)$/` | `const rank = /^r(\d+)$/.exec(part);` |
| 541 | Regex | `/^([A-Za-z0-9_]+):(.+)/` | `const comp = /^([A-Za-z0-9_]+):(.+)$/.exec(part);` |
| 541 | Regex | `/([A-Za-z0-9_]+):(.+)$/` | `const comp = /^([A-Za-z0-9_]+):(.+)$/.exec(part);` |
| 542 | ConditionalExpression | `true` | `if (rank && rec.rank === undefined) {` |
| 544 | ConditionalExpression | `true` | `} else if (comp && Number.isFinite(Number(comp[2]))) {` |
| 544 | LogicalOperator | `comp \|\| Number.isFinite(Number(comp[2]))` | `} else if (comp && Number.isFinite(Number(comp[2]))) {` |

### src/dispatch/costTimeline.ts

| line | mutator | replacement | original |
|---|---|---|---|
| 116 | ConditionalExpression | `true` | `typeof raw.timestamp === 'string' &&` |
| 118 | ConditionalExpression | `true` | `raw.message !== null &&` |
| 119 | ConditionalExpression | `true` | `typeof raw.message.id === 'string' &&` |
| 120 | ConditionalExpression | `true` | `typeof raw.message.model === 'string' &&` |
| 121 | ConditionalExpression | `true` | `typeof raw.message.usage === 'object' &&` |
| 122 | ConditionalExpression | `true` | `raw.message.usage !== null` |
| 128 | ConditionalExpression | `true` | `if (typeof content === 'string') {` |
| 139 | OptionalChaining | `m.content` | `const blocks = Array.isArray(m?.content) ? (m?.content as Array<{ t...` |
| 140 | ConditionalExpression | `true` | `const block = blocks.find((b) => b.type === 'tool_result');` |
| 141 | ConditionalExpression | `false` | `return block === undefined ? undefined : toolResultContentText(bloc...` |
| 167 | ConditionalExpression | `true` | `write1h !== undefined \|\| write5m !== undefined` |
| 167 | LogicalOperator | `write1h !== undefined && write5m !== undefined` | `write1h !== undefined \|\| write5m !== undefined` |
| 167 | ConditionalExpression | `false` | `write1h !== undefined \|\| write5m !== undefined` |
| 167 | EqualityOperator | `write1h === undefined` | `write1h !== undefined \|\| write5m !== undefined` |
| 167 | ConditionalExpression | `false` | `write1h !== undefined \|\| write5m !== undefined` |
| 167 | EqualityOperator | `write5m === undefined` | `write1h !== undefined \|\| write5m !== undefined` |
| 168 | ArithmeticOperator | `(write1h ?? 0) / 1_000_000 * price.cacheWrite1h...` | `? ((write1h ?? 0) / 1_000_000) * price.cacheWrite1hPerMTok + ((writ...` |
| 168 | ArithmeticOperator | `(write5m ?? 0) / 1_000_000 / price.cacheWrite5m...` | `? ((write1h ?? 0) / 1_000_000) * price.cacheWrite1hPerMTok + ((writ...` |
| 168 | ArithmeticOperator | `(write5m ?? 0) * 1_000_000` | `? ((write1h ?? 0) / 1_000_000) * price.cacheWrite1hPerMTok + ((writ...` |
| 168 | LogicalOperator | `write5m && 0` | `? ((write1h ?? 0) / 1_000_000) * price.cacheWrite1hPerMTok + ((writ...` |
| 169 | ArithmeticOperator | `(usage.cache_creation_input_tokens ?? 0) / 1_00...` | `: ((usage.cache_creation_input_tokens ?? 0) / 1_000_000) * price.ca...` |
| 169 | ArithmeticOperator | `(usage.cache_creation_input_tokens ?? 0) * 1_00...` | `: ((usage.cache_creation_input_tokens ?? 0) / 1_000_000) * price.ca...` |
| 169 | LogicalOperator | `usage.cache_creation_input_tokens && 0` | `: ((usage.cache_creation_input_tokens ?? 0) / 1_000_000) * price.ca...` |
| 183 | ConditionalExpression | `false` | `if (line.trim() === '') {` |
| 183 | MethodExpression | `line` | `if (line.trim() === '') {` |
| 183 | StringLiteral | `"Stryker was here!"` | `if (line.trim() === '') {` |
| 183 | BlockStatement | `{}` | `if (line.trim() === '') {` |
| 197 | ConditionalExpression | `false` | `if (Number.isNaN(ts)) {` |
| 201 | ConditionalExpression | `true` | `} else if (raw.type === 'user' \|\| raw.type === 'cost-state') {` |
| 202 | ConditionalExpression | `true` | `const ts = raw.type === 'user' && typeof raw.timestamp === 'string'...` |
| 202 | LogicalOperator | `raw.type === 'user' \|\| typeof raw.timestamp =...` | `const ts = raw.type === 'user' && typeof raw.timestamp === 'string'...` |
| 202 | ConditionalExpression | `true` | `const ts = raw.type === 'user' && typeof raw.timestamp === 'string'...` |
| 202 | ConditionalExpression | `true` | `const ts = raw.type === 'user' && typeof raw.timestamp === 'string'...` |
| 203 | ConditionalExpression | `true` | `rows.push({ raw, ts: ts !== undefined && !Number.isNaN(ts) ? ts : -...` |
| 203 | LogicalOperator | `ts !== undefined \|\| !Number.isNaN(ts)` | `rows.push({ raw, ts: ts !== undefined && !Number.isNaN(ts) ? ts : -...` |
| 203 | ConditionalExpression | `true` | `rows.push({ raw, ts: ts !== undefined && !Number.isNaN(ts) ? ts : -...` |
| 203 | UnaryOperator | `+Infinity` | `rows.push({ raw, ts: ts !== undefined && !Number.isNaN(ts) ? ts : -...` |
| 208 | MethodExpression | `rows.filter(r => r.raw.type !== 'cost-state')` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 208 | ArrowFunction | `() => undefined` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 208 | ConditionalExpression | `true` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 208 | ConditionalExpression | `false` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 208 | LogicalOperator | `a.ts - b.ts && 0` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 208 | ArithmeticOperator | `a.ts + b.ts` | `const timed = rows.filter((r) => r.raw.type !== 'cost-state').sort(...` |
| 213 | ConditionalExpression | `true` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | ConditionalExpression | `true` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | LogicalOperator | `raw.type === 'assistant' \|\| typeof raw.uuid =...` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | ConditionalExpression | `true` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | LogicalOperator | `raw.type === 'assistant' && typeof raw.uuid ===...` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | ConditionalExpression | `true` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | ConditionalExpression | `true` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 213 | OptionalChaining | `raw.message.id` | `if (raw.type === 'assistant' && typeof raw.uuid === 'string' && typ...` |
| 222 | LogicalOperator | `raw.type === 'user' \|\| raw.toolUseResult !== ...` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | ConditionalExpression | `true` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | LogicalOperator | `raw.type === 'user' && raw.toolUseResult !== un...` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | ConditionalExpression | `true` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | ConditionalExpression | `true` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | ConditionalExpression | `true` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 222 | ConditionalExpression | `true` | `if (raw.type === 'user' && raw.toolUseResult !== undefined && typeo...` |
| 226 | ConditionalExpression | `true` | `if (groupId !== undefined && size !== undefined) {` |
| 226 | LogicalOperator | `groupId !== undefined \|\| size !== undefined` | `if (groupId !== undefined && size !== undefined) {` |
| 226 | ConditionalExpression | `true` | `if (groupId !== undefined && size !== undefined) {` |
| 226 | ConditionalExpression | `true` | `if (groupId !== undefined && size !== undefined) {` |
| 229 | ConditionalExpression | `true` | `if (useTs !== undefined) {` |
| 245 | ConditionalExpression | `true` | `if (open.startPrevTs !== undefined) {` |
| 283 | OptionalChaining | `raw.message.stop_reason` | `stopReason: raw.message?.stop_reason,` |
| 289 | OptionalChaining | `raw.message.stop_reason` | `open.stopReason = raw.message?.stop_reason ?? open.stopReason;` |
| 289 | LogicalOperator | `raw.message?.stop_reason && open.stopReason` | `open.stopReason = raw.message?.stop_reason ?? open.stopReason;` |
| 290 | ConditionalExpression | `true` | `if (open.toolName === undefined) {` |
| 291 | OptionalChaining | `raw.message.content` | `open.toolName = (raw.message?.content ?? []).find((b) => b.type ===...` |
| 291 | ConditionalExpression | `true` | `open.toolName = (raw.message?.content ?? []).find((b) => b.type ===...` |
| 299 | ConditionalExpression | `false` | `if (reportedTotalUsd === undefined \|\| timed.length === 0) {` |
| 324 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 324 | LogicalOperator | `row.type === 'cost-state' \|\| typeof row.total...` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 324 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |
| 324 | ConditionalExpression | `true` | `if (row.type === 'cost-state' && typeof row.totalCostUSD === 'numbe...` |

### src/dispatch/mergeBatch.ts

| line | mutator | replacement | original |
|---|---|---|---|
| 70 | MethodExpression | `v` | `const text = (v: unknown): string => (typeof v === 'string' ? v.tri...` |
| 70 | StringLiteral | `"Stryker was here!"` | `const text = (v: unknown): string => (typeof v === 'string' ? v.tri...` |
| 105 | ConditionalExpression | `false` | `if (landed.length === 0) {` |
| 108 | ConditionalExpression | `false` | `if (ctx.commands.length === 0) {` |
| 119 | ConditionalExpression | `true` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 119 | ConditionalExpression | `false` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 119 | EqualityOperator | `failed.length !== 0` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 119 | ArrowFunction | `() => undefined` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 119 | StringLiteral | ```` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 119 | StringLiteral | `""` | `detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.com...` |
| 121 | BlockStatement | `{}` | `} finally {` |
| 139 | ConditionalExpression | `false` | `if (candidates.length === 0) {` |
| 170 | MethodExpression | `issues.filter(i => i.status !== 'closed' && (i....` | `const queued = issues` |
| 171 | ConditionalExpression | `true` | `.filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(L...` |
| 171 | StringLiteral | `""` | `.filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(L...` |
| 172 | ArrowFunction | `() => undefined` | `.sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '...` |
| 172 | LogicalOperator | `b.updatedAt && '￿'` | `.sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '...` |
| 172 | StringLiteral | `""` | `.sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '...` |
| 178 | LogicalOperator | `issue.metadata && {}` | `const meta = issue.metadata ?? {};` |
| 180 | ConditionalExpression | `false` | `if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {` |
| 180 | LogicalOperator | `landedAlready !== '' \|\| (await git.isOnMain(l...` | `if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {` |
| 180 | ConditionalExpression | `true` | `if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {` |
| 180 | EqualityOperator | `landedAlready === ''` | `if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {` |
| 180 | StringLiteral | `"Stryker was here!"` | `if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {` |
| 185 | ConditionalExpression | `false` | `if (unapproved.length > 0) {` |
| 190 | ConditionalExpression | `false` | `if (!ws) {` |
| 190 | BlockStatement | `{}` | `if (!ws) {` |
| 191 | StringLiteral | ```` | `outcomes.push(await this.stuck(issue, `${id} records no git_worktre...` |
| 195 | ConditionalExpression | `false` | `if (!result.passed) {` |
| 199 | LogicalOperator | `text(meta.git_branch) && `bead/${id}`` | `const branch = text(meta.git_branch) \|\| `bead/${id}`;` |
| 201 | StringLiteral | ```` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 201 | ConditionalExpression | `true` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 201 | ConditionalExpression | `false` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 201 | EqualityOperator | `summary !== ''` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 201 | StringLiteral | `"Stryker was here!"` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 201 | StringLiteral | ```` | `candidates.push({ id, branch, message: `${issue.title} (${id})${sum...` |
| 207 | ConditionalExpression | `false` | `if (candidates.length === 0) {` |
| 207 | BlockStatement | `{}` | `if (candidates.length === 0) {` |
| 221 | LogicalOperator | `this.deps.timeoutMs && 10 * 60 * 1000` | `timeoutMs: this.deps.timeoutMs ?? 10 * 60 * 1000,` |
| 221 | ArithmeticOperator | `10 * 60 / 1000` | `timeoutMs: this.deps.timeoutMs ?? 10 * 60 * 1000,` |
| 221 | ArithmeticOperator | `10 / 60` | `timeoutMs: this.deps.timeoutMs ?? 10 * 60 * 1000,` |
| 227 | EqualityOperator | `landed.length >= 0` | `if (landed.length > 0) {` |
| 227 | ConditionalExpression | `true` | `if (landed.length > 0) {` |
| 229 | ConditionalExpression | `false` | `if (!land.ok) {` |
| 248 | OptionalChaining | `issue.metadata.git_worktree_path` | `const dir = text(issue.metadata?.git_worktree_path);` |
| 249 | ConditionalExpression | `true` | `if (dir !== '') {` |
| 249 | StringLiteral | `"Stryker was here!"` | `if (dir !== '') {` |
| 252 | LogicalOperator | `text(issue.metadata?.git_branch) && `bead/${iss...` | `await this.deps.git.removeBranch(text(issue.metadata?.git_branch) \...` |
| 252 | OptionalChaining | `issue.metadata.git_branch` | `await this.deps.git.removeBranch(text(issue.metadata?.git_branch) \...` |
| 258 | ConditionalExpression | `true` | `if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {` |
| 258 | ConditionalExpression | `false` | `if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {` |
| 258 | EqualityOperator | `text(issue.metadata?.[META_MERGED_COMMIT]) === ...` | `if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {` |
| 258 | OptionalChaining | `issue.metadata[META_MERGED_COMMIT]` | `if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {` |
| 261 | StringLiteral | ```` | `await backend.close(id, `Merged to main in ${commit} by the batch m...` |
| 269 | ConditionalExpression | `false` | `return { kind: 'merged', id, commit, ...(warning === undefined ? {}...` |

### src/dispatch/model/graph.ts

| line | mutator | replacement | original |
|---|---|---|---|
| 56 | MethodExpression | `[...issues]` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | ArrowFunction | `() => undefined` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | ConditionalExpression | `true` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | ConditionalExpression | `false` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | EqualityOperator | `a.id <= b.id` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | EqualityOperator | `a.id >= b.id` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | UnaryOperator | `+1` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | ConditionalExpression | `true` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | ConditionalExpression | `false` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | EqualityOperator | `a.id >= b.id` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 56 | EqualityOperator | `a.id <= b.id` | `for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id...` |
| 67 | ConditionalExpression | `true` | `if (d.type === BLOCKS && open.has(d.dependsOnId) && !mine.includes(...` |
| 73 | ArrowFunction | `() => undefined` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | LogicalOperator | `b.parent && b.dependencies.find(d => d.type ===...` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | ArrowFunction | `() => undefined` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | ConditionalExpression | `true` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | ConditionalExpression | `false` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | EqualityOperator | `d.type !== 'parent-child'` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 73 | StringLiteral | `""` | `const parentOf = (b: Issue): string \| undefined => b.parent ?? b.d...` |
| 77 | ConditionalExpression | `true` | `const parent = pid !== undefined ? open.get(pid) : undefined;` |
| 77 | ConditionalExpression | `false` | `const parent = pid !== undefined ? open.get(pid) : undefined;` |
| 77 | EqualityOperator | `pid === undefined` | `const parent = pid !== undefined ? open.get(pid) : undefined;` |
| 78 | ConditionalExpression | `false` | `if (parent && !seen.has(parent.id)) {` |
| 92 | ArrayDeclaration | `[]` | `const mine = effective(b, new Set([b.id]));` |
| 100 | ArrayDeclaration | `[]` | `const seen = new Set<string>([start]);` |
| 117 | ConditionalExpression | `false` | `if (known !== undefined) {` |
| 117 | BlockStatement | `{}` | `if (known !== undefined) {` |
| 128 | CallExpression | `;` | `visiting.delete(id);` |
| 129 | CallExpression | `;` | `waits.set(id, wait);` |
| 138 | ConditionalExpression | `false` | `if (known !== undefined) {` |
| 138 | BlockStatement | `{}` | `if (known !== undefined) {` |
| 142 | ConditionalExpression | `false` | `if (isHeld(id) \|\| mine.length === 0) {` |
| 142 | LogicalOperator | `isHeld(id) && mine.length === 0` | `if (isHeld(id) \|\| mine.length === 0) {` |
| 142 | ConditionalExpression | `false` | `if (isHeld(id) \|\| mine.length === 0) {` |
| 142 | BlockStatement | `{}` | `if (isHeld(id) \|\| mine.length === 0) {` |
| 143 | CallExpression | `;` | `depths.set(id, 0);` |
| 146 | EqualityOperator | `chain > DEPTH_GUARD` | `if (chain >= DEPTH_GUARD \|\| depthVisiting.has(id)) {` |
| 146 | ConditionalExpression | `false` | `if (chain >= DEPTH_GUARD \|\| depthVisiting.has(id)) {` |
| 146 | EqualityOperator | `chain < DEPTH_GUARD` | `if (chain >= DEPTH_GUARD \|\| depthVisiting.has(id)) {` |
| 146 | ConditionalExpression | `true` | `if (chain >= DEPTH_GUARD \|\| depthVisiting.has(id)) {` |
| 146 | LogicalOperator | `chain >= DEPTH_GUARD && depthVisiting.has(id)` | `if (chain >= DEPTH_GUARD \|\| depthVisiting.has(id)) {` |
| 149 | CallExpression | `;` | `depthVisiting.add(id);` |
| 152 | ArithmeticOperator | `chain - 1` | `d = Math.max(d, depthOf(dep, chain + 1));` |
| 154 | CallExpression | `;` | `depthVisiting.delete(id);` |
| 156 | CallExpression | `;` | `depths.set(id, result);` |
| 164 | ConditionalExpression | `false` | `if (known !== undefined) {` |
| 164 | BlockStatement | `{}` | `if (known !== undefined) {` |
| 175 | CallExpression | `;` | `stepsVisiting.delete(id);` |
| 176 | CallExpression | `;` | `steps.set(id, s);` |
| 205 | OptionalChaining | `open.get(id).issueType` | `epicWaits: mine.filter((id) => open.get(id)?.issueType === 'epic'),` |
| 228 | OptionalChaining | `before.get(closingId).unblocks` | `const reach = before.get(closingId)?.unblocks ?? [];` |
| 229 | ConditionalExpression | `false` | `if (reach.length === 0) {` |
| 229 | BlockStatement | `{}` | `if (reach.length === 0) {` |
| 240 | ConditionalExpression | `false` | `if (!a) {` |

