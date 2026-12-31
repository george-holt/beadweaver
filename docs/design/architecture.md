# Architecture

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/archive/product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g),
[v2 adoption](../decisions/archive/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)
· Source: [v2 §Architecture](source/technical-design-v2.md#architecture)

*(partly built: the extension skeleton ([package.json](../../package.json), [src/extension.ts](../../src/extension.ts)), the backend interface ([src/backend/types.ts](../../src/backend/types.ts)) and the `bd` adapter ([src/backend/bdBackend.ts](../../src/backend/bdBackend.ts)) exist, covering `list`, `show` and `ready` only. The Issues tree and Issues list views are built (see below). Lite launch, cap and takeover exist ([src/dispatch/launcher.ts](../../src/dispatch/launcher.ts)); verify is wired to session end (see conventions.md#verify); no stall or merge-watcher wiring beyond what is listed, no Gas City backend or pack exists.)*

Build/test tooling (bw-1vx.1): `tsc` typechecks, `esbuild` bundles the shipped `dist/extension.js`
(`vscode` external), and tests run as mocha (tdd UI) inside a real VS Code via
`@vscode/test-electron`, with a hand-rolled runner (no glob dependency). Gotcha recorded so it is
not rediscovered: `ELECTRON_RUN_AS_NODE=1`, set by VS Code's and Claude Code's own terminals, makes
the downloaded test host reject its own `--no-sandbox` flag; the runner deletes it from the
environment before launching.

## Shape

```
VS Code cockpit  (views, commands, webviews)
            │
            ▼
   Backend interface   ← views reach the bead store only through this
            │
   ┌────────┴───────────────────────┐
   ▼                                ▼
 Lite backend                     Gas City backend (later; WSL 2)
 bd CLI adapter (built, read-only)  supervisor API on 127.0.0.1:8372 + gc/bd CLIs
 + terminal sessions, cap,          + the dispatcher pack (pack/, this repo):
   eligibility, stall timer           formulas, orders, pools, exec scripts
   (not built)                        (not built)
```

Both backends read and write the same bead conventions ([conventions.md](conventions.md)). Which
backend runs new beads is a per-project choice the user makes (`beadweaver.backend`); a reachable
city only prompts a suggestion to switch, and each bead finishes on the backend that launched it
(its own `dispatch_backend` metadata; unreachable shows Runner offline) *(the setting, the
per-bead record and Runner offline are built, bw-hs8.6 -- see "Backend choice" in
[conventions.md](conventions.md#lifecycle); the suggestion's reachability probe is not yet wired
to a real city -- that needs a configured city address, a later bead;
[decision](../decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy),
superseding v2's auto-pick by reachability)*. A **Gas Town** backend *(not built, `bw-n4c`)* sits beside them: first the Gastown pack on Gas City (the
Gas City backend plus a pack-aware agent-naming layer, turn-key for pack users); a standalone-`gt` CLI adapter is
deferred ([decision](../decisions/archive/product.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-a-standalone-gt-adapter-is-deferred-2026-10-10-bw-vshv)). The interface today ([src/backend/types.ts](../../src/backend/types.ts)) is read-only
(`list`, `show`, `ready`); Lite v0 extends it with label/metadata writes and session control,
from evidence as each feature lands.

**The pack** — TOML, Markdown prompt templates and small shell or Node scripts — lives in this
repo under `pack/` *(not built)*; split out later only if needed. Project-local Claude Code hooks
for lite dispatch also live in this repo
([conventions.md](conventions.md#hooks-and-the-existing-claim-conventions)).

## Rules

- **Boundaries the code keeps (bw-tfcg).** The layers are `backend` ← `dispatch` ← `views`. Views
  import the dispatch domain model freely (`src/views` imports `src/dispatch` in 49 files, 122
  imports as of 2026-11-15, by design); what they do not do is reach the bead store or run processes
  themselves. Each rule names its enforcing test or is marked *(not enforced)*:
  - **Views never call `bd`.** They read and write through the backend interface (the snapshot
    source, below), so another work-tracking backend can be added without reworking them. Enforced
    by `src/test/suite/backend/bdBackendImportBoundary.test.ts`: nothing outside `src/backend`,
    `src/test`, `extension.ts` and `cli/bw.ts` imports `bdBackend.ts`.
  - **Views never spawn processes.** No non-test file under `src/views` imports `child_process` (or
    `node:child_process`), with no allowance: a view that needs git goes through a dispatch or backend module
    (`gitBranchDiff` lives in `dispatch/branchDiff.ts`, bw-whek). Enforced by
    `src/test/suite/viewSpawns.test.ts`, which has a planted-fixture case.
  - **`src/dispatch` never imports `src/views`.** Enforced by `src/test/suite/layering.test.ts`.
  - **`src/backend` never imports `src/views` or `src/dispatch`.** Enforced by
    `src/test/suite/layering.test.ts`. Shared pieces live in the lower layer and the higher one
    re-exports them (`views/sessionOutput.ts`, `views/planningModel.ts`, `dispatch/mainBranch.ts`).
    There are no known exceptions: bw-hsmx removed `dispatch` → `views/sessionOutput` and
    `views/planningModel`, and `backend` → `dispatch/mainBranch`, `cityBridge`, `conventions` and
    `installCommands`. A new edge that must point up is a design change, not an exception to add.
  - **`src/dispatch/lifecycle.ts` is the only writer of `dispatch-*` labels** (`src/backend/**`
    implements the writes it calls). Every other site changes a label through its `transition`,
    `transitionChanges`/`transitionInOneWrite` (a label change that must share one write with status
    and metadata), `undoTransition` or `dropDispatchLabels` (a bead leaving the lifecycle from an
    arbitrary label set). Enforced by `src/test/suite/lifecycleWriters.test.ts` (suite
    `lifecycle-writers`), which fails on a call to `addLabel`/`removeLabel`/`relabel`, or an
    `addLabels`/`removeLabels` change, naming a `dispatch-*` label outside those places. bw-bbjt moved
    the merge path onto it first and bw-aekv the rest
    ([decision](../decisions.md#dispatch-lifecycle-labels-are-written-only-through-srcdispatchlifecyclets-2026-11-15-bw-tfcg)).
- **The `bd` adapter drives the CLI with JSON output** (`bd ... --json`)
  rather than reading Beads' Dolt storage directly, so Beadweaver doesn't
  depend on storage internals.
- **The interface is designed from evidence.** Extend it for what a built feature needs, not
  ahead of it. v2 already maps Gas City's concepts; what Gas City exposes concretely (API routes,
  cancel and nudge, minimum bd version) is established before the Gas City backend is built.
  Read from upstream source, not yet called live: [spikes/gas-integration-surfaces.md](../spikes/gas-integration-surfaces.md)
  (bw-7hi) — cancel is `session/{id}/stop` (HTTP only) then `kill`, nudge is `session/{id}/messages`
  or `submit`, Gas City needs bd 1.0.4+, and standalone `gt` is a different surface from the Gastown pack.
- **Storage modes *(partly built, bw-srza, bw-qscg, bw-gmdc)*.** The `bd` adapter must work over
  embedded, local-service and remote-service Dolt. Built: `StorageProfile` detected from
  `.beads/metadata.json` + `config.yaml` without spawning bd, per-workspace spawn env, distinct
  error kinds ([storageProfile.ts](../../src/backend/storageProfile.ts) `detectStorageProfile`,
  `classifyBdFailure`), cross-folder collision warnings
  ([storageCollision.ts](../../src/backend/storageCollision.ts), wired at
  [extension.ts](../../src/extension.ts)) (see [The `bd` adapter](#the-bd-adapter)), and
  `ensureReady` ([storageProfile.ts](../../src/backend/storageProfile.ts), called from extension.ts) — a no-op except for a shared local server, which it starts via `bd dolt start`
  when down; nothing stops it on editor close, by design (decisions/archive/product.md#shared-server-lifecycle-ensureready-starts-a-down-server-nothing-stops-it-on-editor-close-2026-10-06-bw-gmdc).
  Not built: the snapshot read-path strategy (`snapshotAuthority`). Shape and evidence:
  [spikes/dolt-storage-modes.md](../spikes/dolt-storage-modes.md#q5-proposed-adapter-storage-mode-shape-not-built).
- **Protections have one owner each.** Which of global Claude hooks, project Claude config, the
  extension, bd config and the orchestrator owns a protection is fixed by the placement rule in
  [decisions/process.md](../decisions/archive/process.md#placement-rule-which-namespace-owns-which-protection-2026-10-07-bw-akka):
  declare in the repo, enforce where the actor cannot edit, detect where both are visible. Topology
  is never declared in global bd config; detectors ask `bd` for the effective value.
  Which protections move to the pack under Gas City: [Lite to Gas City or Gas
  Town](../decisions/archive/process.md#lite-to-gas-city-or-gas-town).
- **Controllers: the shape for pulling wiring out of `activate()` (bw-ugnd, first slice; epic
  bw-brap).** `activate()` in [extension.ts](../../src/extension.ts) holds shared mutable `let`s and the
  subscriptions that read and write them, so none of it can be tested without activating the extension.
  A slice moves one cluster of that state, with the subscriptions and timers that touch it, into a class
  that is the only owner of the state: its constructor takes every dependency as a function or port
  (backend, snapshot source, clock, timers, settings), it implements `dispose()`, and `activate()` only
  constructs it, registers it in `context.subscriptions` and passes it the late-bound pieces (`setQueue`).
  State changes the class makes go through `transition()`
  ([lifecycle.ts](../../src/dispatch/lifecycle.ts)), never a direct label write. Its test builds it on
  fakes (`FakeIssueBackend`, a fake interval timer, a clock object) with no VS Code and no extension.
  First instance: [`MergeQueueController`](../../src/dispatch/mergeQueueController.ts) owns the
  `Reconciler`, the merge queue it reaches, the offers set the dispatch store reads, the conflict-events
  cache and the store-change subscription that schedules the reconcile poll; its test is
  [mergeQueueController.test.ts](../../src/test/suite/dispatch/mergeQueueController.test.ts). The
  dispatch store is built before it, so `activate()` keeps one forward reference (`mergeController`)
  for the store's offers port. Later slices copy this shape, one cluster each.
- **The cockpit never waits on a process (bw-qmry).** The extension host is one thread shared by every
  extension, so a `spawnSync` / `execFileSync` stops the whole window until its child exits, and a git call
  that takes 40 ms idle takes seconds under dispatch load. Cockpit code runs git, `where claude` and the like
  through [`gitAsync.ts`](../../src/backend/gitAsync.ts) (`runText`, `runBuffer`, `gitText`), which never
  block. Converted: the tool-version poll (`readToolVersionGap`, five git calls side by side), the main-ref
  files behind the decision and close-out screens (`gitMainFiles`), main's kit config (`readMainKitConfig`),
  origin's URL (`refreshOriginUrl`, primed at activation and refreshed on the tool-version timer), the
  `claude` PATH search (`resolveClaudeExecutableAsync`) and `beadsTrackedAsync`.
  A screen draws synchronously from what an async step prepared: `MainFiles.ready()` reads main's tree
  listing in one `git ls-tree`, so `kind` / `files` are lookups, and `drawWithEvidence`
  ([evidencePaths.ts](../../src/views/evidencePaths.ts)) builds the page, fetches the temp copies of main's
  files the build asked for and could not get, and builds again. `gatherEvidenceFromMain` reads the spec
  pages ahead for `gatherEvidence`, which stays synchronous and starts no process.
  The exceptions, each with its reason, are the allow-list in
  [noSyncProcess.test.ts](../../src/test/suite/dispatch/noSyncProcess.test.ts), which fails the build on a
  synchronous process call under `src` that is not on it: `taskkill` of a bd process tree on shutdown
  (`bdProcess.ts`, `bdServe.ts`: no event loop left to await); the cold
  first read of origin before anything primed it, Stealth's exclude path and its `bd init`
  (`stealth.ts`: the user is setting up, once); and the synchronous read of a repo's project settings layer
  (`settingsLayers.ts`, bw-btnm).
  **Main and target branch lookups are async** (bw-ntkg): `resolveMainRefAsync`, `defaultBranchOfAsync` and
  `targetProblemAsync` ([mainBranch.ts](../../src/backend/mainBranch.ts)), and the git sides of the merge queue
  and verify look the branch up on first use, so building one starts no process. The one synchronous lookup
  left is `findMainRef`, for that settings read: it answers from the memo at any age (refreshing a stale one in
  the background) and waits on git only for a repo not yet resolved in this window.
  **The guard also follows `require()` from `src` into `kit/` and `scripts/`** (bw-ntkg), with a second list:
  those modules also run as hooks and command line tools, so each entry says why the host does not reach
  its synchronous call. What the host did reach there is async or starts no process: the shared run log and
  the test slot find the main checkout by reading the `.git` files, the host writes a skipped or stopped run
  with `appendUnmeasuredRun` (no tree, load or cpu record: there is no run to measure), and the Windows
  boundary launcher compiles with `buildLauncherAsync`.

## The `bd` adapter

- `BdBackend` takes a workspace root and an injectable runner (`BdRunner`), so
  parsing and error mapping are unit-tested without `bd` installed; `execBd` is
  the real runner.
- Errors are a typed `BackendError` with kind `bd-missing`, `no-workspace`,
  `command-failed` or `bad-output`, so views can show a specific message. bd's stderr is further
  mapped (`classifyBdFailure`, `src/backend/storageProfile.ts`) to `access-denied` (`Access denied`,
  Error 1045), `tls` (`x509`, `must use SSL/TLS`), `unreachable` (`Dolt server unreachable`,
  `i/o timeout`, refused), `database-not-found` (`database "x" not found on Dolt server`) and
  `identity-mismatch` (`PROJECT IDENTITY MISMATCH`); anything else stays `command-failed`. The
  patterns are bd 1.2.2's messages as the spike captured them, matched on the failure text only;
  **re-measured on bd 1.3.1 / dolt 2.4.0** (bw-qntb, `src/test/integration/bdVersionFacts.test.ts`:
  wrong password, missing database, blackholed host, stopped server and a second project on the same
  database each map to their kind through `BdBackend`). `tls` was not re-measured (needs a certificate).
- **Storage profile (bw-srza).** `detectStorageProfile(folder)` reads `metadata.json`
  (`dolt_mode`, `dolt_database`, `project_id`, `dolt_server_host/user`) and the top-level
  `dolt.shared-server: true` of `config.yaml` (flat or nested): not `server` -> `embedded`; `server` with a
  persisted `dolt_server_host` -> `remote-service` (bd 1.2.2 wrote no host for a managed per-repo
  server, checked with `bd init --server`; same on bd 1.3.1, bw-qntb); otherwise `local-service`, `shared` or `per-repo`. The
  port is never stored. A worktree's `root` is the main checkout, via the `.git` file's gitdir and
  its `commondir`. A missing or unparseable `metadata.json` yields `embedded` with no project id.
  `dolt_server_tls` is **UNVERIFIED** (not seen in any captured metadata; read only if present).
- **Store preflight (bw-chny).** The profile above is read from repo files only, but `bd` also honours
  `~/.beads/config.yaml` and `BEADS_*` variables, so the declared store can differ from the one bd
  serves (2026-10-06: a global `dolt.shared-server: true` over a repo declaring embedded). `checkStore`
  (`src/backend/storageProfile.ts`) runs `bd dolt show --json` (`embedded`, `shared_server`, `database`,
  `host`, `port`) and compares it with `detectStorageProfile`: mode, shared vs per-repo, database and
  a remote's host. A difference throws `BackendError` kind `store-mismatch`, with a message naming both
  stores and the fix. A failure whose text classifies as `table has unknown fields` throws
  `engine-too-old` (dolt older than the engine that wrote the store); pending schema migrations throw
  `migration-pending` (fix: `bd migrate schema`). It runs before every launch (`Launcher`'s `storeCheck`,
  refusal `store-unsafe`, nothing started) and once per root at activation (a warning). Unparseable
  output or an unclassified failure does not block. The `migration-pending` wording is **UNVERIFIED**:
  bd's real message was not captured, so the pattern is a guess until one is seen.
- **A missing database (bw-tcdq).** `checkStore` also throws `database-not-found`, with the recovery steps
  (`STORE_RECOVERY`, [runbook](../runbooks/bead-store-recovery.md)), when the database directory a local
  profile names (`databaseDir`: `.beads/embeddeddolt/<db>`, `.beads/dolt/<db>`, or
  `~/.beads/shared-server/dolt/<db>`) does not exist -- checked before any bd call -- or when `bd count`
  reads 0 while `.beads/issues.jsonl` still has rows. The second case is real: embedded bd 1.3.1 re-creates
  a removed database *empty* on its next call, exit 0, so after one bd command the directory exists again
  (`src/test/integration/storeMissing.test.ts`, a real scratch store). A server-mode `database "x" not
  found` from bd gets the same recovery text, and `messageFor` adds it to a read that fails that way. The
  kit's SessionStart hook says the same to sessions (`kit/POLICY.md`, "Bead store health").
  **Why:** 2026-10-19, the live database directory vanished and nothing said "missing, restore it" --
  sessions saw an ordinary bd error, the cockpit kept reading the stale export.
- **Spawn env is per workspace.** `BdRunner` takes a fourth `env` argument; `BdBackend` takes an
  optional `EnvProvider` resolved on every call, and `execBd` merges it over `process.env` for that
  spawn only. `workspaceEnv(folder, context.secrets)` supplies it: only a `remote-service`
  profile reads the password, from SecretStorage key `beadweaver.doltPassword:<main checkout root>`,
  and injects `BEADS_DOLT_PASSWORD` (plus `BEADS_DOLT_SERVER_TLS=true` when the profile says TLS).
  Nothing is exported to the extension host's own environment. The command
  `beadweaver.setDoltPassword` ("Beadweaver: Set Dolt Password", `setDoltPassword`) stores the password
  under that key from a password-mode input box (empty input clears it); the `access-denied` message names it.
- **No-workspace is detected by the `.beads/` directory, not by `bd`**: outside
  a workspace `bd list --json` exits 0 and prints `[]` (plus warnings on
  stderr), which is indistinguishable from an empty workspace. One of the two
  facts (against real `bd` 1.2.2) that shaped the adapter's first cut (bw-1vx.2); still true on
  bd 1.3.1 (bw-qntb).
- `bd show --json` returns an array; `show` unwraps the single element.
- `ready` passes `--exclude-type=epic`, the project's ready query for
  picking work. (It once also excluded `decision`; that type is retired, bw-vgab, [dispatch-views.md §4.5](dispatch-views.md#45-work-items-vs-containers-outcomes).)
- On Windows `bd` is an npm `.cmd` shim, which `execFile` cannot run without a
  shell, so `execBd` uses `shell: true` there. That is why `show` rejects ids
  outside `[A-Za-z0-9._-]`, and why cmd.exe's exit code 9009 maps to `bd-missing`.
  The other of the two founding facts (bw-1vx.2): `execFile('bd')` alone fails
  with ENOENT on Windows, so the shell plus the inert-id check is load-bearing,
  not a style choice.

- **Writes (bw-rmar, bd 1.2.2; the real-bd suites below pass on 1.3.1, bw-qntb)**: `addLabel`, `removeLabel`, `setMetadata`, `setStatus`, `close`
  (`bd label add|remove`, `bd update --set-metadata|--status`, `bd close`, all `--json`). Each
  resolves only when bd's own JSON response confirms the change, else `bad-output`; an empty `[]`
  response (bd exits 0 for an unknown id on `label add`) is `command-failed`.
  Free text (the close reason) goes to bd on **stdin** (`--reason-file -`; `BdRunner` takes an
  optional `stdin`), because the Windows shell would mangle quotes, `&` and `%` on the command
  line. Everything that is on the command line (ids, labels, metadata keys/values, statuses) is
  validated against an inert character set before bd runs. A metadata value outside `[A-Za-z0-9._:/@+-]`
  (the `verify` JSON record, bw-nwcg) is written to a temp file and passed as `--metadata @file`
  (bd merges it into the existing metadata and stores the string as a string); the file is removed after.
  Verified end to end against real bd by running the compiled adapter with `execBd`.
  **Typing rule (bw-rdcs.14):** `--set-metadata k=v` stores a value that parses as JSON (`0`, `12345678`, `1e5`,
  `true`) as a number or boolean, not a string, so the echo is `0`, not `"0"`. The adapter therefore sends such a value
  through the `--metadata @file` route (stays a string), and its read-back accepts a number or boolean echo by its
  string form while a string must still match exactly. Readers treat metadata scalars as text whatever bd stored
  (`retry.ts`). `src/test/suite/backend/bdBackendRealBd.test.ts` runs this against a real bd in a scratch workspace.
- **`create` goes through `bd create --graph <file>`, not the command line (bw-1vx.6).** `bd create`'s
  title has no `--body-file`/stdin alternative the way description/design/notes do, and measured
  directly: Node's `execFile(..., { shell: true })` on Windows does not safely quote array args for
  cmd.exe — a title containing `&` or `"` corrupted or split the command. `BdBackend.create` instead
  writes a JSON plan (`{"nodes":[{key, title, type, priority, description}]}`) to a temp file (cleaned
  up in a `finally`) and runs `--graph` against it, confirmed against `bw-demo` with `&`, `%`, `"` and
  a newline in both fields, read back unchanged. `bd create --graph` also exits non-zero even for a
  validation error, with the real reason only in its JSON stdout, not stderr, so `BdBackend` captures
  stdout on a runner rejection too and prefers that message over the generic exit-code mapping.

- **Free-text writes go through `bd edit`, not `bd update`, so no field's value is ever an arg
  (bw-yzwf.1).** `bd update` takes `--title`, `--acceptance` and `--notes` only on the command
  line -- no stdin/file route the way `--body-file -`/`--design-file -` give description and
  design -- and the Windows shell `execBd` goes through for the `.cmd` shim does not quote array
  args safely (bw-1vx.6), so no field's value can go on the command line at all, not even safely
  quoted (a design choice, not only a quoting-safety one: even a shell-free spawn would still put
  the text in every process listing). `updateText(id, field, value)` instead runs
  `bd edit <id> --<flag>`, which opens `$EDITOR` on a temp file holding the field's *current*
  value and saves back whatever is there when the editor exits -- pointed (via `env`, which
  `execFile` never re-parses) at a fixed, parameter-free helper script (`node <path>`) that
  overwrites that file with the real value instead of editing it, read from a second temp file
  named only by `BW_EDIT_SOURCE`, another env var. The value itself is therefore never in `args`
  or in `$EDITOR`'s own text, only in two temp files this call owns and removes in a `finally`.
  One gotcha found empirically: bd splits `$EDITOR` on whitespace with no quote-awareness, so the
  helper script's own path must not contain a space (accepted, as elsewhere in this single-developer
  Windows repo: the extension's own install path and the npm/VS Code conventions it runs under
  do not have one in practice). Confirmed against real bd (1.3.1): byte-identical round trip of
  shell metacharacters (`" & | ^ % ! < > ; $()` and backticks), a leading `--flag` line, CRLF and
  LF multi-line text, unicode/emoji and 10 kB text, for `description`, `acceptanceCriteria`,
  `design` and `notes`; the same for
  `title` except 10 kB (bd's own `title` column rejects it, "too large for column 'title'" --
  bd's limit, not this route's). A blank `title` is refused client-side before bd runs (bd also
  refuses it, "title cannot be empty", confirmed empirically). `bd edit`'s own success output is
  plain text even with `--json`, so `updateText` never parses it: it resolves only once a fresh
  `show` confirms the field holds exactly `value`. `src/test/contracts/textWrite.real.test.ts`
  (`BW_TEST_GREP=contract npm run test:integration`) runs the round trip against a real bd in a
  scratch workspace; `src/test/suite/backend/bdBackend.test.ts` (`BW_TEST_GREP=updateText npm test`)
  is the fake-runner unit coverage (args never carry the value, bad-output on a disagreeing
  read-back, command-failed for an unknown id or a blank title).

- **`setParent`, `addDependency`, `removeDependency` (bw-yzwf.6, bd 1.3.1) resolve on a fresh
  `show`, not the write's own echo.** `bd update --parent`'s echo never carries the new `parent`
  at all, and `bd dep add`/`remove`'s echo confirms the edge but not the issue's full dependency
  list, so each of the three re-reads the issue with `show` to confirm (`jsonError`, alongside
  `createError`, surfaces bd's own `{error}` JSON on stdout verbatim — no prefix — for the cycle
  and duplicate-type refusals `bd dep add` gives that way; `bd` allows at most one dependency type
  per ordered `(id, dependsOnId)` pair, so `removeDependency` takes no type). Clearing a parent is
  `--parent=` (one token), never a bare empty `''` argv entry: the Windows shell runner drops an
  empty command-line argument, which silently shifted `--json` into `--parent`'s value and failed
  with "issue --json not found". `bd show --json`'s `dependencies` nest the full target issue
  (`id`/`dependency_type`), unlike `bd list --json`'s flat edge records (`depends_on_id`/`type`)
  for the same edge; `toIssue` accepts either shape, since `show`'s is what the read-back above
  parses. The self-parent/self-dependency case is refused in `IssueActions`, before bd ever sees it.

- **`list` is not truncated at 50 (bw-anju, bd 1.2.2).** `bd list --help` says
  "default 50", but on a synthetic 5000-issue workspace `bd list --json` with no
  flags returned all 4468 non-closed issues; `--limit 50` returned 50, `--limit 0`
  4468. The adapter therefore passes no `--limit`. Closed issues are hidden by
  default (`--all` adds them: 4964 returned; 36 of the 5000 imported were
  missing from that count, cause not investigated). Re-check if a bd upgrade
  changes this. **Re-checked on bd 1.3.1** (bw-qntb): 60 issues, `bd list --json` and
  `BdBackend.list()` both return 60; the 5000-issue counts above were not re-run.
- **List cost at ~5000 issues (bd 1.2.2, Windows):** `bd list --json` takes
  ~0.8-0.9 s (919/811/834 ms) and emits ~4.6 MB of JSON (issues with ~500-char
  descriptions). The adapter's `list()` itself was not timed. Cache or page the
  tree view only if real workspaces approach this size; none do today.

## Issues tree view (bw-1vx.3)

`src/views/issuesTree.ts` (removed with the Issues pane by bw-nzzt.3; see [dispatch-views.md](dispatch-views.md)), registered as view
`beadweaver.issues` in an activity-bar container ([package.json](../../package.json)) and
wired in [src/extension.ts](../../src/extension.ts). It imports only the backend *types*; the
`BdBackend` is constructed in `extension.ts`, the composition root.

- Status groups from `list()` (non-closed issues; `bd list` hides closed by default), ordered
  in_progress, open, blocked, hooked, deferred, pinned, closed, then unknown statuses;
  issues by priority then id. Empty groups are omitted.
- Refresh: the title-bar command `beadweaver.refreshIssues`, and the watcher and shared read
  described under "One shared read" below (debounced; ignores the file-system footprint of its own
  reads). Rationale and the measured facts: [decisions/product.md](../decisions/archive/product.md#issues-tree-view-refresh-by-watching-beads-ignoring-our-own-reads-2026-10-02-bw-1vx3).
  Why the self-footprint matters (bw-1vx.3): `bd list`/`bd ready` themselves rewrite dolt `noms`
  files under `.beads/embeddeddolt/**` on every read, so a watcher that did not ignore its own
  reads would refresh forever; no single file signals every write either (`bd create`/`bd update`
  touch `.beads/last-touched`, but a `bd close` was seen touching only `interactions.jsonl`), so
  the watch covers `.beads/**` broadly instead.
- Shows the first workspace folder only, or the project `beadweaver.repository.path` points at ([below](#sidebar-strip-first-run-walkthrough-and-repositorypath-bw-bhmc11)). Errors (`no-workspace`, `bd-missing`, failures) and an
  empty workspace render as a message row.

## One shared read (bw-bhmc.1)

[src/dispatch/snapshot.ts](../../src/dispatch/snapshot.ts) `SnapshotSource` is the only thing that
reads the bead store for display. The All Issues and Active Beads trees, Issues list, Inbox, the Dispatch panel, bead
tabs and the stall monitor pull from it; none spawns `bd` itself. [extension.ts](../../src/extension.ts)
hands them `snapshotBackend(source, backend)`, an `IssueBackend` whose `list`/`ready`/`show` are
answered from the snapshot, so the views still reach the bead store only through the backend interface.

- **Read interface:** `SnapshotReader` (`list`, `ready`). It is a `SnapshotFileReader` when bd keeps an
  export fresh (below), the `BdBackend` (spawned `bd list --json`) otherwise; swapping it touches no
  consumer.
- **One read per change:** single-flight with exactly one trailing read for requests that arrive
  during a read. Output is hashed; consumers are told (`onDidChange`) only when it differs, so an
  unchanged read re-renders nothing. `ready` is read lazily, once per snapshot, only when the ranked
  queue (Start Next, the Dispatch panel) asks.
- **Triggers:** the watcher ([beadsWatch.ts](../../src/dispatch/beadsWatch.ts)) on `.beads/*` and
  `.beads/embeddeddolt/**` (not `.beads/**`, so `.beads/worktrees/` events are never delivered), the
  refresh command, a write through `snapshotBackend` (refreshes before resolving), and a 60 s safety
  poll that replaces the stall monitor's own `list`. Events are deferred, never dropped (bw-kyww): one
  during a read becomes the one trailing read; one inside the 1.5 s quiet window after a read (probably
  that read's own footprint, as with a spawned bd) becomes one confirming read when the window ends. A
  confirming read that finds nothing new does not schedule another, which is what stops a spawned read
  from re-triggering itself. A trailing read caused only by file events is such a confirming read too, so
  events during a confirming read that found nothing new (its own footprint) end the loop (bw-qrwj).
  The store's own `bd comments`/`count`/`config` reads touch `.beads/embeddeddolt/**` too, outside any
  of the source's windows; those events are deferred the same way (never filtered by path: `bd comments
  add` and `bd label add` touch only Dolt's files, measured on bd 1.3.1), and their confirming read
  finds nothing new, so the store starts no refresh (bw-nave). A read served from the export file
  (`lastSource === 'snapshot'`) leaves no footprint, so it never counts as "confirmed nothing": an event
  after it is another process's export and is read, not dropped (bw-vxgp). Each `SnapshotFileReader`
  read logs `snapshot read: source=<kind> mtime=<iso> size=<n>` to the Beadweaver output, so a stale row
  can be traced to the source that served it.
- **The hash is over open and closed beads together, by id** (bw-nave): the file path splits them and
  the spawned `bd list --all` does not, so the same store read through either path is not a change.
  Hashing the two lists separately made every switch between paths (a stale export, the first read)
  fire `onDidChange` and a store refresh. Overlapping store refreshes share one `bd comments` read per
  id ([store.ts](../../src/dispatch/store.ts) `commentsOnce`).
- **Comments are read on a signal, not a poll, and closed beads once per export** (bw-szyr.3): every
  bead row carries `comment_count` (`Issue.commentCount`), and the store runs `bd comments <id>` for a
  running, retrying, verifying or merging bead only when that count moved, plus one fallback read a
  minute (`EVENT_FALLBACK_MS`) for the high-frequency events that live in local files and change no
  count. The 5 s timer still re-derives, so a question reaches Needs You within 5 s and ages tick, but
  it spawns nothing. `bd serve` has no comments read route (bd 1.3.1: `GET /issues/<id>/comments` is
  404, the capability list has `issues.addComment` only), so the count is the signal and the CLI the
  reader. `SnapshotFileReader` keeps the parsed export while its mtime and size are unchanged, and
  hands out the same closed-bead array, whose JSON the snapshot hash then keeps (`closedParts`).
- **Comments of many beads come from one `bd export`** (bw-pytc, `IssueBackend.storeCommentsByBead`): each
  process start blocks the extension host, so a read covering every recent bead never starts one per bead. It
  returns store comments only, not the local event log.
- **A `bd serve` that lost its database is replaced** (bw-rzdq, [bdServe.ts](../../src/backend/bdServe.ts),
  `beadweaver.lite.useBdServe`): after the Dolt server restarts on another port, a serve started before it answers
  503 `db_unavailable` for good, its db-proxy still pointing at the old port, and no new serve starts while that proxy
  lives. Every call then spawns `bd` (about 250 ms each), and every screen slows together. When the workspace's serve
  says 503 while the per-call CLI reads the store, Beadweaver stops the serve and its proxy, even ones another window
  started, and starts a fresh one. If the CLI cannot read either, nothing is stopped. A proxy is stopped only when the
  process its record names listens on the recorded port. A serve that is down is retried at most once per cooldown
  (30 s), since a start attempt blocks the host. Finding the serve's process needs `netstat` (Windows) or `lsof`
  (elsewhere); without it nothing is stopped and the CLI is used.
- **Not on the snapshot:** launch, takeover and verify read and write through a fresh `BdBackend`,
  because they act on the result. `bd list` hides closed beads, so `show` of a bead the snapshot
  lacks falls back to `bd show`.
- **Stalled set:** a change in it is not a change in the beads, so the monitor calls `notify()`,
  which redraws every surface from the cached snapshot without a read.

### Reading the export snapshot (bw-kyww)

[src/backend/snapshotFile.ts](../../src/backend/snapshotFile.ts) `SnapshotFileReader` serves `list` and
`ready` from `.beads/<export.path>` (default `issues.jsonl`), which bd rewrites after each write when
`export.auto` is on, at file-read cost (~1 ms) instead of a ~400 ms `bd` spawn. Reasoning and
measurements: [decisions/product.md](../decisions/archive/product.md#snapshot-file-reads-with-a-spawned-bd-fallback-2026-10-05-bw-kyww).

- **Used only when `export.auto` is on** (`readExportConfig`, learned once per folder at activation).
  Otherwise an old manual export could be trusted. `bd config set` writes the tracked
  `.beads/config.yaml`, so the extension never enables it silently: a one-time prompt, and the command
  `beadweaver.enableSnapshotReads` (`enableExport`: `export.auto true`, `export.interval 1s` — the default
  60 s throttle leaves the file behind every write inside the window).
- **Falls back to the spawned `bd`** when the file is missing; older than our own last write (the export
  is throttled; `notingWrites` wraps the backend every writer uses, so any write marks the file
  stale until bd re-exports); has a row that is not an issue with id, title and status, or is not
  JSON; or, for `ready`, a `blocks`/`conditional-blocks`/`waits-for` edge points outside the file.
  The source of each read is `lastSource`.
- **Same shape as `bd list`:** closed rows are dropped (`bd list` omits them); `parent` is the
  `parent-child` edge's target (the export has no `parent` field). `ready` is derived: open, not an epic,
  every blocker closed, where blockers are `blocks` and `conditional-blocks` targets directly,
  and for `waits-for`, every `parent-child` child of the target (bd's own semantics: "waits for all of A's
  children", not A itself — [upstream dependency docs](https://beads.gascity.com/core-concepts/dependencies)).
  Checked equal to `bd ready` (then `--exclude-type=epic,decision`) on this repo's store (14 = 14) for `blocks`-only
  data (bw-kyww); `waits-for`/`conditional-blocks` are unit-tested against the documented unblocking rule
  (`src/test/suite/backend/snapshotFile.test.ts`, bw-hhfj) but **not** checked against a live `bd ready` on
  a store using them — this repo's shared Dolt server was unreachable throughout bw-hhfj's verification
  (`bd doctor`: "database not found"; `bd bootstrap`: "table has unknown fields" schema skew), so no store
  with those edge types could be queried live. Residual risk: if bd's actual unblocking rule for
  `conditional-blocks` differs from "closed" (e.g. gated on a specific close reason rather than any close),
  this would diverge from `bd ready` silently.
- **Remote Dolt service:** another client's write does not touch the local file, so the reader forces a
  spawned read every 30 s (`reconcileEveryMs`). A write by another process in embedded or local-service
  mode is seen when bd re-exports (within `export.interval`) — derived from the code (`load()` only
  compares the file's mtime to our own last write; any externally-triggered re-export makes it look fresh),
  not from an observed run. Exercising the 30 s reconcile against a real remote Dolt service (rather than
  bw-gwze's loopback simulation) was not attempted in bw-hhfj for the same reason: this environment's
  shared Dolt server was itself down, so even a local round-trip could not be driven, let alone a second,
  genuinely remote server.
- **Not on the file:** `show` (comment bodies are not in the export; closed beads are), and every write.

## Issues list in an editor tab (bw-1vx.8)

[src/views/issuesListPanel.ts](../../src/views/issuesListPanel.ts) opens a webview panel in an
editor group (command `beadweaver.openIssuesList`, also the first button in the Issues view
title bar). [src/views/issuesListHtml.ts](../../src/views/issuesListHtml.ts) renders a table
(ID, Title, Status, Pri, Type, Assignee, Updated) with every issue field HTML-escaped and a
nonce-only CSP; clicking a header sorts, again reverses, and the sort survives re-renders via
the webview's saved state. Default order matches the tree. One panel per window: opening
again focuses it.

It pulls from the shared `SnapshotSource` and re-renders on its `onDidChange`, so it shares the
refresh button, the `.beads` watcher and the own-read quiet window (reading `bd` directly would
re-trigger the watcher in a loop). No row
click action yet; clicking an Issues *tree* item selects it but does not open the bead panel
(below) — that stays an explicit `beadweaver.openBead`, from the item's context menu or the
Dispatch inspector's Open bead button (bw-cuzr).

Session-Manager-style features (bw-1vx.9), modelled on Claude Code's Session Manager list:

- A status dot per row, and a compact relative age ("now", "5m", "3h", "2d", "3w", "2mo", "1y")
  in the Updated column, refreshed every 30 s without re-reading `bd`.
- A toolbar: a search box (every word must match id or title), an **Active** toggle
  (in_progress, blocked, hooked) and a checkbox per status present. Filters and sort live in the
  webview's saved state, so a refresh re-render restores them.
- An **Agent** badge on a non-closed bead whose `metadata.claude_session_id` is set (the
  `bd-claim.js` stamp; `bd list --json` emits `metadata` and `labels` when set, bd 1.2.2).
  **This means "claimed by a Claude session", not "that session is alive"**: a session that
  died without releasing leaves the badge on. The tooltip carries the session id.
- The pure logic (`relativeAge`, `isActiveStatus`, `rowVisible`,
  [src/views/issuesListModel.ts](../../src/views/issuesListModel.ts)) is unit-tested and injected,
  as source, into the webview script, so the page runs the code the tests run.

User-defined groups are `bw-1vx.10`.

## Bead panel (bw-1vx.5)

`beadweaver.openBead <id>` (hidden from the palette; it needs an id) opens it — from an item's
context menu in the All Issues and Active Beads trees, or
from the Dispatch panel's inspector; a plain click only selects (bw-cuzr).
[src/views/beadPanel.ts](../../src/views/beadPanel.ts) opens one editor tab per bead
(a second open focuses it), reads it with `backend.show(id)` and re-reads on the provider's
`onDidChangeTreeData`. [src/views/beadPanelHtml.ts](../../src/views/beadPanelHtml.ts) renders a
page (CSP `default-src 'none'`, every value through `esc`; its one nonce-tagged script is the Ctrl+wheel zoom and posts nothing to the host): status line, dispatch
label and other labels, description, acceptance criteria, notes, parent and dependencies, the
**handoff** (outcome, summary, question, handoff text, an **Awaiting your review** table for any
`[review]` criteria with their `ac_evidence` review pointer (bw-dwhr; same rule as Merge…'s
[review] section, [conventions.md](conventions.md#merge-verbs-bw-rdcs10)), per-criterion
`ac_evidence` met / not met beside the criterion text, `tests_touched`), **verify** and remaining
metadata (a legacy `metadata.footprint` is just another row; there is no footprint section).
Historical, not current behaviour: `bw-ctfp` had defined that field as a JSON array of repo-relative
globs, checked by a dependency-free overlap test, with "any overlap refuses the launch" — superseded
days later when `bw-mafk` shelved footprints and file-contention checks entirely (no bead in this repo
ever carried one). The format is dormant, kept only as backlog in case footprints are revived.
[src/views/beadPanelModel.ts](../../src/views/beadPanelModel.ts) holds the pure parsing; a bead
with no handoff or verify data shows "No … recorded" lines, and malformed handoff JSON
is shown as a problem line rather than thrown. This is also what *Merge…* shows (bw-dwhr): it no
longer builds a separate review document, it opens/focuses this same panel.

- **Verify results:** `metadata.verify` ([conventions.md](conventions.md#verify)) is parsed as
  `{passed, reason, at}` and shown as a line ("Verify: passed (<at>)" or "Verify: FAILED(<at>):
  <reason>"); a value that is not that shape is shown as recorded, and no value shows "No verify
  results recorded". The key name is a placeholder the verify bead should confirm or rename
  (`META_VERIFY`, now sourced from `dispatch/conventions.ts`).

## Views icon strip and entry points (bw-bjxn, bw-ztnw)

Built: the top row of the *Dispatch* sidebar view (`beadweaver.dispatchStrip`, [strip.tsx](../../webview/dispatch/strip.tsx)),
a horizontal strip of **icon buttons**, one per panel (Dispatch, Slot Planner, Planning, Issues List), each
running its `beadweaver.open*` command; the full name is the hover text (`title`) and the accessible name
(`aria-label`). They are native `<button>`s coloured
only with `--vscode-button-secondary*` variables, so they follow the theme (light, dark, high contrast), take
keyboard focus (visible `--vscode-focusBorder` ring) and wrap if the sidebar is narrow. The page posts
`{type:'open', command}` and the host ([dispatchStrip.ts](../../src/views/dispatchStrip.ts)) runs it only if it is a
`VIEW_ENTRIES` command. A first attempt used `viewsWelcome` link buttons, but those stack full-width and cannot be
icons with hover text. `VIEW_ENTRIES` ([viewsTree.ts](../../src/views/viewsTree.ts)) stays the single list the test checks.
**Why not its own section (bw-zatx):** the buttons were first a separate *Views* webview view, but VS Code holds a view
body at least about 120px tall and an extension cannot size a view to its content, so one 40px row took 120px of sidebar. The same commands are in the overflow (`...`) menu of every
Beadweaver view: one `view/title` entry each with `when: view =~ /^beadweaver\./`, group `views@N`
(outside `navigation`), so a view added later inherits them.

**Rule: every view needs a sidebar entry point.** A panel opened only from the palette or from one
view's title bar is not discoverable. A new `beadweaver.open*` command (other than `openBead`, which
takes an id) must be added to `VIEW_ENTRIES`, to the Dispatch view's row (which renders from it) and to the overflow menus.
[viewsTree.test.ts](../../src/test/suite/views/viewsTree.test.ts) reads package.json and fails when a
contributed open command is missing from any of them. A retired view drops out with its command.

## Shipped files a session needs (bw-rdcs.16)

The extension is the only thing guaranteed present when a bead of another repo is dispatched, so anything a
session must *run* ships inside it and is referenced by absolute path, not installed into the repo: today
`scripts/dispatch/handoff.js` (un-ignored in `.vscodeignore`; resolved by `shippedHandoffScript` in
`src/extension.ts`, passed by `Launcher`). Only the slash-command *text* is installed into a workspace
(`src/dispatch/installCommands.ts`). Detail: [conventions.md, Launch](conventions.md#launch-and-takeover).

**The path names no version (bw-czub).** The extension directory is `beadweaver.beadweaver-<version>/` and an update
deletes the old one, under sessions that may live for days. So `shippedHandoffScript` stages the scripts and the
libraries they `require` (`MIRRORED_DIRS` in `src/dispatch/stableScripts.ts`) into
`<globalStorage>/dispatch-scripts/` on each call, overwriting in place, and hands sessions that path. If nothing can
be staged or found, `Launcher` refuses the launch (fresh, queue start, relaunch, enqueue) with the named reason
`handoff-script-missing` and its recovery, before claiming the bead; a `sessionCommand` override is exempt.

## Beadweaver sends nothing over the network (bw-egej.3)

The listing says Beadweaver itself sends nothing. `scripts/check-shipped-network.js` (`npm run check:network`) checks it:
it reads every file the package ships (the `!` lines of `.vscodeignore`: `dist/` including the webview bundles, `plugin/`,
the shipped `scripts/` and `kit/` files, `.claude/commands/`, `resources/`, `schemas/`, `media/`) and fails when one gains
a URL whose host is outside `ALLOWED_HOSTS` (loopback, XML namespace and license identifiers), a call of the global
`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon`, a load of `https`, `tls`, `dgram`, `http2` or `dns`,
or `curl`/`wget`/`Invoke-WebRequest` in a shipped script or command. It runs at the end of `npm run compile` and before
`vsce package`; the test with an outside-call fixture is `scripts/check-shipped-network.test.js`.

Scan on 2026-12-06 (bw-egej.3): none found in Beadweaver's own shipped code. The only network modules it loads are `http`
and `net`, for loopback: `bd serve` on `127.0.0.1` (`src/backend/bdServe.ts`), the Gas City supervisor on `127.0.0.1`
(`src/backend/cityStore.ts`), and the local pipes of the permission broker and agent sling
(`src/dispatch/permissionBroker.ts`, `src/dispatch/agentSling.ts`). The `fetch(` in the bundle is `EvidenceSource.fetch`,
a method that reads local files (`src/views/evidencePaths.ts`).

The vendored Claude Agent SDK (`vendor/`, `scripts/vendor-sdk/run.js`) is scanned and listed apart and never fails the
check: it does call the network (`fetch`, `https`, `WebSocket`; hosts such as `api.anthropic.com`), and that traffic goes
to Anthropic as the user's own Claude Code, which is how the listing names it. **Limit:** the check reads text, so a host
built at run time is not seen; it is a guard against a later change adding a call, not a proof.

## The Windows launcher (bw-dhns.5, not wired into dispatch)

`scripts/launcher/confine.cs` runs a command that Windows lets write only inside the folders it is given:

```
confine.exe [--write <dir>]... [--protect <file>]... [--env <NAME=value>]... [--path <dir>]... -- <program> [args...]
confine.exe --plan <file> -- <program> [args...]      # the options above, one per line
confine.exe --close <dir>...
```

- It ships as source. `buildLauncher(outDir)` (`scripts/launcher/build.js`) compiles it with the `csc.exe` Windows
  includes; `outDir` must be a folder no confined command may write.
- The command and its children run at Low integrity. Each `--write` folder is labelled Low, after granting the user full
  control where the label is otherwise refused (a second drive). `--protect` keeps a file in such a folder from being
  changed, renamed or deleted.
- The command gets the launcher's standard handles, environment and current folder, and its exit code is handed back.
  The launcher's own failures are exit 250 with `confine: <reason>` on stderr, and nothing is started.
- A folder or file reached through a junction or symlink is refused: a command can replace a folder it may write with a
  junction, and the next launch would open its target.
- A folder stays open to **every** Low process until `--close`, which Beadweaver runs when a session ends
  ([clean-install.md 3.2](clean-install.md#32-the-os-boundary-on-windows-bw-dhns6)).

**Why** Low integrity, and what it does not stop (other Low folders, anything through a server):
[the spike](../spikes/windows-confinement/README.md). Which folders a session gets:
[clean-install.md 3.2](clean-install.md#32-the-os-boundary-on-windows-bw-dhns6).

## Open questions

- Which `bd` version is the minimum supported, and how is it detected?
- ~~How do views learn about outside changes?~~ Answered for the Issues tree: watch
  `.beads/**`; see above. Other views reuse the same provider mechanism.
- ~~One backend instance per workspace folder, or per `.beads/` workspace?~~ Answered by
  `beadweaver.repository.path` (bw-bhmc.11): one backend, for the one `.beads` the first workspace
  folder's setting names (or that folder's own). Multi-root with a backend per folder is still not built.

## Attention inbox (bw-dzsp; retired bw-aujf)

First built, in `src/views/inbox*`, as a five-category editor tab (`beadweaver.openInbox`,
`InboxPanel`): needs input, failed, ready to merge, stalled and merged-but-unverified. bw-aujf
folded every category into `model.needsYou` ([dispatch.ts](../../src/dispatch/model/dispatch.ts)) —
stalled and merged-unverified were the last two still missing from it (`needsYouModel.ts`,
`NeedsYouTreeProvider`, see [dispatch-views.md §4.1](dispatch-views.md)) — and retired the tab:
`beadweaver.openInbox`, `InboxPanel`, `inboxModel.ts` and `inboxHtml.ts` are gone.
`answerQuestion` (`inboxAnswer.ts`) stayed until bw-eptd.7 removed it with the one-answer box
(`textAnswerPanel.ts`): a question is now answered in the bead's own session, through Show Session. Its note writer survives as
`recordHumanNote` ([humanNotes.ts](../../src/dispatch/humanNotes.ts)), which appends to the bead's **notes** through
`IssueBackend.appendNotes` (`bd note <id> --stdin --json`; text on stdin, and `bd note` emits a bare JSON object, unlike
`bd update`'s array) and reads the bead back to confirm; *Merge…*'s Reject uses it. `gitBranchDiff`
(now `dispatch/branchDiff.ts`, bw-whek), used by `beadweaver.diffBead` (which the Dispatch panel's "Open
diff" action now runs directly, with the bead's id, instead of opening the retired tab). Keys are
in [conventions.md](conventions.md#inbox-inputs). See [conventions.md](conventions.md#resume-and-connect-bw-rdcs8) for Show Session.
## Active Beads and All Issues trees (bw-bhmc.4, bw-nzzt.2/.3; first built as the Queue tab, bw-1vx.4)

Built: the *Queue* and *Sessions* trees (bw-bhmc.4) are **retired** (bw-nzzt.2); the sidebar's bead trees are
`beadweaver.activeBeads` (*Active Beads*) and `beadweaver.epics` (*All Issues*, with a *No epic* node), declared
in `package.json` `contributes.views`, over the shared
`DispatchStore` ([src/dispatch/store.ts](../../src/dispatch/store.ts)). The store holds the
`DispatchModel` ([dispatch.ts](../../src/dispatch/model/dispatch.ts)) and the selected bead, and
re-derives on a snapshot change, a session change or a settings change. The trees
(`ActiveBeadsTreeProvider` and `EpicsTreeProvider` in [src/views/dispatchTrees.ts](../../src/views/dispatchTrees.ts)) read nodes from the pure
[dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts); they never call `bd`.

- **Active Beads** has three flat groups, *Working*, *Needs You* and *Done* (bw-hbeg), over the model's states;
  [dispatch-views.md](dispatch-views.md) §4.12 has the mapping. Beads that are only ready or gated live in
  **All Issues**.
- **The model's `queue`** (the ready beads in rank order) no longer has a tree; it feeds Start Next Eligible Bead and the
  Dispatch panel. The rank rules
  are the model's: epic order first by default (`beadweaver.ranking.epicMode`), then **effective
  priority**, **unblock count** (more first), **age** (older first), id
  ([decision bw-1vx.4](../decisions/archive/product.md#queue-ranks-on-graph-inputs-from-blocks-edges-age-from-created_at-2026-10-04-bw-1vx4)).
  Why a bead with no blocker of its own can still be missing (bw-mmvr): real `bd ready` omits a bead
  whose open *parent* has an open `blocks` blocker, an undocumented bd semantic found against bd 1.3.1
  on the `bw-demo` seed. `computeGraph`'s own eligibility must match that, or the model offers a bead
  the launcher then refuses: effective blockers are a bead's own open `blocks` blockers plus its open
  parent's, transitively (cycle-guarded).
- **Commands**, each usable from the palette with no webview open (a ranked QuickPick over the model's
  candidates, or the tree item's own bead): Start Next Eligible Bead (`startNext`), Start Bead…
  (`launchBead`), Start & Show (`startSessionBead`, bw-eptd.6: Take Over and Hand Back to System are gone), Relaunch… (`relaunchBead`),
  Set Aside… (`setAsideBead`), Show Session (`showSessionBead`, bw-eptd.7: Answer Questions…, Send Back… and Connect to Session…
  are gone), Verify Now (`verifyNowBead`), Show Bead… (`showBead`), Refresh (`refreshDispatch`). The UI verb is Start
  (bw-syyh; code and metadata keep "sling", [conventions.md](conventions.md#ui-verb-start-code-term-sling-bw-syyh)). All writes go through `DispatchActions`
  ([actions.ts](../../src/dispatch/actions.ts)).
- **Start** passes the bead's position in the queue as the sling record's `rank`. The score breakdown
  is not recorded: the model has no score until user value judgments exist (bw-1wr.13; v2's advisors phase was dropped, [decision](../decisions.md#v2s-advisors-are-dropped-the-human-judges-value-per-epic-execution-order-work-runs-measurement-first-2026-10-31-bw-ccep)).
- **Relaunch** is `Launcher.relaunch`: a new `/bw-dispatch` session for a session-lost bead
  (`dispatch-running`, no live terminal; it already holds its slot). It opens in the bead's
  `git_worktree_path` and writes no new sling record. A waiting bead is not relaunched: **Show Session**
  (`Launcher.showSession`) brings its own session forward, or resumes it in its terminal; see
  [conventions.md](conventions.md#resume-and-connect-bw-rdcs8).
- **Hand back and Take over are gone** (bw-rdcs.9, bw-eptd.6): *Set aside…* makes the user choose later (`bd defer`) or never wanted (closed as won't do); see
  [conventions.md](conventions.md#ownership-verbs-start--show-stop-set-aside-bw-rdcs9-bw-vbvr-bw-eptd6).

The Queue editor tab (`beadweaver.openQueue`, `QueuePanel`, `renderQueue`) and `buildQueue` are
retired. *(not built)*: the "show more" paging past 50 rows (dispatch-views.md R5) and a score.

## Sidebar strip, first-run walkthrough and `repository.path` (bw-bhmc.11)

**Strip.** A `WebviewView` (`beadweaver.dispatchStrip`, ~110 px) is the first view of the Beadweaver
container: [dispatchStrip.ts](../../src/views/dispatchStrip.ts) hosts it,
`webview/dispatch/strip.tsx` draws it (own esbuild entry, `dist/webview/strip.*`). It shows the shared
7-state bar, "n running · n need the user · n ready", the Window and Week capacity meters (bw-hjrn.16; they left
the status bar, which now reads `$(pulse) n need the user`) and no buttons — current detail in
[dispatch-views.md](dispatch-views.md) ("Sidebar strip"). The model is
`buildStripView` ([dispatchStripModel.ts](../../src/views/dispatchStripModel.ts)), built from
`buildDispatchView`, so its bar, slots and meters are the panel's own and cannot disagree. The strip starts
nothing (bw-zqwg): a bead starts from its own context menu in the bead trees (`launchBead`,
`startSessionBead`). It opens nothing (bw-qenv): `beadweaver.openDispatch` is in the view title bar of every
Beadweaver view and the Command Palette, so the strip's own Open button was redundant.

**Walkthrough.** `beadweaver.firstRun` (package.json `walkthroughs`, text in `media/walkthrough/`):
three steps (bw-zdaz): set up this repository (opens the setup page, `beadweaver.chooseSetup`, ticks on
`onContext:beadweaver.modeChosen`), open Dispatch, start a bead from its context menu. The walkthrough never asks a
setting itself; the setup page asks the bead store, the mode and the target branch. It opens once, on first activation
(`globalState` key `beadweaver.firstRunShown`, set before the open command runs;
[firstRunWalkthrough.ts](../../src/views/firstRunWalkthrough.ts), bw-thax.5), never in the test host, and is always reachable from
*Welcome: Open Walkthrough…*.

**`beadweaver.repository.path`** (resource scope) names a `.beads` folder, absolute or relative to the
workspace folder; empty means the first workspace folder itself. `resolveBeadsRoot`
([repositoryPath.ts](../../src/backend/repositoryPath.ts)) turns it into the directory bd runs in. Every
surface reaches the store through `beadsFolder()` in extension.ts, which applies it, so bd, the
snapshot file, the watcher, git, terminals and the collision check all read that one folder. A change
to the setting rebinds them like a workspace-folder change. *Beadweaver: Select Bead Repository…*
(`beadweaver.selectRepository`) asks for a project directory or `.beads` folder, refuses one with no
`.beads`, and saves the setting for the workspace folder.

## Dispatch panel (bw-bhmc.7)

Built: `Beadweaver: Open Dispatch` (`beadweaver.openDispatch`, in the title bar of every Beadweaver view)
opens one editor tab, [dispatchPanel.ts](../../src/views/dispatchPanel.ts), over the shared
`DispatchStore`. Like the trees it never calls `bd`: the pure
[dispatchPanelModel.ts](../../src/views/dispatchPanelModel.ts) turns the `DispatchModel` and the selected
bead into a `DispatchView`, and the host posts all of it on every store change. The page is Preact
([webview/dispatch/index.tsx](../../webview/dispatch/index.tsx)), bundled by a second esbuild entry to
`dist/webview/dispatch.{js,css}`; `npm run compile` also typechecks it (`webview/tsconfig.json`).

- **Top:** the ledger row (bw-vczt.4), which replaced the original dispatch bar, slot strip and held strip: one
  proportional 7-state bar (Needs you, System working, Queued, Yours, Ready, Blocked, Needs planning), each segment
  a word and a number ([dispatch-views.md](dispatch-views.md) "Ledger row"), then the headline and the gated
  breakdown (no criteria · gate label). The panel opens on the *Now* tab (§4.13).
- **Body:** epics (rank number and a thin orange, purple or neutral stripe; never state colour), the beads
  grouped Eligible (ranked), In flight, Gated, Blocked and deferred. The selected row expands in place
  (bw-pqcq; the graph shows the same as a popover beside the card, without the buttons): type/epic, priority
  with inheritance, the gate strip (deps, label, criteria), the reason, the unblock path (Start now, In
  flight, Gated, Also blocked), and the action that names the fix, then Open details, which opens the bead tab. Fixes by state: In session → Stop, View output and Show Session (Attach is gone, bw-eptd.6); Session lost →
  Relaunch, View output, Show Session, Set aside…; every Waiting-on-you reason → the five verbs from `VERB_TABLE`, Show Session, Verify now, Merge,
  Set aside…, Hold (bw-eptd.7), plus Open handoff and View decision… on a failure and Merge… and Open diff on Ready to merge
  (Answer questions…, Send back… and Connect… are gone); Yours (legacy) → Set aside…; eligible → Start, Start & show; gated → Write acceptance criteria or
  Resolve: *label*; blocked → Open *blocker*.
- **Width:** one column, the centre, on every tab; there is no epic column (bw-qsau; see
  [dispatch-views.md's "Proposed sidebar grouping"](dispatch-views.md#proposed-sidebar-grouping)).
- **Trust:** the host acts on a bead id only if it is in the model it last posted, and on an action only if
  the selected bead's column offered it. Selection is `DispatchStore.selectedBeadId`, so the trees and the
  panel select each other's beads. See the
  [decision](../decisions/archive/product.md#dispatch-panel-preact-one-posted-model-ids-checked-against-it-2026-10-05-bw-bhmc7).
- **Epic map (bw-bhmc.10; removed, bw-fxgb: the tab, `view.epicMap` and the epic filter no longer exist).** A **Dispatch | Epic map** tab above the centre. `view.epicMap` (`EpicCard[]`) is built in
  `dispatchPanelModel.ts` from the model; the page only draws it and filters with `filterEpicCards`. Cross-epic
  edges are the model's unmet `blocks` edges between open beads of two different open epics. A card click
  focused the epic and showed it in the Graph (epic focus itself was removed, bw-dmsk).
- **Centre:** a **Beads | Graph** toggle (page-local, kept with `getState`/`setState`). Graph is the bead graph
  below.
- **Slot planner (bw-bhmc.9, own view since bw-ywxu):** `webview/dispatch/planner.tsx`, rendered by its own page
  (`webview/planner/index.tsx`, bundle `planner.js`) in `PlannerPanel` (`src/views/plannerPanel.ts`), an editor tab opened by
  `beadweaver.openPlanner`; it shares the `DispatchStore` and `buildDispatchView` with the Dispatch panel, which no longer
  renders it and whose ledger Start… posts `openPlanner`. `view.planner` carries the
  top 18 of the queue (or the whole suggested batch if longer) and the batch, which is `model.batch`: the top
  of the queue, one per free slot. The page keeps only the user's edit; `editBatch` (`dispatchPanelModel.ts`,
  pure) derives the shown batch from the view, in rank order and capped at the free slots, dropping beads
  that are no longer candidates. Start N posts `slingBatch {ids}`; the host runs `beadweaver.startBatch`
  only if every id is a posted candidate, each appears once and there are no more than the free slots.
  `DispatchActions.slingBatch` awaits each `sling` in turn (so the launcher's serialization and re-checks
  apply to each) and returns one result per bead; a refusal or a throw is that bead's result and the batch
  goes on. The command shows a warning per refusal and a summary. Under the table (bw-1wr.10), **When this
  batch lands** lists `batchLands(view, batch)`: `batchOpens` (`graph.ts`) over each candidate's posted
  `opens`, i.e. the union of the batch members' OPENS minus the batch, re-derived on every edit (a waiter
  held only by two members together is in neither OPENS, so it is not listed). **Your queue is the release
  valve** lists `view.planner.valve`: the held cards ranked by their OPENS count ("frees N", the bead panel's
  figure), ties in the held cards' order. A slot card, held card, table row or either list's entry posts
  `planSelect`: the host selects and reveals the bead; the graph keeps showing every epic (the epic focus this used to set was removed, bw-dmsk). No file-overlap
  checks (footprints are shelved).
- *(not built)*: epic map (.10), sidebar strip (.11); Open diff opens the inbox, the only place the diff flow lives.

## Bead graph (bw-bhmc.8)

Built, in the Dispatch panel's centre column; it replaces the standalone Graph tab (`beadweaver.openGraph`,
`src/views/graph*`, bw-mewp), which is gone. [dispatchGraphModel.ts](../../src/views/dispatchGraphModel.ts) is
pure: `buildGraphView(model, epicId, selectedId)` is posted inside the `DispatchView` as `graph`, and
`layoutGraph(graph, width, showDone)` places it for the width the page measures (a `ResizeObserver`); `showDone`
is page-local state, not posted (§bw-1wr.7). The page is [webview/dispatch/graph.tsx](../../webview/dispatch/graph.tsx).

- **Tiers** are the model's own `DispatchItem.tier` (§4.3), top to bottom BLOCKED 2+ (3), BLOCKED 1 (2),
  READY (1), IN FLIGHT (0), so the graph cannot disagree with the bar. A tier with no bead is not drawn.
  The epic is the capstone pill (title and the first line of its description; there are no outcomes), and
  the in-flight tier ends with a **done** tile (the epic's closed work items).
- **Tiles** are 132 x 84, wrapped to as many per row as fit the width. State is a caption as well as a
  colour: `ELIGIBLE · #rank`, `● IN SESSION`, `◌ SESSION LOST` (and the other held states), `NO CRITERIA` or the
  gate label (`NEEDS DESIGN`), `BLOCKED`. A **badge** counts the open beads a tile directly waits on.
  A blocker in another epic is drawn as a dashed `OUTSIDE · EPIC` tile: the epic's direct ones, and any on
  the selected bead's path.
- **Edges** are vertical béziers from the top of a blocker to the bottom of the bead it blocks (blockers sit
  below), dashed when the two beads belong to different epics.
- **Unblock path.** Selecting a bead (the same `select` as everywhere) highlights, in the idle yellow, exactly
  its transitive unfinished blockers and the edges between them; closed beads are not on it.
- **Downstream chain (bw-1wr.6).** The same selection also highlights, in purple, the selected bead's
  transitive open dependents — what finishing it opens up — via `GraphView.downstream` and the tile/edge
  `onDownstream` flags. `dispatchGraphModel.ts`'s `downstreamOf` is the reverse of the unblock path's
  `pathOf`: it walks the reverse `unmet` adjacency from the selected bead, cycle-safe via the same
  seen-set approach, and is empty when nothing waits on the selection or no bead is selected.
- **Critical path (bw-1wr.6).** A **Critical path** toggle by the capstone (off by default; it never
  changes layout, only which edges and tiles carry the `critical` class) draws the epic's longest chain
  of unfinished `blocks` edges, in orange, as the thick line towards the capstone. `GraphView.criticalPath`
  holds it as an ordered list of ids, computed once per `buildGraphView` call (independent of selection)
  by `longestChain`: a depth-first walk over the epic's edges (including any outside blockers drawn for
  it) that never revisits a node already on the current walk, so a dependency cycle cannot hang it and
  never produces a chain with a repeated id. Ties (equally long chains) resolve to the lexicographically
  smallest chain, since nodes are scanned in id order and a strictly-greater length is required to
  replace the current best. Real epics are small (§13: the largest is 18 beads), so this does not
  memoize.
- **No epic.** (Epic focus no longer exists, bw-dmsk: this section and Show done below describe the single-epic view, which is not built.) In that view the graph is the beads that belong to none, grouped by type and paged
  `NO_EPIC_PAGE` (24) at a time with Show more; the selected bead and its path are always shown. No edges are drawn
  there, and there is no critical path (`criticalPath` is always empty in this scope). The largest real
  store has 101 such beads ([dispatch-views.md §12](dispatch-views.md)). *(not built)*: keyboard
  navigation of tiles, pan/zoom, closed beads.
  there. The largest real store has 101 such beads ([dispatch-views.md §12](dispatch-views.md)).
- **Show done (bw-1wr.7).** A checkbox beside the capstone, shown only when the epic has closed work
  items; page-local, defaults off. Off: the in-flight tier ends with the single `done` summary tile, exactly as
  before. On: `DispatchModel.closedItems` (every closed work item's own `blocks` deps, open or closed) feeds
  `GraphTier.doneTiles`, one real `state: 'closed'` tile per closed bead, with the `blocks` edges between two
  closed tiles drawn the same as any other edge; `onPath` is always false on a done tile, so a closed bead
  never joins the unblock-path highlight. Edges from a closed bead to an open one it satisfied are not drawn
  (that data is not kept once the dependency is met); a follow-up can add it if it turns out to matter.
- **Keyboard (bw-1wr.7).** Every tile is a `<button>` (Tab order, Enter/Space already native). The epic tree
  additionally runs a roving tabindex: arrow keys move which tile has it via `neighborTile(layout, id, dir)`
  (pure: nearest tile in the same row for left/right, nearest row above/below then closest by x for up/down),
  Escape blurs back to the page. The ARIA label (and the tooltip) is `state, id, title`.
- **Pan/zoom/Fit (bw-1wr.7).** The epic tree sits in a fixed-height viewport; a `Camera { scale, x, y }`
  (`fitCamera`, `scrollTileIntoView` in `dispatchGraphModel.ts`, pure) drives a CSS transform on the tree
  underneath. Plain wheel zooms at the pointer (Ctrl+wheel stays the page-wide zoom, [zoom.ts](../../src/views/zoom.ts));
  dragging the background pans; a **Fit** button and every epic/content/viewport-size change call `fitCamera`
  to shrink the tree to the viewport (never enlarging past 1x); selecting a tile calls `scrollTileIntoView` so
  it is always visible after a selection, wherever the camera was.
