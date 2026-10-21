# Context size per turn: findings (bw-encf)

Written 2026-10-21. Follow-up 9 of [../test-placement/decision.md](../test-placement/decision.md)
(bw-fgxs), which found cache read at ~275x output by volume. Bottom line first, then the two
tables the acceptance criteria ask for, then method and caveats.

**Bottom line.** Cache read is **73% of price-weighted token cost** [M], and 90% of the context
volume comes from dispatched sessions. A dispatched call carries a median **182 k** tokens of
context (p90 364 k). The three biggest avoidable contributors are:

1. **Tool schemas that dispatched sessions never call**: about **7%** of context volume. The
   `Artifact` schema alone (~11.5 k tokens, 0 of 312 sessions used it) is 5%.
2. **Earlier turns' thinking, kept in context**: about **18%** of context volume.
3. **Whole-file Reads**: Reads over 5 k tokens are about **9%**, and re-reads of a file already
   in context about 4%.

Hook output and prime text, the suspects named in the bead, are small. The SessionStart `bd prime`
hook is 0.8% of volume, because Claude Code already cuts it to a ~2 KB preview. Stop-hook errors are
0.3% and reminders 0.8%.

## Sources

| Tag | Source | Window |
|---|---|---|
| **[M]** | `scripts/context.js` (this folder; run with no arguments, `SINCE=<iso>` to change the start). It reads every transcript under `~/.claude/projects/[Cc]--Users-Georg-source-beadweaver*`, top-level sessions and their `subagents/*.jsonl`, and dedupes API calls by message id. | 2026-10-15T00:54Z..2026-10-21T12:53Z (6.5 days): 451 sessions, 33,316 API calls |
| **[C]** | Code: `src/dispatch/permissions.ts:133` (the dispatched session's `--disallowedTools` list), `src/dispatch/conflictResolution.ts:83` (the conflict session already passes `--effort`). | |
| **[A]** | Assumption, stated where it is used. | |

"Context" for one API call means input + cache creation + cache read tokens from its `usage`. A
"token-call" is one token that stays in context for one call. A piece of content of *n* tokens
that stays for *k* later calls costs *n·k* token-calls, all of which are billed as cache read
except the first.

## 1. Context per call by session kind [M]

| Session kind | Sessions | Calls | **Median context per call** | **p90 context per call** | First call (median) | Calls per session (median) | Share of context volume |
|---|---|---|---|---|---|---|---|
| Dispatched (`/bw-dispatch`) | 313 | 29,235 | **182 k** | **364 k** | 67 k | 73 | 90% |
| Manual (`/bead`) | 6 | 175 | **91 k** | **161 k** | 64 k | 28 | <1% |
| Interactive (no command) | 100 | 2,985 | **111 k** | **308 k** | 57 k | 13 | 7% |
| Other command (one `/loop`) | 1 | 592 | **316 k** | **480 k** | 61 k | 592 | 3% |
| Subagent | 31 | 329 | **71 k** | **246 k** | 29 k | 9 | <1% |
| **All** | 451 | 33,316 | **175 k** | **368 k** | 66 k | 50 | 100% |

Totals in the window: 6,777 M context tokens, of which 6,680 M were cache read, 98 M cache
creation and 23.9 M output (cache read ÷ output = 279x, in line with bw-fgxs). On a
price-weighted basis [A: output 5x input, cache write 1.25x, cache read 0.1x, the same weights as
decision.md], the split is cache read 73%, cache write 13% and output 13%. **So 1% of context
volume is about 0.73% of cost.**

Context grows along a session, so long sessions dominate. In dispatched sessions, calls 100 and
later are 28% of calls but 46% of context volume (median context 299 k at calls 100-199, 465 k
from call 200).

| Dispatched call index | Share of calls | Share of context volume | Median context |
|---|---|---|---|
| 0-24 | 26% | 12% | 94 k |
| 25-49 | 20% | 15% | 150 k |
| 50-99 | 26% | 27% | 207 k |
| 100-199 | 20% | 29% | 299 k |
| 200+ | 8% | 17% | 465 k |

What a dispatched session starts with (first call, median tokens): system prompt + tool schemas
45 k, CLAUDE.md + memory 5 k, deferred-tool, agent and MCP listings 7 k, skill listing 4 k,
the `/bw-dispatch` prompt 5 k, `bd prime` hook 1 k. Interactive sessions start at 27 k for system
prompt + tools. The difference matches the sampled shapes: the Sonnet 5 system prompt is ~34 k
characters against ~12.7 k for Opus 5.5 (one `api-request-shape` of each), and 75% of all calls
in the window ran on `claude-sonnet-5`.

## 2. Where the volume goes [M]

The attribution model reproduces measured context to a median error of **0.9%** per call (p90
3.0%, n = 32,865). Its token-calls sum to 100% of the measured volume. Shares are of all context
volume in the window:

| Contributor | Share of context volume |
|---|---|
| Assistant output kept in context (of which thinking 18.3%, visible text and tool calls 8.6%) | 27.0% |
| System prompt + tool schemas | 20.3% |
| Read results (source 14.7%, tests 4.5%, docs 2.8%, persisted tool output 0.5%) | 22.6% |
| Shell results (`cat`/`grep`/`sed` reads 3.4%, `bd show`/`list` 3.1%, tests 1.4%, other 3.9%) | ~12% |
| Deferred-tool, agent and MCP listings | 3.6% |
| CLAUDE.md + memory | 3.0% |
| Skill listing | 2.4% |
| Launch prompt and skill bodies | 3.0% |
| Grep results | 2.2% |
| Reminders (`total_tokens`, silent-turn) | 0.8% |
| SessionStart hook (`bd prime`) | 0.8% |
| Stop-hook errors | 0.3% |

## 3. Top 3 avoidable contributors, with the estimated saving from each

Savings are per week at the window's rate (7,300 M context tokens per week). A cost share is the
saved cache read at 0.1x as a share of price-weighted cost, plus saved output where stated.

| # | Contributor | Measured | Lever | **Estimated saving** | Confidence |
|---|---|---|---|---|---|
| 1 | **Unused tool schemas in dispatched sessions** | `Artifact` 11.5 k tokens in every call, used in 0/312 dispatched sessions (5.0% of volume). Also `Workflow` 0/312, `ReportFindings` 0/312, `ListAgents` 0/312, `SendFeedback` 5/311, `DeferredToolPlaceholder`, `advisor`. Schemas called in <2% of dispatched sessions: **7.0%**. | Add the bare tool names to the dispatched session's `--disallowedTools` [C: permissions.ts:133]. [A: a whole-tool deny removes the schema from the request, which the Claude Code CLI reference states for `--disallowedTools`; check with one session's `api-request-shape` before relying on it.] | **~7% of context volume (~510 M token-calls per week), ~5% of cost.** One small bead, no behavior change. | High on the size; the removal mechanism needs one check. |
| 2 | **Thinking from earlier turns kept in context** | Thinking is 61% of output tokens (Sonnet 5: 66%, Opus 5.5: 46%). It stays for every later call (model A below fits to 0.9% error, against 6.3% for "thinking dropped"). **18.3%** of volume. | Pass `--effort` for dispatched sessions, as the conflict-resolution session already does [C: conflictResolution.ts:83]; compare thinking per call and bead outcome by effort level. | If thinking per call halves: **~9% of context volume and ~4% of cost from output, about 11% of cost in all.** The upper bound (no thinking kept) is 18% of volume. | Medium. The size is measured, but the reduction an effort level gives, and its effect on bead quality, are not. Needs an A/B. |
| 3 | **Whole-file Reads** | Read results are 22.6% of volume. Whole-file Reads (no `offset`/`limit`) are 15.1%, and those over 5 k tokens are **9.4%** (636 reads). Re-reads of a file already read in the same context are **3.8%** (2,060 of 6,443 reads). The heaviest single files are under 1% each (`src/dispatch/model/dispatch.ts` 0.8%, `package.json` 0.7%, `docs/design/dispatch-views.md` 0.7%). | Session guidance, or a PreToolUse note from the kit, to Grep first and Read a range, and not to re-read an unchanged file. [A: a ranged read of a large file keeps about a third of it.] | **~4-6% of context volume (~3-4.5% of cost):** about 6% if large whole-file reads shrink to a third; the re-read part (3.8%) overlaps with that. | Medium-low. The saving depends on how much the agent then reads in follow-up ranges. |

Not in the top 3, but next in line:
- **Session length.** A bead split into two halves of a 150-call session saves roughly a quarter of
  its context volume, because context grows roughly linearly along a session [A]. It is a planning
  lever, not a context one.
- **The fixed prefix beyond tool schemas.** Listings 3.6%, CLAUDE.md + memory 3.0%, skill
  listing 2.4%, launch prompt 3.0%. Each could be trimmed by a fraction for dispatched sessions;
  together they are ~12%, but no single cut is large.
- **Shell reads** (`cat`, `grep`, `sed` through the shell, 3.4%) are the same cost as Reads, with
  the same lever.

## Method

- Every content piece is measured in characters: prompts, attachments (hook output, CLAUDE.md,
  listings, reminders), tool results by tool (shell commands classed by what they run, Reads by
  path), and the assistant's own text and tool calls. It stays in context until the session ends
  or a `compact_boundary` resets it.
- Thinking text is not stored in transcripts, only its output tokens. Two models were fitted on
  the growth of measured context after each session's first call. **A**: earlier output tokens
  stay in context, and everything else is characters x one ratio. **B**: only visible assistant
  characters stay. A fits far better (median error 0.9% against 6.3%) and is used. Its ratio is
  2.27 characters per token for growth content (code, JSON and paths).
- The first call's context is split into the content present before it, and a residual: system
  prompt + tool schemas, which the transcript carries only as `api-request-shape`. The residual's
  characters per token (3.13, median of 433 sessions) converts each tool's schema size into tokens.
- Weekly figures are window totals x 7/6.5.

## Caveats

- The Read categories (source, tests, docs) are path heuristics.
- "Re-read" counts any second Read of the same path in the same context, including one after an
  Edit, where the model may need the new text. It is an upper bound on the avoidable part.
- One ratio converts characters to tokens for all growth content. The fit error is small per call,
  but a single category (e.g. JSON-heavy `bd` output) may be off by more.
- The window includes 25 k calls on `claude-sonnet-5`; a shift in model mix changes the prefix
  size (Sonnet 5's system prompt is larger) and the thinking share.
- Subagent calls are counted in their own sessions. A parent session sees only the subagent's
  final result.
