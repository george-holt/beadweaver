'use strict';
/**
 * The Stealth variant of the /bw-dispatch contract (bw-dfsv.4, docs/design/stealth.md), derived from the shipped
 * `.claude/commands/bw-dispatch.md` so the two cannot drift: in a Stealth repo nothing of ours may reach the branch,
 * so the `docs/demos/<bead-id>/` instructions are replaced by "evidence goes on the bead", the decision-log rule is
 * restated for the team's own log with no bead ids, and a commit-message rule is added. build-plugin.js ships the
 * result as `bw-dispatch-stealth.md`.
 */

const DECISIONS_START = '- **Decisions:';
const DEMO_START = '- **Demo evidence for a `user-facing` bead.**';

const PHASE_SCRIPT_IN_REPO = 'node .claude/kit/scripts/bw-phase.js';
const PHASE_SCRIPT_IN_PLUGIN = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/bw-phase.js"';

const DECISIONS = `- **Decisions: the user decides, agent drafts, Merge approves.** When this bead's acceptance criteria or
  description name a decision-log entry to write or amend, write it without asking, in the team's own
  decision log and its style. For a candidate decision the bead did not name (it binds future work, and its
  reason is not recoverable from the code), ask at your prompt first (the question states the candidate
  decision, and the options are accepting it versus the alternative(s)) and, once answered, write the entry
  in that log; where the repo has none, the answer goes in the handoff only. Either way, name it in the
  handoff for review at Merge: it is not settled until merged. Never put a bead id in an entry.`;

const EVIDENCE = `- **Stealth: nothing of ours reaches this branch.** The team must see an ordinary change. Never put a bead
  id in a commit message or a code comment, and never commit anything under \`.beads/\` or Beadweaver's own
  files under \`.claude/\`. Verify checks this and sends the branch back to you naming each leaked path or
  commit.
- **Evidence goes on the bead, not in the repo.** Screenshots, recordings and notes for a \`user-facing\` bead
  or a \`[review]\` criterion: keep the files outside the worktree (your scratchpad) and attach what the
  user should judge to the bead with \`bd comments add $0 "<what and where>"\` (\`-f <file>\` to add a text
  file). Point a \`[review]\` criterion's \`review\` field at that bead comment, not at a path in the repo.`;

/** Replaces the bullet starting at `start` (up to the next top-level bullet or heading) with `replacement`; throws if `start` is missing, so a reworded base fails the build. */
function replaceBullet(text, start, replacement) {
  const from = text.indexOf(start);
  if (from < 0) {
    throw new Error(`stealth contract: the base contract has no "${start}" bullet`);
  }
  const rest = text.slice(from + start.length);
  const m = rest.match(/\n(?=- \*\*|## |\n## )/);
  const to = m ? from + start.length + m.index : text.length;
  return `${text.slice(0, from)}${replacement}${text.slice(to)}`;
}

function stealthDispatchContract(base) {
  let text = replaceBullet(base, DECISIONS_START, DECISIONS);
  text = replaceBullet(text, DEMO_START, EVIDENCE);
  // bw-nxjr: a Stealth repo has no .claude/kit; the plugin ships bw-phase.js (build-plugin.js), so point at that.
  text = text.split(PHASE_SCRIPT_IN_REPO).join(PHASE_SCRIPT_IN_PLUGIN);
  return text.replace(
    /^description: .*$/m,
    'description: Work one dispatched bead to a handoff in a Stealth repo, in human merge mode (never merge, close or push; nothing of ours reaches the branch)',
  );
}

module.exports = { stealthDispatchContract, DECISIONS_START, DEMO_START };
