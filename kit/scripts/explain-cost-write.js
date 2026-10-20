#!/usr/bin/env node
'use strict';

/*
 * Validate a cost-explanation draft and write it to a bead's `cost_explanation` metadata --
 * the only writer, and the only field this script ever touches (docs/design/conventions.md
 * #cost-explanation-bw-uzkw3). Invoked by `/explain-cost` (kit/commands/explain-cost.md), never
 * by hand for a real bead.
 *
 *   node kit/scripts/explain-cost-write.js <bead-id> <draft.json> <transcript.jsonl>...
 *
 * `draft.json` is `{text, causes: [{summary, turn_range, tool_calls, tokens, usd_estimate}]}` --
 * the investigation's own judgment and nothing else. This script stamps the facts an
 * investigation cannot be trusted to self-report: `session_id` (CLAUDE_CODE_SESSION_ID or
 * CLAUDE_SESSION_ID; required), `written_at` (now), and `rows_covered` (one {session, rows} per
 * transcript argument, `session` the file's own basename, `rows` counted from its own text) --
 * then rejects the whole write if any cause's `turn_range` cites a turn beyond what
 * `rows_covered` says was actually read. Nothing is written unless the whole object validates.
 *
 * If the bead already carries a `cost_explanation`, it is kept, not lost: appended as a note
 * (`bd note`) before the new one overwrites the metadata key.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { countTurns, validateDraft, validateCostExplanation } = require('../hooks/lib/explain-cost');

function bdCommand() {
  if (process.env.BW_EXPLAIN_COST_BD) return [process.execPath, [process.env.BW_EXPLAIN_COST_BD]];
  if (process.platform !== 'win32') return ['bd', []];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
      return [process.execPath, [js]];
    }
  }
  return ['bd', []];
}

function bd(args) {
  const [cmd, pre] = bdCommand();
  const r = spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', shell: false });
  if (r.status !== 0) throw new Error(`bd ${args[0]} failed: ${r.stderr || r.error}`);
  return r.stdout;
}

function rowsCoveredOf(transcriptFiles) {
  return transcriptFiles.map((f) => ({
    session: path.basename(f, path.extname(f)),
    rows: countTurns(fs.readFileSync(f, 'utf8')),
  }));
}

/** A one-line summary of an existing `cost_explanation`, for the note that preserves it (AC2). */
function describePrevious(raw) {
  try {
    const prev = JSON.parse(raw);
    return `Previous cost_explanation (written ${prev.written_at || 'at an unknown time'}, session ${prev.session_id || 'unknown'}): ${prev.text}`;
  } catch {
    return `Previous cost_explanation (unparsable): ${raw}`;
  }
}

function main(argv) {
  const [id, draftFile, ...transcriptFiles] = argv;
  if (!id || !draftFile || transcriptFiles.length === 0) {
    process.stderr.write('Usage: node kit/scripts/explain-cost-write.js <bead-id> <draft.json> <transcript.jsonl>...\n');
    return 2;
  }
  let draft;
  try {
    draft = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
  } catch (e) {
    process.stderr.write(`Rejected: cannot read draft JSON: ${e.message}\n`);
    return 1;
  }
  const draftErrs = validateDraft(draft);
  if (draftErrs.length > 0) {
    process.stderr.write(`Rejected, nothing written to ${id}:\n${draftErrs.map((e) => `  - ${e}`).join('\n')}\n`);
    return 1;
  }

  const sessionId = process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID || '';
  if (sessionId.trim() === '') {
    process.stderr.write('Rejected: no CLAUDE_CODE_SESSION_ID (or CLAUDE_SESSION_ID) in the environment -- cannot stamp whose judgment this is.\n');
    return 1;
  }

  let rowsCovered;
  try {
    rowsCovered = rowsCoveredOf(transcriptFiles);
  } catch (e) {
    process.stderr.write(`Rejected: cannot read a transcript: ${e.message}\n`);
    return 1;
  }

  const explanation = {
    text: draft.text,
    causes: draft.causes,
    session_id: sessionId,
    written_at: new Date().toISOString(),
    rows_covered: rowsCovered,
  };
  const errs = validateCostExplanation(explanation);
  if (errs.length > 0) {
    process.stderr.write(`Rejected, nothing written to ${id}:\n${errs.map((e) => `  - ${e}`).join('\n')}\n`);
    return 1;
  }

  const before = JSON.parse(bd(['show', id, '--json']))[0];
  const previous = before.metadata && before.metadata.cost_explanation;
  if (typeof previous === 'string' && previous.trim() !== '') {
    bd(['note', id, describePrevious(previous)]);
  }
  bd(['update', id, '--set-metadata', `cost_explanation=${JSON.stringify(explanation)}`]);

  const after = JSON.parse(bd(['show', id, '--json']))[0];
  const written = after.metadata && after.metadata.cost_explanation;
  if (typeof written !== 'string' || JSON.parse(written).written_at !== explanation.written_at) {
    process.stderr.write(`Wrote ${id} but read-back of cost_explanation does not match.\n`);
    return 1;
  }
  process.stdout.write(`cost_explanation written to ${id} and read back (${explanation.causes.length} cause(s), ${rowsCovered.reduce((s, r) => s + r.rows, 0)} turn(s) covered).\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { rowsCoveredOf, describePrevious, main };
