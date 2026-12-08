# Release check: one command says whether a release is allowed

Status: **built (bw-egej.12)**. `npm run release:check` (`scripts/release/check.js`, tests in `check.test.js`).

The user's release bar has parts bd cannot express as task dependencies (four of them are epics). This command is
that bar in one place. It runs **every** check, never stopping at the first failure, prints failures first with
each reason, then passes, and ends `RELEASE ALLOWED` (exit 0) or `RELEASE NOT ALLOWED: N blockers` (exit 1).
`--json` prints the same as data. The release command (bw-0mc) runs it first and refuses on a non-zero exit.

| check | passes when | reads |
|---|---|---|
| epics closed | `bw-thax`, `bw-qazu`, `bw-uevc`, `bw-pbpt` all have status `closed` | `bd show <id> --json` |
| health check | the saved health check has no `latency.*` breach; no file at all fails (never checked) | `<home>/metrics/breaches.json` (`npm run metrics` writes it; [delivery-metrics.md](delivery-metrics.md#thresholds-and-breaches-bw-bfgh)) |
| clean Windows install | last run's `version` equals `package.json`'s and `result` is `pass` | the sandbox run's own record, `last-run.json` in `scripts/clean-windows`'s `keepDir()` (`%LOCALAPPDATA%\Beadweaver\clean-windows`, or `BW_CLEAN_WINDOWS_DIR`): `{at, passed, version}`, read through `scripts/clean-windows/lib.js` (bw-pmzq; before it the check read a file nothing wrote) |
| outside trial | `bw-egej.13` has metadata `trial_result=reached-merged-bead` | `bd show bw-egej.13 --json` |
| public repo | `gh repo view george-holt/beadweaver --json visibility` is `PUBLIC` | `gh` |
| changelog | `CHANGELOG.md` has a `## 0.1.0` or `## [0.1.0]` heading for the `package.json` version | `CHANGELOG.md` |
| network check | `npm run check:network` (bw-egej.3) exists and exits 0 | npm |

`<home>` is `BEADWEAVER_HOME`, else `~/.beadweaver`.

**Contracts the sibling beads must meet.** The `trial_result` key and the
`check:network` script name are defined here because the check had to read them before those beads landed; until
they do, each check fails with a reason naming what is missing (a missing input is a blocker, never a pass).

**Why a missing or unreadable input fails.** A check that cannot find its evidence has not shown the thing is true;
passing would let a release through on a tool outage.
