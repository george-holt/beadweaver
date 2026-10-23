#!/usr/bin/env node
'use strict';

/*
 * The Dale cut's section 3 (bw-dbjw.6), the parts the stand-in sessions and the verify gate share:
 *
 *   - the farewell bead's question, raised live through the real ask MCP server by fake-claude.js (BW_FAKE_LIVE_ASK)
 *     and answered in the Ask form;
 *   - the farewell() its session then commits, which says "Bye" where the bead asks for "Goodbye" (BW_FAKE_OUTPUT);
 *   - the gate check the verify step reruns in a fresh checkout (`node section3.js check`, set as
 *     beadweaver.lite.verifyCommands by sections.js), which catches it. The README bead commits no farewell.py and
 *     passes, so it is the one merged on its decision screen.
 *
 * The scripted sessions write nothing real; the check is a stand-in for `python -m pytest -q` (the demo machine need
 * not have Python), reading farewell.py's greeting rather than running it.
 */

const fs = require('node:fs');
const path = require('node:path');

const TOOL_USE_ID = 'toolu_dale_s3';
const ANSWER = 'Just goodbye';
const BROKEN_FAREWELL = 'def farewell(name):\n    return f"Bye, {name}!"\n';

function question(id) {
  return {
    questions: [
      {
        question: `${id}: should farewell() also wish the visitor a good evening after 6pm, or always just say goodbye?`,
        header: 'Farewell',
        multiSelect: false,
        options: [
          { label: ANSWER, description: 'farewell("Ada") is always "Goodbye, Ada!", as the criteria say.' },
          { label: 'Good evening after 6pm', description: 'Depends on the clock, so its test has to fix the time.' },
        ],
      },
    ],
  };
}

/** BW_FAKE_OUTPUT's value: the farewell bead commits the broken farewell.py instead of its scripted placeholder. */
function sessionOutputs(askBead) {
  return { [askBead]: { file: 'farewell.py', content: BROKEN_FAREWELL } };
}

/** The env the stand-in `claude` (fake-claude.js) reads: `askBead` asks live and commits the broken farewell; `lingers` keeps a bead in flight. */
function sessionEnv({ askBead, lingers = {} }) {
  return {
    BW_FAKE_LIVE_ASK: askBead,
    BW_FAKE_LIVE_ASK_INPUT: JSON.stringify(question(askBead)),
    BW_FAKE_LIVE_ASK_ID: TOOL_USE_ID,
    BW_FAKE_OUTPUT: JSON.stringify(sessionOutputs(askBead)),
    BW_FAKE_LINGERS: Object.entries(lingers)
      .map(([id, s]) => `${id}:${Math.round(s)}`)
      .join(','),
  };
}

/** The gate check over the checkout `dir`: `{ ok, lines }`, the lines being what it prints into the verify log. */
function checkFarewell(dir) {
  const file = path.join(dir, 'farewell.py');
  if (!fs.existsSync(file)) return { ok: true, lines: ['test_farewell: no farewell.py in this change, nothing to run', '0 failed'] };
  const m = /return f"(.*?)\{name\}(.*?)"/.exec(fs.readFileSync(file, 'utf8'));
  const got = m ? `${m[1]}Ada${m[2]}` : '(no greeting found)';
  const want = 'Goodbye, Ada!';
  if (got === want) return { ok: true, lines: ['test_farewell.py .', '1 passed'] };
  return { ok: false, lines: ['test_farewell.py F', `FAILED test_farewell: farewell("Ada") returned "${got}", expected "${want}"`, '1 failed'] };
}

/**
 * What section 3's events.json (capture-and-export.js, the section's own beads) must hold: two dispatched, the farewell
 * bead's verify failing, exactly one verify-pass and one merged, both the README bead's. The farewell bead's answered
 * question is not here: a live ask records no event (only a needs-input handoff does), so the demo proves it from the
 * session log and the Ask form instead (the human's call, 2026-10-23). Returns the failures; none means it holds.
 */
function checkSection3Events(events, { askBead, mergeBead }) {
  const of = (kind) => events.filter((e) => e.kind === kind);
  const failures = [];
  const dispatched = new Set(of('dispatched').map((e) => e.beadId));
  if (dispatched.size !== 2 || !dispatched.has(askBead) || !dispatched.has(mergeBead)) {
    failures.push(`expected 2 dispatched (${askBead}, ${mergeBead}); got ${[...dispatched].join(', ') || 'none'}`);
  }
  for (const [kind, id] of [['verify-pass', mergeBead], ['merged', mergeBead], ['verify-fail', askBead]]) {
    if (!of(kind).some((e) => e.beadId === id)) failures.push(`expected a ${kind} event for ${id}; got ${JSON.stringify(of(kind))}`);
  }
  for (const kind of ['verify-pass', 'merged']) {
    if (of(kind).length > 1) failures.push(`expected exactly one ${kind}; got ${of(kind).length}`);
  }
  return failures;
}

/** The verify command line sections.js sets: this file's `check`, run in the verify checkout. */
function checkCommand() {
  return `node "${__filename.replace(/\\/g, '/')}" check`;
}

module.exports = { TOOL_USE_ID, ANSWER, BROKEN_FAREWELL, question, sessionOutputs, sessionEnv, checkFarewell, checkCommand, checkSection3Events };

if (require.main === module && process.argv[2] === 'check') {
  const r = checkFarewell(process.cwd());
  for (const l of r.lines) console.log(l);
  process.exitCode = r.ok ? 0 : 1;
}
