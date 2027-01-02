# Bead-workflow kit policy

The operating policy the kit's hooks enforce, moved here from the author's global
`.claude/kit/POLICY.md` (sections "Bead ownership, enforced at stop" and its subsections;
imported in bw-rcxh.1). Paths are the installed location `.claude/kit/...` resolved from the repo.
The kit's source lives in `kit/`; see the bw-rcxh epic for how it is installed per repo.

### Guard denial rule ids (bw-vzgs.1)

Every guard deny/block message, and every merge-gate denial, ends with a tag of the form
`[rule:<guard>/<rule> kit:<sha7-or-src>]` -- `kit/hooks/lib/rule-id.js`'s `withRule()`/`ruleId()`,
called from each guard's own `deny()`/`block()`/`giveUp()` helper (merge-gate.js reimplements the
same tag format locally rather than requiring from `kit/hooks/lib/`, since it ships into the
plugin build with only `handoff.js` alongside it -- see its own header comment). `kit` is the
first 7 characters of the installed `.claude/kit/VERSION` commit, or `src` when a kit guard runs
straight from `kit/` source uninstalled, or (merge-gate.js only) the commit its own directory's
git HEAD resolves to, or `dev` once packaged with no `.git` around it at all. This gives the guard
friction audit (bw-vzgs epic) exact attribution -- which guard, which rule, which kit build --
without parsing transcript prose. A guard's internal `deny`/`block` helper requires a `rule`
argument and throws if it is omitted (`ruleId()`'s own check), so a new deny site added without one
fails loudly (a crashed hook `kit/test/test-rule-ids.js` catches) rather than silently shipping an
untagged denial.

| Guard | Rule | Fires when |
| --- | --- | --- |
| claim-guard | confirm-invocation | the command runs a confirm script or the confirm-prompt hook itself |
| claim-guard | kit-edit | an edit/command would change `.claude/kit/**` or its hook entries in `settings.json` |
| claim-guard | shell-edit | a session that owns a bead runs a shell command that writes a file inside the repo (main checkout or any worktree): `sed -i`, `perl -i`, a `>`/`>>` redirect (so `cat > f <<EOF`), `tee`, `Set-Content`/`Add-Content`/`Out-File`; `node -`/`python -` (script from stdin); `node -e`/`-p`/`python -c` whose script calls a file-write API. Reads, `/dev/null`, `NUL`, the scratchpad, `npm`, `git` and `node <script file>` pass. Use Edit/Write. Off for one session with `BW_SHELL_WRITES=allow` in its `.claude/settings.local.json` env (bw-dfys.1) |
| claim-guard | shell-write-outside | a session that owns a bead runs a shell command that writes, moves or removes a path outside the bead's worktree and the session scratchpad (`<tmpdir>/claude/**`): `mv`, `cp` (destination), `rm`, `Move-Item`/`Copy-Item`/`Remove-Item`, or a `>`/`>>` redirect; `/dev/null` and `NUL` are not files, and moves and copies inside the worktree stay allowed (bw-dfys.2) |
| claim-guard | raw-claim-flag | raw `bd ... --claim` without also setting `claude_session_id` in the same command |
| claim-guard | raw-unset-session-tag | raw `bd ... --unset-metadata claude_session_id` |
| claim-guard | foreign-worktree | the target lands inside another Bead's worktree this session does not own |
| claim-guard | confinement-multi | session owns 2+ Beads; target is outside every one of their worktrees |
| claim-guard | workspace-create-failed | creating a Bead's workspace in a newly-touched repo failed |
| claim-guard | workspace-record-failed | the workspace was created on disk but `bd` could not record it on the Bead |
| claim-guard | confinement-new-workspace | the workspace was just created for this repo; retry there |
| claim-guard | confinement | target is in a repo's main checkout, outside the owned Bead's recorded worktree |
| claim-guard | nav-not-leading | a `cd`/`Set-Location` segment appears after the first, not as the leading one |
| claim-guard | agent-id-spoof | a bead-wrapper command itself sets `BD_AGENT_ID` |
| claim-guard | agent-id-unsafe | a subagent's bead-wrapper command cannot be tagged with its identity safely |
| close-guard | unmerged-branch | the Bead's branch has not reached the integration branch (asks the user, naming the commits left behind, bw-kmdx) |
| close-guard | dirty-worktree | the Bead's worktree has uncommitted or untracked changes (asks the user, naming the files left behind, bw-kmdx) |
| close-guard | already-closed | the Bead is already closed (a re-close would silently no-op) |
| close-guard | epic-close-needs-human | the Bead is an epic and its close is not yet user-confirmed |
| create-guard | missing-id | `bd create` carries no `--id` |
| create-guard | invalid-id-format | `--id` is not conformant with the `bw-` id spec |
| create-guard | outcome-type | `--type outcome` (there is no outcome layer above epics) |
| create-guard | decision-type | `--type decision` (or `dec`, `adr`): the type is retired, decisions go in `docs/decisions/` and a question for the user is a task labelled `human-only` or `needs-decision` (bw-vgab) |
| create-guard | missing-acceptance | `bd create` of a type `requireAcceptance` names carries no `--acceptance` (or `--acceptance-file`), or an empty one (bw-jqjb, bw-ruga) |
| create-guard | uncontrolled-creator | a bypass that mints its own id (`bd q`, `--file`/`--graph`, `mol pour`) |
| decisions-guard | malformed-config | the repo's kit config's `decisions` section cannot be read |
| decisions-guard | archived-log | the edit targets a path matching `decisions.archive` |
| decisions-guard | entry-invalid | a new or changed decision-log entry fails the Rule/Why/Rejected/Kind/Applies to/Revisit if check |
| repo-guard | out-of-repo | the Edit/Write target is outside any git repository and outside the scratchpad |
| store-guard | config-dolt | `bd config set/unset dolt.*` |
| store-guard | dolt-server | `bd dolt set/stop/killall/start/commit/remote/clean` |
| store-guard | migrate | `bd migrate` |
| store-guard | doctor-fix | `bd doctor --fix` |
| store-guard | store-rewrite | `bd bootstrap/init/import/restore/admin/purge/rename-prefix` |
| store-guard | dolt-push | `bd dolt push` after a migration earlier in this session |
| store-guard | dolt-direct | a `dolt` verb that changes a database or server directly |
| store-guard | sql-unknown | `dolt sql` with no `-q`/`--query`/`-f`/`--file` (cannot be told apart from a write) |
| store-guard | sql-write | `dolt sql` with a write statement |
| store-guard | install | installing/upgrading/removing `dolt` or `@beads/bd` |
| store-guard | shell-write | a shell command writes to, moves or deletes the store's config or data directory |
| store-guard | edit-config | an Edit/Write targets `.beads/config.yaml` or `.beads/metadata.json` |
| no-progress | give-up | the same call kept returning the same result past the 30-minute backoff cap |
| stop-guard | workspace-broken | whether this is a Beads workspace could not even be determined |
| stop-guard | ownership-query-failed | the Bead-ownership query itself failed |
| stop-guard | worktree-cleanliness-unknown | an owned Bead's worktree cleanliness could not be checked |
| stop-guard | open-beads | one or more owned Beads are still open and not live work |
| merge-gate | queue-only-push-main | `git push` of main/master is not available to Claude sessions under queue-only mode |
| merge-gate | queue-only-close-branch | a bead with a bead branch must end at Ready to merge, not `bd close`, under queue-only mode |
| merge-gate | review-not-approved | a dispatched bead has `[review]` criteria not yet approved at Merge |
| merge-gate | verify-not-passed | a dispatched bead's verify has not passed (asks the user, bw-kmdx) |
| merge-gate | close-needs-signoff | any other agent `bd close`: asks the user, who signs off by approving the prompt (bw-kmdx) |

### Under an OS boundary (bw-dhns.8)

A session is bounded when the bead dispatched to it (`dispatch_session`) records `session_boundary` `windows` or `linux`
written by Beadweaver at launch, and the OS confirms it: on Windows the hook runs at Low integrity, on Linux a new file
in the main `.git` meets a read-only mount (tried, then removed). So a record the session wrote itself, in any spelling,
switches nothing off (`gate-metadata` also refuses the plain ones). The OS then refuses writes outside
the worktree, so these are off: claim-guard `shell-edit`, `shell-write-outside` and `kit-edit` of the worktree's own
`.claude/kit/`, store-guard `shell-write` and `edit-config`, gate-approval-guard `gate-settings`, and the launch denies of
`sed -i`, `perl -i`, `node -` and `python -`.

They stay on where the boundary leaves the main checkout or the bead store open: a write into the main `.git` (history,
refs, the kit's state), into the store folder (an embedded database, demo media) or to the worktree's `.git` pointer, and
a shell write that could remove the kit's hook entries (`.claude/settings.json`, `.claude` itself). A script nobody reads
(`node -`, `node -e`) is refused only when the command names `.git` or `.beads`. A target that cannot be read off the
command (a variable, braces, a wildcard over a dot folder, files fed by `find` or `xargs`, a `cd` that is not in front,
a new link) is judged as without a boundary. These are checks on the text of a command, so they stop slips and the plain
evasions, not a session that sets out to get past them. A write made by a script file is not seen,
as without a boundary. Everything else is unchanged: `bd` and `dolt` command rules, gate metadata, the merge gate, the
forbidden git actions, process-kill, the lifecycle guards and Edit/Write confinement. No record, `detection-only` or
`linux-unsealed` (main `.git` not locked) is no boundary. Tests: `node kit/test/test-session-boundary.js`, and the
boundary variants of `node kit/test/test-corpus.js` (`kit/test/corpus/boundary.json`).

### One bd write per lifecycle transition (bw-dnkr)

Each kit hook that moves a bead through its lifecycle makes exactly one `bd update`: claim (`bd-claim.js`: claim, workspace keys and the Running stamp), submit (`bd-submit.js` and `lib/handoff.js`: handoff keys, `handoff_at`, the move to `dispatch-verifying` and the end of session ownership), release (`bd-session-release.js`) and abandon (`bd-abandon.js`). A new field on a transition goes into that update's arguments, never a second `bd` call, since every write is a Dolt commit. `kit/test/test-one-write.js` counts the writes of claim, submit, release and abandon, and `kit/test/test-handoff.js` the handoff writer's.

### Bead ownership, enforced at stop

A worker claims and owns the Beads it works on. Claim and release are mechanism, not convention — never run a raw `bd update ... --claim` or `bd update ... --unset-metadata claude_session_id`; use the wrappers:

```
node .claude/kit/hooks/bd-claim.js <bead-id>
```

stamps session ownership atomically with the claim. For implementation work it also provides the Bead's own isolated Git branch and worktree (created or reused deterministically from the Bead id) and reports the path to work in — the Bead owns that workspace independently of any one Claude session, so do not create or manage worktrees by hand. Where the kit config sets `submit: true`, the claim also records a baseline of what is outside that worktree (`lib/outside-changes.js`, under `~/.beadweaver/baselines/`), so verify can name what changed there after Submit. A global `PreToolUse` hook (`.claude/kit/hooks/bd-claim-guard.js`) denies a raw claim command that doesn't also set the tag inline, and denies edits that land in the main checkout instead of the assigned worktree, so neither can be silently skipped by habit or a shortcut.

This is not prose-only policy. A global `Stop` hook (`.claude/kit/hooks/bd-stop-guard.js`) deterministically checks, on every attempt to end the turn, whether this session still owns a non-closed Bead and blocks the stop with a reason if so. It distinguishes: no Beads workspace here → allow; workspace found, no owned Bead → allow; one or more owned open Beads → block on each one that is not live work, naming it and what to do (a Bead whose worktree has uncommitted changes is live; the stop is allowed when all are); and if the ownership query itself fails inside a known workspace → block, because unknown lifecycle state is not the same as "no ownership" (Claude Code's own Stop-hook block cap, default 8 consecutive blocks without progress, is the backstop against this wedging a broken session) — except when bd says the store itself cannot be opened (`database "x" not found`, or the Dolt server unreachable): then the stop is allowed with a `systemMessage` naming the repair, since nothing a session does inside its turn brings the store back and blocking re-fired on every turn of every session for the whole 2026-10-19 outage (bw-tcdq; see "Bead store health" below). It reads only Beads state — never an LLM judgment of whether the code "looks done" — so treat a block as authoritative, not as something to route around.

**What ownership means with many Beads (bw-exbx).** Ownership is the `claude_session_id` stamp, keyed on the bare session id. A subagent shares its parent's session id, so it claims, releases and works under that same id — there is no per-subagent owner id, and parent and subagents see one another's Beads. A session may own any number of Beads at once, each with its own branch and worktree; claim, checkpointed release, the merge and close gates and worktree confinement are all per-Bead and unchanged. The Stop guard blocks on each owned Bead that is not live work (no recorded worktree, a clean one, or one that cannot be checked) and allows the stop only when every owned Bead is live. Confinement allows a target inside any owned Bead's worktree and denies one in the main checkout of a repo where an owned Bead has a workspace, naming every owned worktree; with exactly one owned Bead it still creates that Bead's workspace lazily, with several it never guesses which Bead an edit belongs to. No longer enforced: one open Bead per session, and isolation between sibling subagents.

Finding: `bd-claim.js` itself does not refuse an epic — it only refuses `outcome`. The "epic is a container, ask the user" rule used to live only as prose in `bead.md`; `bd-start.js` (the script `/bead` actually runs) now enforces it for ids passed through `/bead`, but a direct `bd-claim.js <epic-id>` still succeeds (bw-yty).

**Acceptance criteria are policy, per repo (bw-ruga).** The kit config key `requireAcceptance` (`true` = every type, `false`/`[]` = none, or a list of issue types such as `["task","feature","bug"]`) says which beads must carry `acceptance_criteria`, and it is checked twice: `bd-create-guard.js` denies a `bd create` of such a type with no non-empty `--acceptance` (or `--acceptance-file`), and `bd-claim.js` refuses to claim an implementation-type bead of such a type whose `acceptance_criteria` field is empty, telling the user to put them there with `bd update <id> --acceptance "<criteria>"` — and, when the description has an "Acceptance criteria" heading, to copy that text. Epics are never claimed as work, so the claim check skips them whatever the key says. When the key is absent, a repo with `idFormat: "bw"` keeps the bw-jqjb behaviour (every type) and any other repo enforces nothing. This repo sets `true`. The create guard covers Claude sessions only; a bead made by hand in a terminal passes creation, which is what the claim check is for.

Each claimed Bead's worktree brings its own git hazard: `.beads/worktrees/<id>` and the `bd` runtime files (`dolt-config.log`, `issues.jsonl`) are not tracked-`.gitignore` material in a project we don't own, so `bd-claim.js`'s workspace creation (`ensureWorktreesIgnored()` in `lib/git-workspace.js`) appends `.beads/worktrees/` to the repo's `.git/info/exclude` instead — per-clone, no tracked file touched, idempotent (bw-efzs).

Closing has its own gate. A global `PreToolUse` hook (`.claude/kit/hooks/bd-close-guard.js`) denies a `bd close` for a Bead whose recorded branch has not reached the repository's integration branch (the repo's main branch: `origin/HEAD`'s target, else `main`, else `master`; `hooks/lib/main-branch.js`), naming the branch and the merge command. Closed-and-unmerged is otherwise invisible: Beads reads "done" while the code sits on a ref nothing else sees, and because every new Bead worktree is cut from the integration branch, the next Bead that depends on that work gets a checkout without it — silent until someone debugs the missing module. Like the other guards it reads only deterministic state (branch reachability, never whether the work "looks done") and allows on every ambiguity — no workspace, no git repo, no main branch, a Bead with no branch, a branch already deleted. Merge, then close; if the branch genuinely holds nothing, delete it first.

**Completion test**, applied before closing a Bead:

> If this session were terminated immediately after closing the Bead, could a completely fresh agent reconstruct everything important from Git, Beads, tests, and durable project documentation — with nothing needed from this conversation?

If not, the Bead is not ready to close. Concretely, before `bd close`:

- every acceptance criterion is satisfied or explicitly reconciled in the close reason;
- relevant tests/verification have been run, and the results (pass/fail counts, what was checked) go in the close reason or Bead notes — not left implicit;
- failures are fixed, or clearly identified as pre-existing/unrelated;
- a central decision, as defined by the criteria in `DECISIONS.md` (binds future work; reason not recoverable from code or spec; would plausibly be undone without it), is recorded in the project's decision log in that entry format; anything else goes in the close reason or the component's spec page, not the log. The user decides, agent drafts, Merge approves: an entry the bead's acceptance criteria or description name is written without asking; for a candidate decision the bead did not name, agent asks first and, once answered, writes it; either way the handoff or close reason names it, and it counts as approved only once merged;
- independent follow-up work discovered along the way has its own Bead, not a mental note;
- no durable implementation knowledge exists only in this conversation.

**Routine rules for every bead (bw-cwtp.4).** These apply to every bead without being written into its acceptance criteria; a criterion is for what is specific to the bead, and a bead's handoff evidence reports these only where they failed or did not apply:

- **No new failures compared with main.** The suites the bead's change can affect show no failure that `main` does not also have. A test already red on `main` is not the bead's to fix (the merge queue's main baseline, `src/dispatch/mainBaseline.ts`, parks a bead whose only failures are `main`'s own); show it by running the same command on `main`'s commit. Never "exits 0".
- **The kit is reinstalled.** A bead that changes `kit/` reinstalls it, and `node scripts/kit/install.js . --check` exits 0 before handoff, so the installed copy hooks run from matches its source (the drift bw-setq describes below).
- **The spec page is updated.** A bead that changes behaviour a `docs/design/` page describes updates that page in the same bead; local rationale goes in the page's own "Why".
- **Criteria are plain claims.** Acceptance criteria, titles, descriptions and handoff evidence follow `docs/design/criteria-language.md` (one line per criterion: what is true, then " Checked by:"; a `[review]` criterion is a yes/no question with "Yes if" and "No if").

A Bead is not complete merely because the implementation appears finished — the checks above are what "done" means here. A fully closed Bead does not normally need a separate handoff document: canonical project state (the close reason, the diff, the tests) should already be sufficient for a fresh session.

**Genuinely interrupted or blocked work** is the escape hatch, not a way to avoid the above. If a Bead cannot be finished this session, release it — never clear the tag directly:

```
node .claude/kit/hooks/bd-session-release.js <bead-id> \
  --done="what's done" --remaining="exact remaining work" \
  --verification="verification already performed" --blocker="why releasing now"
```

This writes the checkpoint into the Bead and clears session ownership in one call, and refuses — before touching the Bead at all — if any of the four fields is missing, so "released" always means "checkpointed," never "tag cleared and state left implicit." Represent any discovered follow-up work as its own Bead first. The same `PreToolUse` hook that guards claim also denies a raw `bd ... --unset-metadata claude_session_id` outright, since a raw command can't also enforce that a checkpoint exists. Release never touches the Bead's branch or worktree — a fresh session claiming this Bead later reuses the same one.

Only after a real release like this should the Bead stay open at session end. Do not close a Bead early just to satisfy the hook — release it instead.

**Submit** is the other legitimate way to end a session that still owns a Bead, for *finished* work in a repo that opts in with `"submit": true` in `.claude/kit/config.json`: `node .claude/kit/hooks/bd-submit.js <bead-id> <handoff.json|->`, run from the Bead's worktree as the session's last command. It validates the handoff with the same rules as Beadweaver's `scripts/dispatch/handoff.js` (`hooks/lib/handoff.js` is the one implementation), accepts only outcome `done`, refuses unless this session owns the Bead, the worktree is clean and the branch has commits beyond the repo's main branch, then writes the handoff, clears the session tag and moves the Bead to `dispatch-verifying` in one write and reads it all back; it writes nothing if any check fails. The label move (bw-xncg.1, `hooks/lib/handoff.js` `labelChange`, the same rule `scripts/dispatch/handoff.js` applies) replaces the `dispatch-running` the claim stamped (with `"dispatchHumanLabel": true`, `dispatch_session` set to the claiming session, the way a sling does); a held Bead or one the merge or wait queue owns keeps its labels. Beadweaver verifies any Bead whose `handoff_at` postdates its last verify record (bw-eptd.6), and a `dispatch-verifying` one. It refuses a Bead carrying no `dispatch-*` label, since nothing would verify it. A release or an abandon removes the claim's own `dispatch-running` stamp (never a dispatched Bead's). The session does not merge, push or close: the system verifies the Bead and queues it for the user's merge. Blocked work still releases; a Bead with no branch commits closes directly. `bd-start.js` prints which ending the repo's config selects. Like every kit wrapper it keys ownership on the bare session id.

After compaction or resume, a global `SessionStart` hook (`.claude/kit/hooks/bd-session-recover.js`) looks up this session's owned Bead (same tag) and injects its id, acceptance criteria, and last checkpoint notes — a pointer back to durable state, not a generated summary. Reconstruct actual context from `bd show <id>`, `git status`/`git diff`, and the project's design/decision docs, not from memory of the pre-compaction conversation.

#### Multi-repo worktree isolation

A Bead's work may span more than one repo, but only by declaration. `bd-claim-guard.js`'s confinement/exclusion checks resolve which repo an edit belongs to from the **edited file's own path** (`git rev-parse` on its directory, walked back to the main repo root even from inside a linked worktree), not from `cwd`. Confinement then applies only to repos in the Bead's scope (bw-hvct): its own repo (the one whose Beads store holds it, which the merge queue manages) and any repo it declares in its `git_declared_repos` metadata, a JSON array of repo root paths (`bd update <id> --set-metadata git_declared_repos='["C:/Users/me/.claude"]'`; set it before claiming, since the guard caches ownership data for up to five minutes and the claim is what invalidates it). The first edit inside an in-scope repo the claimed Bead hasn't touched yet gets the same lazy-workspace treatment `machineTranslate-0pdg.6` established for the Bead's original repo: a worktree/branch is created there, denied once with a pointer to it, then confined exactly as in the single-repo case. Any other repo (a test workspace such as bw-demo, a scratch repo, another project) is not the Bead's work: no confinement and no worktree, for Bash and Edit/Write alike. Until bw-hvct every repo the session touched was discovered as in scope, which in practice planted stray worktrees in test workspaces, scratch repos and other projects, and broke the merge wrapper (since retired) when a reseed deleted one (bw-hahj). Exclusion is not scoped: a recorded worktree of another Bead is off-limits wherever it lives. A Bead's workspaces are recorded as a JSON array under the `git_workspaces` metadata key (one `{repoRoot, worktreePath, branch}` entry per repo touched); the older singular `git_repo_root`/`git_worktree_path`/`git_branch` keys are still stamped for a Bead's first ("primary") repo for backward compatibility and are folded into the same array on read (`lib/git-workspace.js`'s `parseWorkspaceEntries`), so nothing that reads the old keys directly breaks. `bd-close-guard.js`'s branch-reachability and dirty-worktree checks iterate every recorded repo, not just the one `bd close` happens to run from — a Bead spanning two repos needs both merged and clean before it may close.

A Bash/PowerShell command whose first segment is cd <path> / Set-Location <path> followed by further segments is confined against <path> — the command's real cwd — rather than against the tool's input.cwd (bd-claim-guard.js's leadingNavigationTarget, machineTranslate-0pdg.25). This exists because a subagent's shell cwd resets on every tool call, so cd <worktree> && <command> is the only way an unattended agent can run anything inside its worktree. Only the first segment is honored: a later directory-changing command in the same line is denied outright, and a first segment containing a pipe, subshell or substitution gets no rewrite. Monitor is handled by the same code path.

Deliberately NOT generalized: `retireWorkspaces` (the closed-and-merged worktree sweep `bd-claim.js` runs on every claim) still only sweeps the one repo it's invoked against. It does not walk a Bead's other recorded repos looking for stray worktrees to clean up — that would mean touching repos the current claim has no other reason to touch. A multi-repo Bead's non-primary worktrees are cleaned up the next time *that* repo's own claim cycle runs a sweep, not eagerly.

`retireWorkspaces`' removal step (`removeWorktree` in `lib/git-workspace.js`) unlinks every symlink and junction under the worktree, never following one, before calling `git worktree remove`. This exists because `git worktree remove` on a clean worktree (git 2.51.0.windows.1 confirmed) treats a git-ignored junction — e.g. a worker's own `node_modules` junctioned in from the main checkout — as ordinary worktree content and deletes the *junction target's* contents along with it; ignored files still count as "clean", so every other safety predicate passed while this silently emptied the main checkout (bw-ncrj). Unlink-first was chosen over refusing to remove a worktree that contains a junction, which would just let them accumulate.

`retireWorkspaces` retires a registered `bead/*` worktree when its bead is closed, its branch is an ancestor of the integration branch (or its recorded `merged_commit` is), its worktree is clean and it is not the caller's own. It does **not** consult `claude_session_id` (bw-mkhm, user decision 2026-10-21, reversing "a different session's tag is skipped"): beads closed before `bd-close-cleanup.js` existed kept a stale tag and were skipped forever. With the branch merged and the worktree clean nothing can be lost; the accepted residual risk is a session still standing in a closed bead's folder losing its cwd — the same reasoning `sweepLitter` already applies (bw-wcph decision 3). A worktree whose bead id `bd` reports as not existing (`Issue <id> not found` — a renamed prefix, a purged bead) is retired on ancestry and cleanliness alone; any other lookup failure (lock, crash, no workspace) is still a skip, since a `bd` that could not answer is not a missing bead.

The multi-repo lazy-workspace trigger originally called `reconcileWorkspace` with one `cwd` for two different jobs: git operations in the newly-touched repo (correct) and the `bd` query inside `findConflictingBead` (wrong — that query needs the Bead's own Beads-tracked workspace, not the other repo it's touching for the first time, which may have no Beads project at all). The bug was masked on a dev machine for a specific reason worth knowing generally: a `bd` query run with `-C <a directory with no project>` falls back silently to the caller's home-level personal `~/.beads` project rather than erroring, so it looked like it worked. A clean CI runner with no home-level `.beads` above `/tmp` reproduced the real failure (`"undefined" is not valid JSON` from `JSON.parse(bead.metadata.git_workspaces)`). Fixed by threading a separate `bdCwd` parameter through `findConflictingBead`/`locateWorkspace`/`reconcileWorkspace`, defaulting to the old single-`cwd` behavior so `bd-claim.js`'s single-repo call is unaffected (bw-qbea).

#### Edit-requires-a-repo invariant

An Edit/Write targeting a path that isn't inside any git repository has no worktree isolation, no commit history, and no diff an independent-check pass could ever audit — the gap that made `~/.claude` itself (before it was `git init`'d for this reason) an unaudited blind spot for hook/skill/memory changes. A global `PreToolUse` hook (`.claude/kit/hooks/bd-repo-guard.js`, `Edit|Write`) enforces this, independently of Bead ownership (it runs even with no Bead claimed):

- inside a git repo → allowed, silently;
- inside the sanctioned scratchpad directory (the OS temp root's `claude/` subdirectory Claude Code assigns per session) → allowed, silently and unconditionally — the scratchpad convention exists precisely for files that don't belong in a repo, and this invariant must not fight it;
- anywhere else → denied, with instructions to ask the user for explicit confirmation. The user confirms by typing, as a chat message on its own, `confirm repo <directory>` (the typed-confirmation hook below records it; the agent never runs anything). Confirmation is scoped to that directory and the current session only (`.claude/kit/hooks/lib/repo-guard-state.js`, gitignored under `hooks/state/`) — it does not carry to other out-of-repo paths or other sessions.

#### User acceptance criteria (bw-jjmt)

`bd-create-guard.js` also reads the `--acceptance` text (or a readable `--acceptance-file`) of `bd create` and `bd update` where the kit config sets `idFormat: "bw"`. A criterion tagged `[review]` (a user judgement before merge, at Merge) or `[after-merge]` (a user step only possible once it has merged, judged in Review) is allowed with no confirmation: the person reviews it at the end (bw-xgfc removed the confirm-at-creation gate). An untagged criterion matching the manual-wording list in `lib/manual-criteria.js` (Manual:, manually, a human, in a real window, visually confirm, observe, click, by hand) is denied with the instruction to automate it. Known limit: an acceptance text built by a shell expansion is not read, as for `--id`.

#### Store-topology guard

The bead store is one resource shared by every concurrent session, and any agent can reconfigure it (2026-10-06: an unreviewed `dolt.shared-server: true` in `~/.beads/config.yaml` split writes across two Dolt stores under seven sessions; the repair then ran `bd doctor --fix`, `bd dolt stop`, `bd migrate --force` and `bd dolt push` ungated — bw-akka, bw-qtch). A global `PreToolUse` hook (`.claude/kit/hooks/bd-store-guard.js`, `Bash|PowerShell|Edit|Write`, runs with or without a claimed Bead) denies, with a reason naming the confirm command:

- Edit/Write of `~/.beads/config.yaml`, `<repo>/.beads/config.yaml`, `<repo>/.beads/metadata.json`;
- `bd config set|unset dolt.*`, `bd dolt set|stop|killall`, `bd migrate` (any form), `bd doctor --fix`, `bd bootstrap`, `bd init`;
- `bd dolt push` once this session has confirmed a `bd migrate` (before that it is allowed);
- `dolt sql` with a write statement or with no `-q` (cannot be told from a write), `dolt sql-server`;
- `winget`/`npm`/`pnpm`/`yarn`/`scoop`/`choco`/`brew` install, upgrade or remove of dolt or `@beads/bd`.

Read-only `bd` commands (list, show, ready, doctor without `--fix`, dolt status/show, config get) are unaffected. Commands are judged per segment, with `cd x &&`, env prefixes, `& bd`, `wsl`, and `bash -c "..."` peeled off, so the PowerShell and leading-`cd <path> &&` forms are covered. Same mechanism as the repo guard: on the user's yes they type `confirm <label from the denial>`; it allows that one action label for the current session only (`hooks/lib/store-guard-state.js`, gitignored under `hooks/state/`). Shell writes to `.beads/config.yaml`, `metadata.json` or `dolt` (sed -i, `>`, cp, mv, rm) are denied too; `sudo`/`command`/`env`/`npx` prefixes, subshells, `eval`, case and flag values are handled. Not caught: other interpreters writing the files (python, node), `Start-Process`, `xargs`. Tests: `node kit/test/test-store-guard.js`.

#### Bead store health (bw-tcdq)

On 2026-10-19 the repo's Dolt database directory vanished (cause unknown), the restarted server served an empty root, every `bd` call failed `database "beadweaver" not found`, the server log held nothing from before the restart, and the newest restore point on the remote was 6.5 hours behind the JSONL export. Four advisory measures, all in `hooks/lib/store-health.js`, none of which blocks anything:

- **Detect (SessionStart, `bd-session-recover.js`).** The database `bd where` names (data dir + `metadata.json` `dolt_database`) must exist on disk; if not, the session is told it is **MISSING** — distinct from "server down" — with the recovery steps. Embedded bd re-creates a removed database *empty* on its next call, exit 0 (reproduced on bd 1.3.1), so a second check runs `bd count`: zero issues beside a `.beads/issues.jsonl` that still has rows is the same incident; the export is copied into `hooks/state/dolt-logs-<key>/` before a write can re-export the empty store over it. A `bd` failure classified as not-found or unreachable is named as such instead of reading as "owns nothing".
- **Diagnose (`keepServerLog`).** Every Stop (`bd-dolt-autopush.js`) and SessionStart copies the new tail of `.beads/dolt-server.log` into `hooks/state/dolt-logs-<key>/`, one file per server generation (a log that shrank or whose first 4 KB changed is a new one), newest 10 kept. bd 1.3.1 appended across an auto-restart in a scratch store, but the incident's log did not, so the archive relies on neither.
- **Recover fresher (`bd-dolt-autopush.js`).** A Stop inside the 15-minute debounce used to be dropped; it now schedules one trailing push at the window's end, so the restore point (`refs/dolt/data`) trails the last session's last Stop by at most ~15 minutes plus the push. SessionStart still warns when the last successful push is over 24 hours old or failed. Writes made outside any Claude session (the cockpit) are pushed by the next session's Stop.
- **Stop guard.** See "Bead ownership, enforced at stop": a store bd cannot open allows the stop with a warning.

Recovery runbook: `docs/runbooks/bead-store-recovery.md` in the Beadweaver repo. Tests: `node kit/test/test-store-health.js` (real scratch stores, embedded and per-repo server).

#### Process-kill guard (bw-jbnb.2)

On 2026-10-20 a session cleaned up a test run by killing `Code.exe` by image name. That took every VS Code process with
it, including the window hosting every dispatched session's terminal: nine sessions died at once and sat at
`dispatch-running` for an hour. Code, claude and node each name many unrelated processes, so there is no safe by-name kill
of them from inside a session. A global `PreToolUse` hook (`.claude/kit/hooks/process-kill-guard.js`, `Bash|PowerShell`,
runs with or without a claimed Bead) denies, pointing to the PID form (`taskkill /PID <pid>`, `Stop-Process -Id <pid>`,
`kill <pid>`):

- `taskkill /IM <name>` (`/IM`, `//IM`, `-IM`, wildcards such as `cod*`) and `taskkill /FI "IMAGENAME eq <name>"`;
- `Stop-Process`/`spps`/`kill` with `-Name`/`-ProcessName` (and `-n`, `-Name:x`, comma lists);
- `Get-Process <name>` (or `gps`/`ps`/`pgrep`, or a `Where-Object` filter naming it) piped to `Stop-Process`, `kill`,
  `xargs kill` or `ForEach-Object { $_.Kill() }`;
- `pkill <pattern>` whose pattern matches one of the names, `killall <name>`, `wmic process where name=... delete|call terminate`.

Commands are judged per segment (`;`, `&&`, `||`, newlines), with `sudo`/`env`/`wsl`/`&` prefixes dropped and
`powershell -Command "..."`, `pwsh -c`, `bash -c` and `cmd /c` unwrapped. There is no confirm phrase: the PID form always
works. Not caught: another interpreter killing by name (`node -e`, python), `Invoke-CimMethod ... Terminate`, a name held
in a variable. Tests: `node kit/test/test-process-kill-guard.js`.

#### Session run capture (bw-mzwa)

A `PreToolUse` hook (`.claude/kit/hooks/session-run-capture.js`, `Bash|PowerShell`) is not a guard: it denies nothing.
In a bead worktree (branch `bead/<id>`) it rewrites a recognised check command (`updatedInput`) to run through
`scripts/session-run.js`, which keeps the full log and a record under `<git-common-dir>/beadweaver/runs/` (outside every
working tree, so nothing is added to a team's tree), prints a short summary where the output would be, and exits with the
command's own code. Recognised: a project's `gateCommands` (local settings), a command that starts a recognised test runner,
or a pattern in `.claude/kit/config.json` `checkPatterns` (`*` = any run of non-space characters). Demo commands are not,
unless declared. Because the rewrite is answered `allow`, which skips the user's permission prompt for the command, it is
given only when every stage is a check or a read-only companion (`tail`, `grep`, `cd`, `git status`, `bd show`, ...), never
for a stage that writes a file or holds a substitution or a nested shell; anything else runs unchanged and unrecorded.
`BW_SESSION_RUNS=off` turns it off. The record is marked `agent: true`, `source: agent`: the agent's own run, never
verification evidence. Spec and the cases measured: `docs/design/checks.md` "Session capture". Tests:
`node kit/test/test-session-run-capture.js`, `node kit/test/test-session-run-summary.js`.

The deny message ends with a rule id in bw-vzgs.1's format, `[rule:<guard>/<rule> kit:<sha7-or-src>]` (inlined in the
guard until `kit/hooks/lib/rule-id.js` lands; fold this row into that bead's table when it does):

| Guard | Rule | Fires when |
| --- | --- | --- |
| process-kill-guard | kill-by-name | a command kills processes by image name and the name covers Code, claude or node |
| forbidden-actions-guard | force-push | `git push` with `--force`, `-f`, `--force-with-lease`, `--mirror` or a `+refspec`, to any branch |
| forbidden-actions-guard | rewrite-pushed | a git command would drop or replace commits already on `origin/main` (or `origin/master`) |
| forbidden-actions-guard | visibility | `gh repo edit --visibility` or `gh api` on `repos/<o>/<r>` sets anything but private |
| forbidden-actions-guard | publish | `vsce publish`, `ovsx publish`, `gh release create`, `npm`/`pnpm`/`yarn publish` |
| forbidden-actions-guard | rebase-on-bead | on a `bead/*` branch, `git rebase` (not `--continue`/`--abort`/`--skip`/`--quit`), or a `git pull` that rebases |
| gate-approval-guard | gate-metadata | `bd update`/`bd create` names the metadata `gate_override`, `gate_approval`, `review_approval` or `session_boundary` |
| gate-approval-guard | gate-settings | a write tool or shell command writes `~/.beadweaver/settings.json` or `~/.beadweaver/projects/*.json` |

#### Forbidden-actions guard (bw-vuuw)

A repo's CLAUDE.md can list actions "Forbidden regardless of profile, no exception, ever" (this repo's does:
force-push, rewriting pushed history, changing visibility, publishing). As prose, every session had to remember and
self-apply it. A global `PreToolUse` hook (`.claude/kit/hooks/forbidden-actions-guard.js`, `Bash|PowerShell`, runs with
or without a claimed Bead) denies them, **only where the repo's kit config opts in** by naming the rules:
`"forbiddenActions": ["force-push", "rewrite-pushed", "visibility", "publish"]` (each one opt-in, since they are one
repo's policy, not the kit's -- bw-dtmc). The config is read from main's committed kit (the governing copy under
`<git-common-dir>/beadweaver/`, bw-axzc.1), not a working tree, so a session cannot turn the guard off by editing its own
worktree's copy, and a checked-out branch cannot change it.

- **force-push**: `git push` with `--force`, `-f` (also in a bundle like `-uf`), `--force-with-lease[=...]`, `--mirror`,
  or a refspec starting with `+`; `git -C`/`-c` global options are skipped.
- **rewrite-pushed**: judged against the repo's real state, only for the shared branch (`main`/`master`) with an
  `origin/<branch>`: `commit --amend` when HEAD is already on origin; `reset <commit>`, `branch -f <shared> <commit>` and
  `update-ref refs/heads/<shared> <commit>` when origin's tip would no longer be reachable; `rebase` when the replayed
  range reaches a pushed commit (or `--root`); `filter-branch` naming the shared branch, `--all`, or run on it; any
  `filter-repo`. A bead branch is never judged by this rule (amending it is allowed; rebasing it is `rebase-on-bead`'s).
- **visibility**: `gh repo edit --visibility <v>` with `v` not `private`; `gh api repos/<o>/<r>` with a field
  `private=false` or `visibility=<not private>`.
- **publish**: `vsce publish` / `ovsx publish` (direct, `node_modules/.bin`, `npx`, `pnpm dlx`, `npm exec`), `gh release
  create`, `npm`/`pnpm`/`yarn publish`. `vsce package` is unaffected.
- **rebase-on-bead** (bw-mjzh.6, design 4.8 of `docs/design/main-authority.md`; replaces bw-kmsq's `merge-into-bead`,
  which a config may still name and which now means this rule; not on CLAUDE.md's list, opted into the same way): with
  HEAD on a `bead/*` branch, `git rebase` (anything but `--continue`/`--abort`/`--skip`/`--quit`/`--edit-todo`/
  `--show-current-patch`), and `git pull` when it rebases (`--rebase[=<not false>]`, `-r`, or `branch.<b>.rebase` /
  `pull.rebase` set and not overridden by `--no-rebase`). A bead branch is append-only: verify and the merge queue test
  the merge of the branch onto the integration ref, so the branch takes the ref by `git merge refs/beadweaver/main`, a
  conflict resolved once stays resolved, and every push of the branch is a plain fast-forward. The message names that
  merge. Unaffected: any other branch (`main`, a feature branch), every `git merge`, `git pull` that merges.

There is no confirm phrase. Force-push and rewriting pushed history have no exception; for visibility and publishing,
which CLAUDE.md allows when the user explicitly asks in the current conversation, the message tells the user to run
it themselves with `! <command>` in the prompt. Commands are split at `;` `&&` `||` `|` and newlines outside quotes
(a commit message quoting a forbidden command is not judged), a leading `cd`/`Set-Location` moves the cwd, and
`bash -c`, `powershell -Command`, `pwsh -c`, `cmd /c` are unwrapped. Anything it cannot judge (no config, not a repo,
an unresolvable ref, a malformed config) is allowed. Not caught: another interpreter running git, a git alias, a
command in a variable, a change in the GitHub web UI. Tests: `node kit/test/test-forbidden-actions-guard.js`.

#### Gate-approval guard (bw-uvke.8)

A gate is a point where work is checked on its way to `main`, and a user chooses how strictly each one checks
(`docs/design/gates.md`). If a session could loosen a gate it could approve its own work past it, so only the user does,
from the Gates page or the bead panel. A global `PreToolUse` hook (`.claude/kit/hooks/gate-approval-guard.js`,
`Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit`, runs with or without a claimed Bead, dispatched or `/bead`)
denies, with a reason saying only the user loosens a gate:

- **gate-metadata**: `bd update` or `bd create` that names the metadata `gate_override`, `gate_approval` or
  `review_approval` in any form `bd` accepts (`--set-metadata k=v`, `--metadata '{"k":..}'`, `--metadata @file.json` when
  the file is readable). `merge-gate.js` reads `review_approval`; nothing stopped a session writing it before this guard.
  `session_boundary` is denied the same way: only Beadweaver says what bounded a session's writes (bw-dhns.6).
  `bd show`, `bd list` and any other metadata key are unaffected.
- **gate-settings**: any write to `<BEADWEAVER_HOME, else ~/.beadweaver>/settings.json` or `.../projects/*.json`: the
  Edit/Write/MultiEdit/NotebookEdit tools, and a shell `>`/`>>` redirect, `tee`, `cp`/`mv`/`rm`, `sed -i`,
  `Set-Content`/`Add-Content`/`Out-File`/`Remove-Item`/`Copy-Item` and their kin whose target it is (a copy that only
  reads it is allowed; so is `cat`, and a write to any other path, a temp directory included).

The cockpit writes both from the extension host, which no Claude hook sees, so it is never blocked. The repo layer
(`.beadweaver/` in the repo) needs no guard: it takes effect only once it lands on `main`, which the merge queue and
review control (bw-mjzh.9). There is no confirm phrase. Commands are split at `;` `&&` `||` and newlines outside quotes
and `bash -c`/`powershell -Command`/`pwsh -c`/`cmd /c` are unwrapped. Not caught: another interpreter writing the file
(`node -e`, python), a path built in a variable, `--metadata @file` for a file that does not exist yet. Tests:
`node kit/test/test-gate-approval-guard.js`.

#### Shared shell parser (bw-vzgs.4)

Each guard that reads a Bash command (store-topology, claim/confinement) hand-rolled its own
regex/segment-splitting classifier, which is how `bw-skdg` (a stderr `2>&1` next to a kit path
misread as a write into it), `bw-cwcq` (quoted text read as a create) and `bw-dwhu` (the merge
wrapper's name, since retired, matched as a substring of its unrelated test file) happened.
`kit/hooks/lib/shell.js` replaces hand-rolled splitting with a real bash grammar: it walks a
command's actual AST (statements, `&&`/`||`/`|`, `if`/`for`/`while`/subshells/functions, `$()` /
`<()`/`>()` substitutions, `bash -c`/`sh -c` re-parsed recursively) into a flat list of the simple
commands that would actually run, each with unquoted argv, `{fd, op, target}` redirects, and the
leading `cd` target — so a quoted `"a && b"` can no longer be split on the operator inside it, a
`2>&1` descriptor dup can no longer be read as a path redirect, and a test file's path is compared
exactly rather than by substring. `node -e`/`eval` are marked `opaque` rather than parsed as shell
syntax (they're arbitrary code, not shell), and heredoc bodies are structurally excluded from argv
and never re-parsed as commands, even when their text names a gated verb.

The parser itself (`unbash` 5.1.0, npm, pure JS, 0 deps, MIT-adjacent ISC license, maintainer
`webpro`) was chosen after a trial (2026-10-15, `bd recall guard-shell-parser-choice`) against
every guard-misread shape the audit found: it was the only option that got all of them right, at
~14ms require + ~2ms parse cold. `shell-quote` is a tokenizer only (a heredoc body becomes argv,
exactly the bug this module exists to avoid). `tree-sitter-bash` needs either a native addon or a
4.7MB WASM blob with async init — too heavy for a hook that must answer synchronously on every
tool call. No npm parser covers PowerShell at all (pwsh's own AST parser is correct but costs
~0.5s per spawn, one `pwsh` process per hook call); rather than sniff PowerShell-looking text,
`parseCommand(command, toolName)` simply returns `null` for anything but `toolName === 'Bash'`
(the hook already knows which tool invoked it), so guards keep their existing PowerShell path
unchanged, deliberately, not as a gap to close later.

bw-vzgs.5 moved the claim guard (kit protection and confinement) onto the parser, and every other
split onto `splitCommandText`, the module's quote-aware text splitter: an operator inside a literal
quoted span never splits, a double-quoted span holding `$(` or a backtick still does (a substitution
runs inside double quotes, so that stays fail-safe), and the `&` of `2>&1` stays with its redirect.
PowerShell, a Bash command unbash cannot parse, and the store and process-kill guards' text
classifiers go through it. Each segment also carries its words as typed (`raw`): Git Bash reads an
unquoted `.claude\kit\x` as `.claudekitx`, so the claim guard judges both spellings. No file under
`kit/hooks/` (outside `lib/vendor/`) may split a command with a regex; `kit/test/test-shell.js`
greps for one. The claim guard now judges a write by its target (a file redirect, or the paths a
write program is given), so a command that runs, reads or quotes a kit path is not a kit write;
`node -e` mentioning `.claude` is allowed only when the script is legibly read-only (listed
identifiers, `require` of fs/path/os only, no `[`, `{`, backtick or backslash).

The kit ships by copying `kit/` into a repo's `.claude/kit/`, never by `npm install` there (see
"Kit self-protection" above), so `unbash` -- pinned exactly (no `^`/`~`) as a devDependency -- is
bundled at the source repo's build time into a single dependency-free CommonJS file,
`kit/hooks/lib/vendor/unbash.cjs` (plus its `LICENSE` and a `VERSION` file), by
`scripts/kit/vendor-unbash.js`. `--check` rebuilds the bundle in memory and compares it
byte-for-byte against what's committed, so a bump to the pinned version that forgets to re-vendor
is caught rather than silently shipping stale bytes; CI/a merge-time check is the natural place to
run it, same reasoning as the installer drift check noted below. Tests:
`node kit/test/test-shell.js` (the guard-audit shapes above, `vendor-unbash.js --check`, that the
module requires and parses from a `kit/` copy with no `node_modules` anywhere above it, and that
cold require + one parse stays well under the 50ms budget a synchronous `PreToolUse` hook needs).

No guard has been switched over to this module yet -- that is each consuming guard's own bead
(e.g. `bw-vzgs.5` for the claim guard), one at a time, so a parser bug can't take down every guard
at once.

#### No-progress backoff

An AI turn must never be the thing doing the waiting (user, 2026-10-14, bw-mfqw). A dispatched
session for bw-dasy polled `ReadNotifications` 1,429 times while a Monitor it already had running
was going to wake it anyway -- median gap 1.8s, re-sending 500k-765k tokens of context on every
empty poll, about 82% of that day's usage. `bd-no-progress-guard.js` (`PreToolUse`/`PostToolUse`,
matcher `""` -- every tool) enforces the fix deterministically rather than leaving it to a skill's
wording: `PostToolUse` keys each call by `(tool_name, tool_input)` and remembers its result's
fingerprint; a call is no-progress when that same key was called before and the result is
unchanged. This is sticky *per key*, not a single "have I seen this fingerprint anywhere recently"
window, specifically so alternating between two different no-op checks (poll, `tail`, poll) can't
reset the detector just by varying which useless call runs next -- each key's own staleness memory
persists regardless of what else ran in between. A key whose result keeps changing (a growing log,
a re-run whose output differs) is never flagged, by the same mechanism.

While a key is flagged no-progress, `PreToolUse` sleeps synchronously (`Atomics.wait`, no child
process) before letting the next call through, for a delay that doubles each step (2, 4, 8, ...
512s) then the remainder up to a 30-minute cumulative cap per streak; any call whose result
changes resets the streak's delay back to nothing. At the cap, the hook emits `continue: false`
with a `stopReason` naming the repeated call, ending the session instead of sleeping again --
Beadweaver's dispatcher surfaces a stopped session as Needs the user, not a silent death. State is
per-session, in `hooks/state/no-progress.json` (gitignored, same convention as
`store-guard-state.js`).

Deliberately kit-only, not also duplicated into the user's global `~/.claude/hooks`: the
triggering incident was a dispatched session running this kit, which is the asset that ships to
every Beadweaver user and is testable here (`kit/test/test-no-progress-*.js`, the clean-install K1
scenario); a global copy would throttle tool calls in the user's unrelated projects with no
review harness guarding regressions there. Revisit if the user wants the same protection in
projects that don't run the Beadweaver kit. Tests: `node kit/test/test-no-progress-detector.js`,
`test-no-progress-backoff.js`, `test-no-progress-giveup.js`; real run:
`node scripts/clean-install/run.js --scenarios K1,K2`.

#### Kit self-protection

The guards run from main's committed kit, never from a working tree (bw-axzc.1): each kit hook entry in
`.claude/settings.json` runs `<git-common-dir>/beadweaver/run.js` (the installer puts `hooks/run.js` there), which
extracts main's `.claude/kit` tree to `<git-common-dir>/beadweaver/kit/<tree id>/` the first time it runs after main moves
and executes the hook from that copy; hook state (confirmations, no-progress, push debounce) lives in
`<git-common-dir>/beadweaver/state/`, so it survives a kit change and a branch switch. A bead worktree's edit of the guard,
or a `git checkout` of a branch with another kit (or none) in the main checkout, changes nothing that runs. `run.js` kills
a hook still running after `BW_KIT_HOOK_TIMEOUT_MS` (default 1260 s, past the longest hook timeout in
`settings.fragment.json`) and exits 1, and gives each git call and the extraction 30 s, so a hung child never leaves the
wrapper blocked for good (bw-tzrz). That governing location is protected like the kit always was: `bd-claim-guard.js`
denies Edit/Write and shell writes under `<git-common-dir>/beadweaver/` (the copy, the resolver and the state), the same
under `.claude/kit/` (the installer's source and the wrappers an agent runs), and Edit/Write to `.claude/settings.json`
that changes a kit hook group, unless
the user confirmed for this session by typing `confirm kit edit` (see below). Updating the kit goes through the installer after that,
and the installer is gated by the same confirmation: any `node .../scripts/kit/install.js <repo>` (with or without `--kit`)
is a kit write, denied without it, except `--check`, which only reads (bw-dhay). Only the kit that governs the session is
protected: a path counts when it resolves into the repo this guard lives in (its main checkout or worktrees), so another
repo's `.claude/kit` and `.claude/settings.json` are ordinary files, and a path outside any git repo still counts. The agent
never confirms on its own: only the user says yes. Only a write counts (bw-qmhd): running a kit hook, reading a kit file
(`cat`, `grep`, and `sed` without `-i`/`--in-place`, `-f` or a script `w`/`e` command), and a kit path that appears only inside a
literal quoted argument (`bd create -d "... sed -i x .claude/kit/y"`) are allowed; a double-quoted argument holding `$(` or a
backtick is still read as commands. Tests: `node kit/test/test-kit-protection.js`.

#### Typed confirmations (bw-gcch)

Every guard confirmation (kit edit, a store-topology action, an out-of-repo directory) is the user typing, as a chat message on its
own, `confirm <label>` or `confirm repo <directory>`. A `UserPromptSubmit` hook (`hooks/bd-confirm-prompt.js`) sees only what the user
types, so an agent never runs a command: the auto-mode classifier refuses an agent confirming its own guard (Self-Modification) whatever
the user said, and `bd-claim-guard.js` now refuses an agent-run `node` invocation of a confirm script or of that hook first. The match
is exact (one line, starting `confirm`); a sentence containing the phrase, a quote or a multi-line paste confirms nothing. The label is
stored lower-case; extra words only record a longer label no guard asks for. The session id is the hook's own stdin. The user can still
run `bd-store-guard-confirm.js "<label>"` or `bd-repo-guard-confirm.js <directory>` with the `!` prefix (set `CLAUDE_CODE_SESSION_ID`
to the session's id first). In a dispatched session, the user's reply at the session's prompt is a prompt too (the *Input needed…* answer box is gone, bw-eptd.7), so the same phrase works there. Residual: an
agent that spawns a nested `claude` with this session's id and a typed-looking prompt is not told apart from the user; only the
classifier stands in the way. Tests: `node kit/test/test-confirm-prompt.js`; real run: scenarios K3 and K3b.

The guard against editing `kit/` protects the *source*; it says nothing about whether the matching installed copy
(`.claude/kit/`, what hooks actually run from) was ever brought up to date with it. bw-ncrj's junction-removal fix
(above) landed in `kit/hooks/lib/git-workspace.js` and passed its regression test there, then still caused the exact
same main-checkout data loss a day later: this repo's installed `.claude/kit/hooks/lib/git-workspace.js` had been
snapshotted by a switchover commit *before* the fix landed, and nothing re-ran the installer against the advanced
source before that switchover branch merged to `main` — so the fix was correct and tested, but not deployed anywhere
live (bw-setq). Source-vs-installed drift is a real, recurring hazard for any kit fix, not just this one; it's the
reason an installer drift check (`node scripts/kit/install.js . --check`) is worth having in CI or at merge time,
not just a one-off resync.

#### Verifying a kit change (kit maintainers, beadweaver checkout only)

Verify a change to `kit/` with `node scripts/clean-install/run.js --scenarios K1,K2` (a throwaway workspace, the kit installed
into it, a real `claude -p`, each hook's firing counted), never by installing into a real repo. See docs/testing.md,
"Verifying a kit change".
