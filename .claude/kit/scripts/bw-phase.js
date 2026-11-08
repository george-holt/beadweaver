#!/usr/bin/env node
'use strict';

/*
 * Self-reported phase events (bw-ajwn.2, docs/design/progress.md): writes one `bw-event` bead
 * comment recording a phase an agent says it is entering. Called from /bead and bw-dispatch as
 * the agent enters each phase: scope, read-source, seams, interfaces, red/green (numbered
 * <AC>.<behavior>), refactor, rebase, handoff.
 *
 * Mirrors the `phase` event shape in src/dispatch/events.ts (EVENT_PREFIX, EVENT_VERSION, the
 * phase name set) -- duplicated here rather than required from src/, because kit/ installs
 * standalone into other repos that have no src/dispatch/ of their own (same reasoning
 * kit/hooks/lib/kit-config.js's DEFAULT_DECISIONS duplication gives in scripts/kit/install.js).
 *
 * Self-reported phases are never verification evidence (docs/decisions.md): this is display
 * only, read by the timeline model, never enforced -- and reporting must never fail the session,
 * so a bd error here warns and exits 0 rather than propagating.
 *
 *   node .claude/kit/scripts/bw-phase.js <id> <phase> [--ac N] [--behavior N] [--name "..."]
 *
 * Exits 1 (no comment written) for a missing <id> or a missing/unknown <phase>.
 */

const path = require('path');
const { runBd } = require(path.join(__dirname, '..', 'hooks', 'lib', 'bd-common'));

const EVENT_PREFIX = 'bw-event ';
const EVENT_VERSION = 1;

/** The progress timeline's phases (docs/design/progress.md); `rebase` and `handoff` can recur. */
const PHASES = new Set(['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'rebase', 'handoff']);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ac' || a === '--behavior' || a === '--name') {
      flags[a.slice(2)] = argv[++i];
    } else {
      positional.push(a);
    }
  }
  return { id: positional[0], phase: positional[1], flags };
}

/** The `phase` event body (without v/at) for a validated phase and raw --ac/--behavior/--name flags. */
function buildEvent(phase, flags) {
  const event = { kind: 'phase', phase };
  if (flags.ac !== undefined) event.ac = Number(flags.ac);
  if (flags.behavior !== undefined) event.behavior = Number(flags.behavior);
  if (flags.name !== undefined) event.name = flags.name;
  return event;
}

function formatEvent(event) {
  return `${EVENT_PREFIX}${JSON.stringify({ v: EVENT_VERSION, at: new Date().toISOString(), ...event })}`;
}

function main() {
  const { id, phase, flags } = parseArgs(process.argv.slice(2));
  if (!id) {
    console.error('bw-phase.js: missing <id>. Usage: node bw-phase.js <id> <phase> [--ac N] [--behavior N] [--name "..."]');
    process.exit(1);
  }
  if (!phase || !PHASES.has(phase)) {
    console.error(`bw-phase.js: unknown phase "${phase || ''}". Known phases: ${[...PHASES].join(', ')}`);
    process.exit(1);
  }

  const text = formatEvent(buildEvent(phase, flags));
  try {
    // bd-common.js's runBd defaults stdio[0] to 'ignore', which silently wins over `input`
    // (the child's stdin never opens, so `-f -` reads nothing) -- stdio must be reopened to
    // 'pipe' for `input` to actually reach it.
    runBd(['comments', 'add', id, '-f', '-', '--json'], { input: text, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    console.error(`bw-phase.js: could not record phase "${phase}" on ${id} (continuing): ${e.message || e}`);
    process.exit(0);
  }
}

if (require.main === module) {
  main();
}

module.exports = { main, parseArgs, buildEvent, formatEvent, PHASES, EVENT_PREFIX, EVENT_VERSION };
