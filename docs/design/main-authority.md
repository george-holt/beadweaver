# Where `main` lives: a local integration ref the queue owns *(built, epic bw-mjzh)*

Status: built by epic bw-mjzh (children .1 to .10). It reverses step 2 of the merge queue
([conventions.md, Merge queue](conventions.md#merge-queue-bw-rdcs6)) and the decisions behind it. The three
decision entries it needed are written (§8, bw-cquk) and reconciled with what was built (bw-mjzh.10). The budget metric
`git.network_calls_per_minute_idle` (§9) is the standing control: scripts/metrics/gitNetwork.js reads the network git
calls the extension host records (src/metrics/gitNetwork.ts).

**`main` in this page means the repo's default branch**, whatever it is called (`main`, `master`, or another name); it is never a literal requirement
on the user's repo. §4.12 says how it is found.

## 1. Principle

**What has landed is a local fact, owned by the merge queue, in a ref nothing ever checks out.** Origin's
`main` is a mirror of that ref: the queue pushes to it after every land and consults it only when a push is
refused or on a slow clock. The user's own checkout of `main` is theirs; the queue never moves it and never
reads it.

Three consequences follow, and each is a rule:

1. No read of "is this on main" touches the network. Every consumer answers it from the local ref.
2. No store change, poll tick or view refresh may start a `git fetch` or `git ls-remote`. Network git happens on
   its own clock or inside a land, never as a side effect of reading state.
3. A user working directly on `main` and pushing to it by hand is a supported, ordinary situation, not a
   misuse. Small projects do this and Beadweaver has to work there.
4. Nothing rebases. A bead branch's history is append-only; it catches up with main by merging main in, and
   verify tests the merge that would land, not a rewritten branch (§4.8).
5. How a bead appears on main, one squash commit or a merge commit, is a per-project setting, and every part of
   the pipeline other than the commit step itself is blind to it (§4.9).

## 2. The problem, with the evidence

### 2.1 How origin became the authority

Origin was never chosen as the source of truth. It became it through three fixes to one underlying condition:
the user's working tree has `main` checked out and dirty, and git cannot fast-forward a checked-out branch past
uncommitted changes.

| step | what happened | fix | bead |
|---|---|---|---|
| 1 | the queue pushed, then its `merge --ff-only` of local `main` was refused by the dirty checkout; the land was reported failed | a refused fast-forward is a warning, not a failure | bw-upxw |
| 2 | local `main` now lagged origin; squashing onto it made every later push non-fast-forward | fetch origin and squash onto `FETCH_HEAD`, never local `main` | bw-dath |
| 3 | after a push, a check against local `main` read the bead's own commit as "not on main" | every reachability check fetches origin first | bw-vwgq.1 |
| 4 | new bead branches were cut from the lagging local `main` | cut from a fresh fetch of origin | bw-vftd |

Each fix was correct in isolation. Their sum is that "main" means "whatever origin says", and every reader of
that fact has to fetch to answer it ([mergeGit.ts:171](../../src/dispatch/mergeGit.ts#L171) `freshMainRef`,
called by `isOnMain`, `branchMergedTip`, `removeBranch`, `findCommitsByMessage`, `mainSha` and `branchStats`).
`merged_commit` is written "as soon as the push succeeds" and "must then be reachable from a freshly fetched
`origin/main`" ([conventions.md step 3](conventions.md#merge-queue-bw-rdcs6)).

### 2.2 What that costs, measured 2026-11-01/02 in this repo

- The reconciler runs a pass on every store change ([extension.ts:879](../../src/extension.ts#L879)); the store
  refreshes every 5 s while sessions are live. Each pass reads cleanup facts for every closed bead still
  labelled `dispatch-cleanup-pending` (seven that evening) plus `mainSha`, and each of those fetches. A pass is
  about eight GitHub round trips and about 16 s; the reconciler's one-running-plus-one-trailing coalescing then
  keeps passes back to back.
- Measured: `.git/FETCH_HEAD` rewritten 48 times in 85 s; 43 git processes in 20 s, every `fetch` parented by
  the extension host; VS Code's own git extension answered each rewrite with `git status -uall` plus two
  `for-each-ref` passes, 2,080 status runs in seven hours, worst one 15.3 s. That was the "VS Code is slow"
  report.
- Seven of the ten beads in that loop could never succeed: their local branch was gone and origin's tip is a
  squash's pre-image, so "contained" can never be proven ([mergeGit.ts:391](../../src/dispatch/mergeGit.ts#L391)).
  The backoff caps at 30 minutes and never ends ([reconciler.ts:555](../../src/dispatch/reconciler.ts#L555)).

Recorded as bw-ewsm. Fixing bw-ewsm inside the current structure (cache the fetch per pass, mark the failure
terminal) removes this instance. It leaves the shape that produces the next one: any new reader of "main" will
be tempted to fetch, because that is what every existing reader does.

### 2.3 Why "keep local main clean" is not the answer

The simplest alternative is to make local `main` the authority and ask the user to work on a branch. That
holds in this repo today only by discipline, and it is the first rule a small project breaks: one person,
one clone, edits on `main`, pushes to `main`. The design has to survive that without asking anything of them.

## 3. Requirements

The design must hold all of these at once. Each is checked in §9.

- R1 A user working on a dirty `main` checkout, and pushing to origin `main` by hand, never blocks a land and
  never makes the queue misread what has landed.
- R2 Reading "is `<sha>` on main" costs one local git call and no network, everywhere it is asked.
- R3 Nothing triggered by a store change, a poll tick or a render runs network git.
- R4 A repo with no `origin` works the same way, minus the push.
- R5 Origin being unreachable delays landing; it never corrupts state and never fails a read.
- R6 Two cockpits on two clones of the same origin can both land; the loser of a race retries, nothing is lost,
  nothing is forced. Two windows on one clone cannot clobber each other's ref update.
- R7 The existing protections hold unchanged: no force-push to `main`, no rewrite of pushed `main`, the kit's
  forbidden-actions guard and the merge gate keep judging `main`/`master` on origin.
- R8 Every existing `merged_commit` stays valid (they are all reachable from origin `main` today).
- R9 A cleanup that can never succeed reaches a terminal state the user can see; it costs nothing per tick.
- R10 No step rewrites a bead branch's history: no rebase in verify, in the queue, in the kit hooks, or by a
  session; a bead branch push is always a plain fast-forward.
- R11 Both land strategies pass every test in §9 with the same code path; switching the setting between two
  lands of one project needs no migration and breaks no later read.
- R12 Every setting resolves local, then project, then user, then default, per field; the project layer is read
  from the landed tree; a session-constraining setting in the project file is ignored with a logged reason.

## 4. Design

### 4.1 The integration ref

The queue owns `refs/beadweaver/<mainRef>` in the clone it runs in (`<mainRef>` is the repo's default branch, §4.12: `refs/beadweaver/main`, or `refs/beadweaver/master` where
the repo uses it). It is deliberately outside `refs/heads/`:

- it cannot be checked out, so no working tree can ever pin it or refuse its update;
- `git branch` does not list it, so no user or agent mistakes it for a branch to work on;
- `git push --all` does not carry it, so it never reaches origin under that name;
- it keeps everything it points at reachable, so `git gc` never prunes a landed squash.

Every update is a compare-and-swap: `git update-ref refs/beadweaver/main <new> <expected-old>`. A second
updater (another window on the same clone) fails the swap and re-reads; nothing is overwritten (R6).

### 4.2 Bootstrap

On activation, and whenever the ref is missing:

- with an `origin`: fetch `origin/main` once and create the ref at that tip;
- without one: create it at local `main`.

This is the one fetch that happens on activation, and it is the only point where origin seeds the ref. From
then on the ref moves only by lands (§4.3) and catch-ups (§4.4).

### 4.3 Land

Replaces step 2 of today's queue. For a bead whose checks passed:

1. `base = refs/beadweaver/main`. Detached temporary worktree at `base`; `git merge --squash bead/<id>`;
   commit. (The kit-reinstall second commit, `checkLanded`, lead-time capture and `[review]` approval are
   untouched.)
2. `update-ref refs/beadweaver/main <squash> <base>`. A failed swap means another window landed first: re-read
   the ref and go back to 1. This is the local land; from here the bead has landed whether or not origin can be
   reached.
3. With an origin: `git push origin refs/beadweaver/main:refs/heads/main`, plain, never forced (R7). Three
   outcomes:
   - accepted: done;
   - rejected non-fast-forward: someone pushed to origin `main` directly (the user, or another machine). Run
     the catch-up (§4.4) and retry the push once. If the catch-up had to rebase the squash, the bead's re-check
     runs again on the new base before the retry, exactly as today's step 1 does when `main` moved;
   - unreachable: the land stands locally; `merged_commit` is set; the bead is closed with the push recorded as
     pending, and the next land or catch-up pushes it (R5). Nothing is reverted and nothing is retried on a tick.
4. `merged_commit` = the squash. The reachability confirmation of today's step 3 becomes
   `merge-base --is-ancestor <squash> refs/beadweaver/main`, local (R2).
5. The queue does not touch the user's `main`. The post-push `merge --ff-only` of today's step 2 is removed
   (R1). What the user sees instead is §4.6.

#### 4.3.1 Landing behind GitHub's checks (`requireChecks`, bw-vbsy.11)

For a repo whose `main` GitHub protects with a required-checks rule, step 3's straight push would be declined on every land.
With `requireChecks: true` in the **local** layer (`~/.beadweaver/projects/<name>.json`; absent, the default, changes nothing)
step 3 becomes, for a land with an origin (`src/dispatch/mergeGit.ts` `pushBehindChecks`, `src/dispatch/landChecks.ts`):

0. Before step 1, the catch-up (§4.4) runs, so the squash's base is origin's own tip. The checks run on one commit; a catch-up
   replay *after* them would make a commit they never saw, so this land never replays.
1. After step 2, the tip is pushed to its own staging branch, `beadweaver/staging/<first 12 of the sha>`. One branch per
   commit, because a plain push is never forced and a failed land's branch must not block the next.
2. The queue polls GitHub (`gh api` for the commit's check runs and its combined status, every 20 seconds) until every check
   passes, one fails, or `checksTimeoutMinutes` (default 30) pass. A failure is acted on at once, not waited out. The wait is
   a `checks` step on the bead's timeline (started, then ended passed/failed with the check names).
3. Only a pass pushes `refs/beadweaver/main:refs/heads/main`, plain. The staging branch is then deleted.
4. Anything else takes the land back off the ref (compare-and-swap, as in step 3's rejection), deletes the staging branch and
   returns the bead with the reason: a **failed** check is Stuck (`dispatch-waiting`, `failure_reason` names each check, the
   user fixes it and Merges again; a check that was only **cancelled** is returned the same way, never landed, and its
   reason says so: "GitHub's checks did not finish on …: *name* was cancelled", bw-nqnp); a **timeout**, an unreadable GitHub (gh missing or signed out, a network error) or a
   staging push that origin refused is back at **Ready to merge**, since nothing is known to be wrong with the bead. A push of
   `main` declined after a pass (origin moved during the wait) is the existing push race: the land is retried, which stages
   and waits again.

Beads queued behind a waiting one simply wait: the queue lands strictly one at a time, and a batch (one push of `main`) is
never formed while the setting is on. Stealth and no-remote repos are unchanged (Stealth lands by pull request or locally;
no origin has nothing to stage to). **Duplicate suites:** the queue's own re-check still runs before the squash, and GitHub's CI
then runs on the same tree. `queueRerun: whenChanged` (the default) already skips the queue's rerun when the merged tree is the
verified one, which is the common case; a project that wants CI to be the only post-merge suite can set `queueRerun: never`
(its own conditions in `neverRerunFallback` still apply). The setting is local-only on purpose, like `mode`: a landed change
must not be able to switch the protection off.

### 4.4 Catch-up: the only place origin is read after bootstrap

`catchUp()` fetches `origin/main` once and compares it with the ref:

- `origin/main` is an ancestor of the ref, or equal: nothing to do (origin is behind or level; the next push
  carries it).
- the ref is an ancestor of `origin/main`: someone landed directly on origin. Fast-forward the ref to
  `origin/main` (compare-and-swap). Beads whose `merged_commit` sits on the old ref are still on the new one.
- diverged: the ref has local lands origin lacks, and origin has commits the ref lacks. Replay the local lands
  onto `origin/main` (each is one squash commit; `git rebase --onto`), swap the ref, and push. A replay conflict
  is the same event as a rebase conflict in today's step 1 and takes the same route: the affected bead goes
  back to its session or to Stuck, with the conflict named. A diverged origin whose history no longer contains
  the ref's base at all (a rewrite) is refused: Stuck with the reason; the ref is never reset to origin.

When it runs:

- inside a land, on a rejected push (§4.3);
- on activation, after bootstrap;
- on a slow timer, default every 5 minutes, only when sessions are live, purely so that new bead branches
  (§4.5) start close to origin and the hint in §4.6 is current. This timer is the whole budget of background
  network git: one fetch per interval, and it is a schedule, not a reaction (R3);
- on an explicit user action (a *Sync with origin* verb).

Never on a store change, never per bead.

### 4.5 Where bead branches start and where verify merges

*Built (bw-mjzh.4): the start point, verify's base and `autoRevert` read the ref and run no fetch. With the ref
absent they fall back to local `main` (the start point says so when there is an origin). Verify merges
(built, bw-mjzh.6, section 4.8). `kit/hooks/bd-merge.js`, the pre-queue merge wrapper, fetched and rebased, which this
design forbids; the merge gate denied it to Claude sessions by default and no session had run it since 2026-10-12, so
bw-bzhd retired it. Commits that belong to no bead take a bead and the queue like any other.*

- `resolveStartPoint` ([kit/hooks/lib/git-workspace.js:198](../../kit/hooks/lib/git-workspace.js#L198)) and
  `ensure()` ([beadWorkspaces.ts:93](../../src/dispatch/beadWorkspaces.ts#L93)) cut a new branch from
  `refs/beadweaver/main`. No fetch. The ref is at most one catch-up interval behind origin, which is the same
  bound today's design has in practice (a fetch at cut time, then the branch drifts anyway).
  **Exception (bw-fegj):** when local `main` is a strict descendant of the ref (merges made outside the queue
  while the catch-up had not yet run), the ref is the stale one and the branch is cut from local `main`. A
  diverged local `main` still loses to the ref.
- Verify and the queue's re-check rebase onto the ref, not onto a fetch
  ([verifyWorkspace.ts:609](../../src/dispatch/verifyWorkspace.ts#L609)).
- `autoRevert` bases on the ref the same way. (`bd-merge.js`, the former no-bead-commits fallback, is retired.)
- `toolVersion.ts`'s "how far origin/main has moved past the promoted tool" keeps reading `refs/remotes/origin/main`
  as the fetch cache leaves it; it never fetched itself and needs no change. It reads that ref in **the Beadweaver
  source checkout `npm run promote` installed from** (`sourceRepo` in `~/.beadweaver/tool.json`, bw-ywkp), never in the
  workspace the window has open: any other repo's history does not contain the promoted commit. A `tool.json` with no
  `sourceRepo` (written before bw-ywkp) or whose folder is gone shows no gap and runs no git command, silently, until the next promote.

### 4.6 The user's `main`

The cockpit shows, from local data only, "your `main` is N commits behind what has landed" with two actions:

- *Update main*: fast-forwards `main` to the ref. Refused only when `main` is checked out with a changed or untracked
  file that the incoming commits also touch and whose content differs from the incoming version; those paths are
  named. A change to a file the incoming commits do not touch never blocks it and is left as it was. A changed or
  untracked file that is byte-identical to the incoming version (a kit install writes the landed `.claude/kit` files
  into the checkout before `main` catches up) is discarded and rewritten by the fast-forward, which loses nothing
  (bw-dpkj). This is today's best-effort fast-forward, moved from the land path to a verb the user presses.
  *Why not refuse on any change:* the old rule (bw-ktag) refused whenever `git status` listed anything, which
  stranded `main` behind over work in progress the update never touched; git itself only refuses to overwrite.
- Otherwise: the ordinary advice, "`git pull`" when origin carries it, which it does after every accepted push.

After each land, if `main` is behind the ref, a one-time notification (bw-yqxu) names the commit count and the
changed files that would make Update main refuse (those it would overwrite), with an *Update main* button. When git fails reading how far
`main` is behind, the failure is logged to the output channel and the status bar shows a warning segment
("main unread"), never silence.

A user who never presses either and just pulls from origin is doing exactly what small projects do.

### 4.7 Reconciler and cleanup

- R3 `retry-cleanup` and R3b `mark-cleanup-pending` read `isOnMain` from the ref: local, cheap, allowed on every
  pass.
- Deleting origin's `bead/<id>` still needs origin's tip (`ls-remote`). That read moves out of the facts pass and
  into the cleanup job itself, which runs when the backoff says it is due, not when the store changes.
- Terminal outcomes (R9): "no local branch is left and origin's tip is not on main" and "origin's tip is not
  contained and someone else pushed it" end the job. The bead keeps `dispatch-cleanup-pending`, gets a
  `cleanup_terminal` reason, and Needs You shows it with *Delete origin branch anyway* and *Forget it* verbs.
  Nothing retries it.
- Store change handlers may call `reconciler.schedule()`, which coalesces into the next poll; they may not run a
  pass directly. The 60 s poll is the only thing that starts one.

### 4.8 Bead branches are append-only: nothing rebases

Gas Town never rebases. Its Refinery merges a worker branch into its own checkout of main with `merge --no-ff`,
tests that result, and pushes; a conflict becomes a task telling the worker to "merge target without rewriting
branch history: `git merge --no-ff origin/main`" and push; the one stated reason is that the submitted head
stays in main's ancestry (`internal/refinery/engineer.go`, read 2026-11-02). Our rebase requirement is not a
consequence of squashing. It comes from verify rebasing the branch onto main
([verifyWorkspace.ts:616](../../src/dispatch/verifyWorkspace.ts#L616)), which is also why the guard rule says a
merge of main into a bead branch "never helps" ([forbidden-actions-guard.js:22](../../kit/hooks/forbidden-actions-guard.js#L22)):
the rebase replays the pre-merge commits and reopens the conflict the merge commit resolved. The rebase is the
cause of that rule, not its justification. And a rebased branch's tree can differ from the three-way merge that
actually lands, which is why bw-fpmn had to compare trees after the fact.

So:

- A bead branch is updated by merging the ref into it (`git merge refs/beadweaver/main`), never by rebase. Its
  history is append-only. Every push of it is a plain fast-forward; the leased force-push of bw-rkyk and
  `git_pushed_commit` are retired, and origin's copy is always "contained" by construction.
- Verify tests the merge, not a rebase: in the temporary checkout, `git merge --no-ff <branch>` onto the ref.
  That is the identical tree a squash land produces (same two parents, same three-way merge), so what is
  tested is what lands, and `checkLanded`'s comparison holds by construction. The `rebase` check becomes a
  `merge` check: a conflict is detected by the same `merge --no-commit` then abort that Gas Town uses.
- A conflict still goes to the bead's session, with the instruction to merge the ref into the branch and
  resolve once. Resolved once stays resolved.
- The guard rule `merge-into-bead` (bw-kmsq) is removed; a `git rebase` on a bead branch becomes the thing the
  guard refuses instead, since a rewrite voids the append-only property every other rule now relies on.
- Measured in October: all 53 conflict episodes were two beads touching the same files in one lifetime. This
  changes how a collision is resolved, never whether it happens. Plan pools stay the prevention.

### 4.9 Land strategy is a project setting; the queue runs both

How a bead's commits appear on main varies by project, so it is a setting next to `mergePath` in
`~/.beadweaver/projects/<name>.json` ([projectSettings.ts:23](../../src/settings/projectSettings.ts#L23)):
`landStrategy: 'squash' | 'merge'`, default `squash` (today's behaviour).

| | `squash` | `merge` |
|---|---|---|
| what lands | one commit, `<title> (<id>)` plus the handoff summary | a `merge --no-ff` commit with the same message; the branch's commits underneath |
| `merged_commit` | the squash | the merge commit |
| is the branch tip on main? | never | always |
| "contained" check for deleting origin's branch (step 0, cleanup) | needed: the tip is not on main, so it must be the local tip, an ancestor, or a reflog entry | unnecessary: `merge-base --is-ancestor <tip> ref` answers it |
| lead time and commit count (bw-bnak) | read off the branch before deletion | read off main: the merge's second parent chain |
| `checkLanded` tree comparison | holds by construction (§4.8); kept as a cheap assertion | same |
| self-heal by subject search (`findCommitsByMessage`, bw-buqh) | first-line match on the ref | same; the merge commit carries the same subject |
| kit reinstall commit (bw-jbnb.4) | second commit on top of the squash | second commit on top of the merge |
| batch queue (staging branch with bisection) | squash per bead, as now | merge per bead; bisection unchanged, it walks first parents |
| provenance | the tested branch is gone; `merged_commit` plus the tree assertion stand in for it | the tested head is an ancestor of main forever |

Everything else in the pipeline is strategy-blind: verify, the ref, catch-up, the push, the pending-push state,
cleanup's terminal outcomes. The two strategies share one code path with one switch at the commit step, and
one at each row above that says "unnecessary" or "read off main". A project changes the setting between
beads without migration: the ref's history simply contains both kinds of commit from then on.

Built in bw-mjzh.7: `gitQueueGit`/`gitBatchGit` take a `() => LandStrategy` read once per land (so a flip applies from the
next one); `commitBranch` in mergeGit.ts is the one switch. One consequence the table does not show: a catch-up (§4.4)
over a ref that holds a `merge` land cannot rebase (it would rewrite the bead's commits and the tip would leave main), so
it merges origin's tip into the ref instead, and the land keeps its recorded shas.

The rule that follows: **no code outside the land step may assume which strategy produced a `merged_commit`.**
Anything that needs to know asks `isOnMain(tip)` or reads the setting; it never infers it from history shape.

### 4.10 Engines other than Lite

Gas City and Gas Town run sessions; "Beadweaver's verify gate and merge queue stay the arbiter"
([conventions.md](conventions.md), Gas City engine section). The ref lives in the clone the cockpit runs the queue in,
so nothing changes for them. A Gas Town Refinery that lands on origin `main` itself shows up as a direct push:
catch-up handles it (§4.4).

### 4.11 Settings: user, project, local

The layers carry Claude Code's names, user, project and local, in the same order of precedence (bw-egej.4). Some
internal identifiers in the code keep their older names (`layerName` in `src/gates/policy.ts` maps them); nothing a
reader sees uses them.

Today every project setting lives in one place, `~/.beadweaver/projects/<name>.json`
([projectSettings.ts](../../src/settings/projectSettings.ts)), per the tool-and-workpiece decision: settings
belong to the tool install, not the repo. The human's call on 2026-11-02 refines that: most settings vary by
project and by machine, so a user may set them in three places, and the most specific wins.

| layer | file | reaches | wins over |
|---|---|---|---|
| **local** | `~/.beadweaver/projects/<name>.json` (exists today) | this user, this project, this machine | project, user |
| **project** | `.beadweaver/settings.json`, committed | everyone who clones the repo | user |
| **user** | `~/.beadweaver/settings.json` | every project on this machine | the built-in default |

Resolution is per field, not per file: a local file that sets two fields leaves the others to the project, then
user, then the default. Unknown or invalid fields fall back the way they do today.

**Committed gate commands always run** (bw-fwqv, the one exception to per-field resolution). When the project file names
`gateCommands`, the gate runs all of them, selected by the project file's `gatePaths`; a local `gateCommands` list only
adds commands, with local `gatePaths` for those additions, and the user file's list is not read. A local `gatePaths`
entry for a committed command is ignored, and a local validation named `gate` does not remove them. Why: a local list
holding only compile and the unit tests replaced the committed one, verify passed without the `windowsHide` check, and
main went red (bw-wwvx). The user chose this over keeping the replacement and reporting it; the accepted cost is that a
slow committed check cannot be dropped on one machine. Verify's rerun check names each gate command it ran and skipped,
and why.

**The project layer is read from the landed tree, never from a working tree.** The queue, verify and the launcher
read `.beadweaver/settings.json` with `git show refs/beadweaver/main:.beadweaver/settings.json`, the same move
the kit's guard makes when it reads its config from the main checkout rather than the worktree. A dispatched
session that edits the file changes nothing until that edit lands through the queue, and the re-check of that
very bead still runs under the settings of its base. This is placement rule 1 applied to settings: declared in
the repo, enforced where the actor cannot edit it.

**Which settings may the project set.** A setting that constrains what a session may do is not project-settable at
all, because a landed change to it would widen the next session's permissions with only the merge as review.
Those stay local and user only. Everything else takes all three layers.

| setting | layers | why |
|---|---|---|
| `landStrategy` (§4.9) | local, project, user | project policy; default `squash` |
| `catchUpMinutes` (§4.4) | local, project, user | preference; default 5, `0` off |
| `mergePath` | local, project, user | project policy |
| `onPostMergeFailure` | local, project, user | project policy |
| `idPrefix` | local, project, user | belongs with the repo's beads; the kit's `idFormat` already lives in the repo |
| `gateCommands`, `gatePaths`, `gateTimeouts` | local, project, user | the project's own build and test commands belong with its code; read from the landed tree, so a bead cannot weaken its own gate |
| `intervalMinutes` | local, project, user | preference |
| `gates`, `areas` ([gates.md](gates.md)) | local, project, user | how strictly each point is checked; resolved per gate, not per field, by `src/gates/readPolicy.ts` (the one reader), and a project `lock` is a floor the other layers cannot loosen. They loosen no session permission, so the project may set them |
| `sessionCap` | not a project-file key (bw-yava) | machine capacity, not project policy: it is VS Code's `beadweaver.lite.maxSessions`, user scope only |
| `allowedCommands` | local, user | widens what a session may run: a constraint |
| `intervalCommands`, `shadowTiers` | local, user | run on the host unattended; already "set only in this file" today |
| `onOutsideWrite`, `onNoBoundary`, `sessionBoundary` ([conventions](conventions.md#changes-outside-the-worktree-bw-dhns1)) | local, user | what happens when a session wrote outside its worktree, or cannot be confined: a session can reach the project file |

`bw settings show` (the CLI shares `projectSettings.ts`) prints each field with the layer it came from, so a
surprising value is traceable in one command. It also prints each gate entry and each area with its layer
(bw-uvke.4).

This generalises beyond this design. It is its own child in §10 and its own decision entry in §8, refining
the tool-and-workpiece rule rather than reversing it: the tool still loads from the pinned install; what
changes is where a *value* may be declared and the rule that repo values are read from the landed tree.

### 4.12 Which branch is main (bw-ktag)

The design says `main` throughout; the code never assumes that name. One resolver, `kit/hooks/lib/main-branch.js`
(`resolveMainBranch`; the extension's `src/dispatch/mainBranch.ts` wraps it and falls back to `main` for a repo with no
branch yet), answers "which branch is this repo's main" for **every** caller: the extension's `mainRef` defaults, the
CLI, the kit's hooks and the merge gate, `scripts/dispatch/handoff.js` and `check-merged-commits.js`, and `npm run promote`.
The order is the same everywhere:

1. the branch `origin/HEAD` points at (what `git clone` records), when that branch exists locally or as `origin/<it>`;
2. else local `main`, then local `master`;
3. else none (a destructive caller refuses to guess; a defaulting one uses `main`).

Local git only, never the network, and the user's branch is never renamed. Before this, `mainRef` defaulted to the literal
`main` in the landed-ref bootstrap and catch-up, the cleanup facts, the merge queue's git adapters, `verify`, the status-bar
read and the CLI, while the kit probed `master` then `main`: a `master` repo failed with `couldn't find remote ref main`
on every activation and for every bead, and a repo with both picked different branches in the hooks and the extension.
What deliberately still names both: `forbidden-actions-guard.js` protects `main` **and** `master` whichever is the default.

## 5. Touchpoints, before and after

| site | today | after |
|---|---|---|
| `gitQueueGit.freshMainRef` and its six callers ([mergeGit.ts:171](../../src/dispatch/mergeGit.ts#L171)) | fetch per call | read the ref; `freshMainRef` deleted |
| `land()` ([mergeGit.ts:228](../../src/dispatch/mergeGit.ts#L228)) | fetch, squash on `FETCH_HEAD`, push, best-effort ff local `main` | squash on the ref, CAS the ref, push the ref, no ff |
| `gitRevertGit.base`, `gitBatchGit.mainBase` | fetch | the ref |
| `verifyWorkspace` prepare ([:609](../../src/dispatch/verifyWorkspace.ts#L609)) | fetch, rebase on `FETCH_HEAD` | rebase on the ref |
| `beadWorkspaces.ensure`, kit `resolveStartPoint` | fetch | cut from the ref |
| `reconciler.pass` → `cleanupFactsFor`, `mainShaIfNeeded` | fetch per bead per pass | local reads |
| `extension.ts:879` store change → `reconciler.check()` | runs a pass | schedules the next poll |
| `QueueGit.originBranch` (`ls-remote`) in `removeBranch`, step 0 of a land | per call | step 0 kept for `squash` (one per land); unnecessary for `merge`; cleanup only when due |
| `branchPush` ([branchPush.ts:93](../../src/dispatch/branchPush.ts#L93), leased force-push, `git_pushed_commit`) | force with lease on every handoff | plain push; lease and `git_pushed_commit` retired (§4.8) |
| verify's `rebase` check and `rebaseOntoMain` ([mergeGit.ts:410](../../src/dispatch/mergeGit.ts#L410)) | rebase the branch onto a fetched main | `merge --no-ff` onto the ref in the checkout; a `merge` check replaces `rebase` |
| kit `forbidden-actions-guard` `merge-into-bead` (bw-kmsq) | refuses `git merge main` on a bead branch | removed; refuses `git rebase` on a bead branch instead |
| `land()` commit step | always `merge --squash` + commit | `squash` or `merge --no-ff` by `landStrategy` (§4.9) |
| `MergeQueue.finish` lead time (`branchStats`, bw-bnak) | read off the branch | `squash`: as now; `merge`: read off the merge's second parent |
| `projectSettings.ts` | one file, `~/.beadweaver/projects/<name>.json` | three layers resolved per field (§4.11); plus `landStrategy: 'squash' \| 'merge'` (default `squash`) and `catchUpMinutes` (default 5) |
| `autoRevert` | branch from fresh `origin/main` | branch from the ref |
| `toolVersion` | reads `refs/remotes/origin/main` | unchanged |
| kit `forbidden-actions-guard` | judges `refs/remotes/origin/main` | unchanged |

## 6. What this does not change

The land message `<title> (<id>)` plus the handoff summary, whichever strategy; the four verify checks (one
of them now `merge` rather than `rebase`) and the re-check in a fresh checkout; `checkLanded`'s tree
comparison; the kit reinstall commit; `[review]` approval; `merged_commit` as the record of a land; the ban on
force-pushing or rewriting `main`; the merge gate and queue-only enforcement; the session's deny list; Dolt and
the bead store.

## 7. Risks and open questions

- **Staleness relative to direct pushes.** The ref can be behind origin by whatever a user pushed by hand,
  for up to one catch-up interval. For every question the queue asks about its own lands this is irrelevant.
  For "is origin ahead of me" it is a hint with a timestamp. Accepted.
- **The diverged case** (§4.4) is the one piece of new logic with real failure modes. It is the same replay the
  queue already does for a bead branch, applied to the ref's own squashes, and it ends in the same two places
  (the session, or Stuck). It needs its own integration tests before anything else lands.
- **Pending pushes while offline.** A closed bead whose squash has not reached origin is a new state. It must
  be visible (a count on the status bar, a Needs You row after an hour) and must never be cleaned up: branch
  deletion waits for the push.
- **Migration.** On first activation after the change, bootstrap creates the ref at `origin/main`, which
  already contains every `merged_commit` (R8, verified 2026-11-01: all recorded commits are on origin). The
  seven stuck cleanups become terminal on the first pass. No data migration.
- **Decided (2026-11-02): the ref is not mirrored as a branch.** It is documented; `git log refs/beadweaver/main`
  is the way to read it. Keeps the branch namespace clean and keeps the ref uncheckoutable.
- **Decided (2026-11-02): catch-up every 5 minutes while a session is live, plus activation**, as the default of
  a `catchUpMinutes` setting (§4.11); `0` turns the timer off and leaves activation, rejected pushes and the
  explicit verb.
- **Merge-commit lands change what `git log main` looks like** for projects that choose them: every bead's
  commits appear under its merge. That is the point of the choice, and `git log --first-parent` gives the
  squash-like view. Accepted as the project's own call.
- **Provenance under `squash`** is weaker than Gas Town's: the tested head is gone once the branch is deleted.
  `checkLanded`'s tree assertion and `merged_commit` are what stand in for it, as today. Accepted.
- **Decided (2026-11-02): settings have three layers**, local, project and user, most specific first, for every
  setting that is a preference or a project policy; settings that constrain a session are not project-settable.
  §4.11 says which is which and how the project layer is read so a session cannot change its own constraints.

## 8. Decision-log entries

Written by bw-cquk, in [decisions.md](../decisions.md), each amending the entries it supersedes:
[the integration ref](../decisions.md#what-has-landed-is-a-local-ref-the-queue-owns-origin-is-a-mirror-2026-11-02-bw-cquk),
[append-only bead branches and the land strategy](../decisions.md#bead-branches-are-append-only-and-nothing-rebases-how-a-bead-lands-is-a-project-setting-2026-11-02-bw-cquk) and
[settings in three layers](../decisions.md#settings-are-declared-locally-in-the-repo-or-globally-and-the-repo-layer-is-read-from-the-landed-tree-2026-11-02-bw-cquk).
What each must say, as drafted:

1. Superseding the origin-first rule in step 2 and the "freshly fetched" reads in steps 1 and 3 and in R3
   (bw-dath, bw-vwgq.1, bw-vftd; bw-upxw's warning-not-failure stays true and becomes moot). Rule: *what has
   landed is the local ref `refs/beadweaver/<main>`; origin is a mirror consulted on a rejected push, on a slow
   clock, or on request; no read of landed state and no store-change handler touches the network.* The entry
   must say why each reversed decision was right at the time and what condition this design removes (the
   dependence on a checked-out `main`).
2. Superseding the rebase model: the `rebase` verify check (bw-hvjk), the leased force-push of bead branches
   (bw-rkyk, refined under the Git profile decision), and the `merge-into-bead` guard rule (bw-kmsq). Rule: *a
   bead branch is append-only and catches up by merging the ref in; verify and the queue test and land the
   merge; no step rebases; how a bead appears on main is the project's `landStrategy`, and nothing outside the
   land step may depend on which one produced a `merged_commit`.* The entry must record that bw-rkyk's
   complexity existed only to push rewritten branches, and that the "a merge of main never helps" finding was
   true only under the rebase it is now replacing.
3. Refining the tool-and-workpiece rule (bw-nqdy) for settings: *a setting may be declared locally, in the
   project, or per user, most specific first; the project layer is read from the landed tree, never a working tree;
   a setting that constrains a session is never project-settable.* The entry must keep bw-nqdy's reason intact
   (the tool is immune to the work) and show how reading from the landed tree preserves it.

## 9. Verification

Requirement checks, each one a test or a measurement that must exist before the epic closes:

| req | check |
|---|---|
| R1 | integration test: dirty `main` checkout with uncommitted changes to a file the squash touches; the land succeeds, `main` untouched, ref and origin moved |
| R1 | integration test: a direct push to origin `main` between two lands; the second land's push is rejected once, catch-up replays, the push succeeds, both squashes on origin |
| R2 | unit test: `isOnMain`, `mainSha`, `branchMergedTip`, `findCommitsByMessage`, `branchStats` run with a fake `run` that throws on `fetch` or `ls-remote` |
| R3 | extension-host test: 60 s idle with live sessions and store changes every 5 s spawns zero `fetch`/`ls-remote`; the existing `noForcePush` test pattern |
| R3 | measurement in this repo: `stat -c %Y .git/FETCH_HEAD` sampled once a second for ten minutes with sessions live changes at most twice; VS Code's `Git.log` shows `git status` at its autofetch baseline, not every 5 s |
| R4 | integration test: no origin; land, cleanup, start point all work; no push attempted |
| R5 | integration test: origin unreachable; the land closes the bead with a pending push; the next catch-up pushes it |
| R6 | unit test: two `land`s racing on one clone; one CAS fails and retries; both squashes end up on the ref in some order |
| R7 | the forbidden-actions and merge-gate kit tests pass unchanged |
| R8 | script run once over the real store: every `merged_commit` of a closed bead is an ancestor of the ref after bootstrap |
| R9 | integration test: a cleanup-pending bead with no local branch and an uncontained origin tip reaches `cleanup_terminal` on the first pass and is never retried |
| R10 | integration test: a bead branch that merged the ref in after a conflict verifies and lands with no rebase; the branch's reflog shows no rewrite; the handoff push is a plain push (the `noForcePush` test extended to the queue and verify) |
| R10 | kit test: `git rebase` on a `bead/*` branch is refused by the guard; `git merge refs/beadweaver/main` is allowed |
| R11 | the whole §9 matrix runs twice, once per `landStrategy`, from one parameterised suite; plus one test that lands bead A as `squash`, flips the setting, lands bead B as `merge`, and then cleanup, `isOnMain`, self-heal by subject and lead time all answer correctly for both |
| R12 | unit test: three files setting overlapping fields resolve per field in the stated order; a project file setting `allowedCommands` is ignored and logged; integration test: a bead branch that edits `.beadweaver/settings.json` is verified and landed under the base's settings, and the next bead sees the new value |

**Measured after bw-mjzh.1 to .9 landed (bw-mjzh.10, 2026-11-05, 05:19:38Z, 595 one-second samples, sessions live):** `stat` of
`Z:/beadweaver/.git/FETCH_HEAD` changed **10 times** in ten minutes (05:21:10, :21:12, :21:54, :21:56, 05:24:12, :24:14,
05:26:54, :26:55, 05:27:14, :27:15), five pairs about two seconds apart. Before the epic it was 48 in 85 s, so the loop is gone, but R3's
"at most twice" is **not met as written**. What this does and does not show: the installed extension (0.1.1206) contains the ref code and this
epic's catch-up fetches only `origin main`; the file's contents are a fetch of every ref (a `bead/*` branch and the Dolt remote-info branch),
which is the shape of a plain `git fetch`, and the user's VS Code has `git.autofetch` on. The installed build predates the recorder
(`src/metrics/gitNetwork.ts`), so no per-call log attributes these ten to a process, and the pairs are not on the 5-minute catch-up cadence.
Attribution is therefore **unproven**; repeating the sample with `git.autofetch` off, or reading `<home>/metrics/git-network` once a build with the
recorder is installed, would settle it.

Plus a budget metric fed to the existing metrics breaches: `git.network_calls_per_minute_idle`, threshold 1,
so the next loop of this kind breaches the way a leaked worktree does.

## 10. Epic shape (for `/plan-epic`, not a plan yet)

1. The ref: bootstrap, CAS update, local reads replacing `freshMainRef`; R2, R8 tests.
2. Land on the ref; push the ref; pending-push state; R1 (dirty checkout), R4, R5 tests.
3. Catch-up: fast-forward, replay, diverged refusal; R1 (direct push), R6 tests. Depends on 1, 2.
4. Start point and verify base on the ref (extension and kit hook). Depends on 1.
5. Reconciler: schedule-not-run on store change; cleanup terminal states; `ls-remote` only when due; R3, R9
   tests. Depends on 1.
6. Append-only branches: verify merges instead of rebasing (`merge` check replaces `rebase`); plain branch
   pushes, lease and `git_pushed_commit` retired; the guard refuses rebase instead of merge; the conflict
   instruction to the session says merge; R10 tests. Depends on 1, 4.
7. `landStrategy` setting and the `merge` land path: the commit-step switch, lead time off the merge, the
   contained check skipped for `merge`, the parameterised suite; R11 tests. Depends on 2, 6.
8. The user's `main` in the cockpit: behind-count, *Update main*, *Sync with origin*. Depends on 3.
9. Settings layering: user and project files, per-field resolution, the project layer read from the landed tree,
   the not-project-settable list, `bw settings show`; `catchUpMinutes` and `landStrategy` declared through it;
   R12 tests. Depends on 1 (the ref to read from); 7 depends on this for its setting.
10. Budget metric and the ten-minute measurement in this repo; spec pages and all three decision entries.
    Depends on all.
11. Demo: a dirty `main`, a direct push, a conflict resolved once by merging, a land under each strategy, a
    setting changed in the project file taking effect after it lands, the cockpit's hint; what a user can now do
    that they could not.

bw-ewsm is absorbed by 1 and 5.
