# Guard-friction method and baseline, 2026-10

Bead bw-vzgs.2, epic [bw-vzgs](../decisions.md). Method: [scripts/metrics/guards.js](../../scripts/metrics/guards.js);
wired into the weekly report ([scripts/metrics/report.js](../../scripts/metrics/report.js)) as
`npm run metrics -- --guards <transcript-dir>...`. Read-only against transcripts; the only writes
are the weekly snapshot under `BEADWEAVER_HOME` (`~/.beadweaver/metrics/guard-weekly.jsonl`, or
`BEADWEAVER_HOME`'s). Tests use fixture transcripts and a fixture `BEADWEAVER_HOME`
(`scripts/metrics/guards.test.js`), never the real ones.

## Method

1. **Extraction.** Every PreToolUse/PostToolUse hook denial and Stop hook block in a transcript
   `.jsonl` is a candidate record. Task-tool subagent turns are written inline in the parent
   session's own file with `isSidechain: true` and the parent's `sessionId`, so a denial raised
   inside one is counted under its parent session simply by not being filtered out (the attention
   report, `scripts/metrics/transcripts.js`, filters these for a different purpose -- turn
   counting -- and does not apply here).
2. **Attribution.** A denial whose message ends with the rule-id suffix every guard now appends
   (`[rule:<guard>/<rule> kit:<sha>]`, bw-vzgs.1) is attributed exactly, with the kit version that
   raised it. An older denial, or one from a kit predating bw-vzgs.1, carries no such suffix and
   falls back to a message-signature classifier ported from the guard audit of 2026-10-15
   (`~/.beadweaver/metrics/audit-2026-10-15/analyze.js`).
3. **Verdict**, in priority order:
   1. an explicit label, if one exists for that guard/rule
      (`~/.beadweaver/metrics/guard-labels.jsonl`, or `BEADWEAVER_HOME`'s; written by the review
      queue, bw-vzgs.7);
   2. a known catch/friction/false signature, ported from the audit's `final.js` verdict logic
      (an initial, non-exhaustive set -- unmatched guard/rule pairs are exactly what the review
      queue labels, not a gap to keep closing by hand here);
   3. a next-action signal read from the few events following the denial: a human typed a
      confirmation (yes/confirm/go ahead/override) -> **catch** (the guard required a deliberate
      override); the next command moved into a `.beads/worktrees/` path -> **friction** (worked
      as designed, redirected); the same tool ran again with a trivially rewritten command and it
      succeeded -> **false** (the guard tripped on syntax, not substance);
   4. otherwise **unclassified**.
4. **Never writes command text to any file.** A snapshot row carries only a week, guard, verdict,
   path (`attended`/`dispatched`) and kit version, plus a count and its per-1,000 rate --
   never the command or denial message. An unmatched message's rule id is a non-reversible hash of
   the message, not the message itself, so even an "unclassified" row's id cannot be read back into
   text. The printed report may show truncated class labels (e.g. the known-signature or
   next-action description) for the top false classes, but nothing more.
5. **Series.** Rows are grouped by ISO week, guard, verdict, path and kit version, normalised per
   1,000 tool calls in that week+path bucket (denominator: every `tool_use` entry in that bucket's
   transcripts, same convention as the audit's `series.js`). Attended vs. dispatched is decided per
   session by its first slash invocation: `/bw-dispatch` -> dispatched, anything else (including
   `/bead` or no slash invocation at all) -> attended.
6. **Snapshot.** `npm run metrics -- --guards <dir>... --snapshot` appends the computed weeks to
   `guard-weekly.jsonl` idempotently: re-running over the same transcripts for a week produces the
   same file; a week the run didn't touch is left exactly as it was. This is what the metric
   survives Claude Code's 30-day transcript retention on.
7. **Seeding.** `node scripts/metrics/guards.js --seed <series.json>` imports the audit's own
   `series.json` (count-only, pre-rule-id, `path`/`kitVersion` recorded as `unknown`) so the
   snapshot's history starts at the audit rather than at whenever this module first ran.

## Review queue (bw-vzgs.7)

Lists and labels the clusters this bead leaves "unclassified" (`--review` / `--label`); not
implemented by this bead.

## Cockpit row (bw-vzgs.8)

[src/metrics/guardFriction.ts](../../src/metrics/guardFriction.ts) runs the guard report and the
`friction-file.js` dry run in the background at most once per 24 h, gated on
`<BEADWEAVER_HOME>/metrics/last-run.json` (a failed run is recorded too, so it is not retried
inside the day); both outputs go to `<BEADWEAVER_HOME>/metrics/guard-friction-report.txt`. It runs
the workspace's own `scripts/metrics/` (they read that checkout's `.claude/kit/VERSION` and git
history), so it never runs in a workspace without them. Active Beads > Needs you > Check on it
shows one **Guard friction** row while the last run found a class `would file` (over threshold,
no bead yet) or `regressed`; open beads, fixes verifying or not yet installed, and verified fixes
never show. Its verbs: **Show report** (the report file in an editor tab) and **File beads**
(`friction-file.js --apply`, only after a modal confirmation naming what it will file, then a
fresh dry run so the row clears once the beads exist).

## Audit baseline (2026-10-15 audit, 09-21..10-15, all projects)

Source: session 810baa2b, `~/.beadweaver/metrics/audit-2026-10-15/` (local only; contains raw
command text and is never synced). 2,768 hook denials in total, classified catch / friction /
false:

| guard                        | denials | catch | friction | false |
| ----------------------------- | ------: | ----: | -------: | ----: |
| claim guard ownership         |   2,384 |  ~600 |     ~950 |  ~830 |
| kit protection                |     136 |     7 |        9 |  ~120 |
| create                        |      82 |     2 |        - |   ~78 |
| store                         |      65 |     1 |        - |   ~64 |
| close                         |      51 |    28 |        - |    23 |
| merge gate                    |      19 |   ~10 |        - |    ~9 |
| repo                          |      17 |     2 |        8 |     7 |
| decisions                     |       5 |     5 |        0 |     0 |

False denials per catch, by week: 0.8, 1.1, 2.0, 3.4 -- rising. The claim guard's ownership
classes collapsed after 2026-10-12 (single hook set); the shell-text classes (quoted/heredoc text,
`2>&1`, `--help`, basename substring, cd target) span five guards, did not fall, and were 70% of
non-catch denials in the most recent week.

Root cause (per the epic): seven separate regex splitters that split before handling quotes; each
fix patched one parser and left its twin. Addressed by bw-vzgs.4/.5 (a shared shell parser), not
this bead.
