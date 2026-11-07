#!/usr/bin/env node
'use strict';

/*
 * Single entry point behind the global /bead command: resolve which Bead to
 * work on, claim it, and show it.
 *
 *   node .claude/kit/hooks/bd-start.js [bead-id] [bd-claim.js flags...]
 *
 * With an id, that Bead is used. Without one, the top of
 * `bd ready --exclude-type=epic,decision` is used (and the output says so,
 * because the choice then was not the user's). The claim itself is bd-claim.js
 * unchanged -- every refusal (closed, epic, already owned, another session's)
 * is its text, passed through -- except epic/decision ids, which bd-claim.js
 * does not refuse and this script does (container, not claimable work).
 * Then `bd show` for the Bead this session owns.
 *
 * Always exits 0 and reports in text: the consumer is a prompt, where a
 * non-zero exit from an inline command aborts the slash command and hides the
 * reason. Tests: hooks/test/test-bd-start.js. See bw-yty.
 */

const { execFileSync } = require('child_process');
const path = require('path');
const { runBd, showBead } = require('./lib/bd-common');
const { endingFor } = require('./lib/kit-config');

// Containers, not claimable work: the /bead rule is to ask the human which child they meant.
const CONTAINER_TYPES = new Set(['epic', 'decision']);

function topReadyId(cwd) {
  const { out } = runBd(['ready', '--exclude-type=epic,decision', '-n', '1', '--json', '-C', cwd]);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) && parsed[0] ? parsed[0].id : '';
}

function claim(id, flags, cwd) {
  try {
    return execFileSync('node', [path.join(__dirname, 'bd-claim.js'), id, ...flags], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (e) {
    return `${e.stdout || ''}${e.stderr || ''}`.trim() || e.message;
  }
}

/** The ending this repo's kit config selects for /bead's "Before closing" (bw-rdcs.20). */
function endingLine(cwd) {
  if (endingFor(cwd) === 'submit') {
    return (
      'Ending for this repo: Submit. When the bead is finished, write the handoff JSON (outside the worktree) and run ' +
      '`node .claude/kit/hooks/bd-submit.js <bead-id> <handoff.json>` from the bead\'s worktree as your last command; ' +
      'do not merge or push. A bead with no branch commits closes directly; a blocked one is released.'
    );
  }
  return 'Ending for this repo: Merge. When the bead is finished, commit everything on its branch and ask the human to merge that branch into the integration branch; close the bead only once it has reached it (bd-close-guard denies a close before).';
}

function main() {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('-'));
  let id = args.find((a) => !a.startsWith('-')) || '';
  const cwd = process.cwd();
  const lines = [];

  if (id) {
    lines.push(`Argument given: ${id}`);
  } else {
    try {
      id = topReadyId(cwd);
    } catch (e) {
      lines.push(`Could not query bd ready: ${e.message}`);
    }
    if (!id) {
      lines.push('NO-ARGUMENT-GIVEN and bd ready returned nothing claimable. Nothing to claim.');
      console.log(lines.join('\n'));
      return;
    }
    lines.push(`No argument given; top of \`bd ready\` is ${id}.`);
  }

  try {
    const type = showBead(id, cwd).issue_type;
    if (CONTAINER_TYPES.has(type)) {
      lines.push('', `${id} is a ${type}, a container rather than claimable work -- not claimed. Ask the human which child they meant.`);
      console.log(lines.join('\n'));
      return;
    }
  } catch {
    // Unknown id etc.: let bd-claim.js produce the real error below.
  }

  const claimText = claim(id, flags, cwd);
  lines.push('', claimText);

  try {
    lines.push('', runBd(['show', id, '-C', cwd]).out.trim());
  } catch (e) {
    lines.push('', `Could not show ${id}: ${e.message}`);
  }
  if (/^Claimed /m.test(claimText)) lines.push('', endingLine(cwd));
  console.log(lines.join('\n'));
}

main();
