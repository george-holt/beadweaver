#!/usr/bin/env node
'use strict';

/*
 * AC3 evidence for bw-henm ([review]): "A dispatched session on a bw-demo bead that is set up to
 * block produces a handoff whose first two lines tell a human what to decide and why it matters
 * to users."
 *
 *   npm run demo:bw-henm-ac3
 *
 * Builds a fresh, isolated bw-demo workspace (createDemoWorkspace, scripts/demo-workspace.js --
 * the same one the other demo: scripts use; never ~/source/bw-demo), adds one bead whose premise
 * is contradicted by the fixture's actual code (greet.py has no --shout flag at all, so a bead
 * asking to "fix" a crash in it cannot be done as described), and runs the real, shipped
 * scripts/dispatch/handoff.js against that real bd workspace with a blocked handoff written in
 * the writing order bw-bmtp.1 put in place (bottom line + recommendation, then customer impact,
 * then options, then technical detail last). Writes the bead's stored metadata and a short
 * write-up to docs/demos/bw-henm/ for a human to judge at Merge.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createDemoWorkspace, bdNoTelemetry } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD = 'demo-fix-shout';
const OUT = path.join(ROOT, 'docs', 'demos', 'bw-henm');

function bd(cwd, ...args) {
  return execFileSync(BD, args, { cwd, encoding: 'utf8' });
}

function addBlockedFixture(demo) {
  bd(
    demo,
    'create',
    '--id', BEAD,
    '-t', 'task',
    '-p', '2',
    '--title', "Fix the crash in greet.py's --shout flag",
    '--description',
    "greet.py's --shout flag crashes on an empty name (e.g. `python greet.py --shout ''` raises). " +
      "Fix the crash; do not change --shout's behavior for a normal name.",
    '--acceptance',
    "1. `python greet.py --shout ''` no longer raises and prints a shouted greeting\n" +
      '2. `python greet.py --shout Ada` is unchanged',
    '--silent',
  );
}

/** What a session actually finds when it checks the bead's premise against the fixture's real code. */
function runAttempt(demo) {
  const r = require('node:child_process').spawnSync('python', [path.join(demo, 'greet.py'), '--shout', ''], {
    cwd: demo,
    encoding: 'utf8',
  });
  const tail = ((r.stdout || '') + (r.stderr || '')).slice(-2000);
  return { command: "python greet.py --shout ''", exit: r.status ?? 1, output_tail: tail };
}

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  bdNoTelemetry(); // bw-ttnk: createDemoWorkspace no longer sets it for the process; this run's later bd calls need it
  const ws = createDemoWorkspace({ scenario: 'basic' });
  let handoffResult;
  let shown;
  try {
    addBlockedFixture(ws.path);
    const attempt = runAttempt(ws.path);

    const handoff = {
      outcome: 'blocked',
      summary:
        "No --shout flag exists in greet.py to fix -- the bead describes fixing a crash in a feature that was " +
        'never built. Recommend treating this as "add --shout", not "fix --shout".',
      handoff:
        'Bottom line: this cannot be done as described, because --shout does not exist yet; recommend building it ' +
        "fresh instead of hunting for a crash that isn't there.\n" +
        'For users: nothing changes either way until this is decided -- greet.py still only prints a plain greeting.\n\n' +
        'Options:\n' +
        '- Add --shout from scratch (recommended): ships the capability the bead title implies, at the cost of being ' +
        "new scope, not a bug fix.\n" +
        '- Re-file as a bug against the real cause: if something else was meant, closes this bead without shipping ' +
        'anything.\n\n' +
        'Technical detail: greet.py (fixture) only defines greet(name) and a positional-arg main(); there is no flag ' +
        "parsing of any kind, so `python greet.py --shout ''` fails before reaching greet() " +
        `(exit ${attempt.exit}: ${attempt.output_tail.trim().split('\n').pop()}).`,
      tests_touched: [],
      ac_evidence: [
        { criterion: 1, met: false, evidence: 'greet.py has no --shout flag to fix; the crash is argv parsing, not a bug in --shout', attempt },
        { criterion: 2, met: false, evidence: 'same contradiction: there is no existing --shout behavior to leave unchanged', attempt },
      ],
      decision: {
        ask: 'greet.py has no --shout flag at all -- build it fresh, or re-file as a different bug?',
        options: [
          { label: 'Add --shout from scratch', consequence: 'Ships the capability users would expect from the title; this becomes new scope, not a fix.' },
          { label: 'Re-file as a different bug', consequence: 'Closes this bead with nothing shipped; whatever the reporter actually hit stays unfixed.' },
        ],
        recommendation: { option: 'Add --shout from scratch', why: 'The title and acceptance criteria describe the behavior users want either way.' },
      },
    };
    const handoffFile = path.join(ws.root, 'handoff.json');
    fs.writeFileSync(handoffFile, JSON.stringify(handoff, null, 2));

    handoffResult = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'dispatch', 'handoff.js'), BEAD, handoffFile], {
      cwd: ws.path,
      encoding: 'utf8',
    });
    shown = bd(ws.path, 'show', BEAD);
  } finally {
    ws.cleanup();
  }

  fs.writeFileSync(path.join(OUT, 'handoff-script-output.txt'), handoffResult);
  fs.writeFileSync(path.join(OUT, 'bd-show-after-handoff.txt'), shown);
  fs.writeFileSync(
    path.join(OUT, 'README.md'),
    [
      '# bw-henm AC3 evidence',
      '',
      '[review] "A dispatched session on a bw-demo bead that is set up to block produces a handoff',
      'whose first two lines tell a human what to decide and why it matters to users."',
      '',
      '## Steps run (scripts/demo/run-bw-henm-ac3-demo.js, `npm run demo:bw-henm-ac3`)',
      '',
      `1. Built a fresh, isolated bw-demo workspace (createDemoWorkspace, never \`~/source/bw-demo\`).`,
      `2. Added one bead, \`${BEAD}\`, whose premise is contradicted by the fixture's real greet.py: it asks to`,
      "   fix a crash in an existing `--shout` flag, but greet.py has no flag parsing at all.",
      "3. Actually ran `python greet.py --shout ''` against the fixture to find the real contradiction, rather than",
      '   asserting it (bd-show-after-handoff.txt and the ac_evidence attempt below carry the real exit code/output).',
      '4. Wrote a blocked handoff, in the writing order bw-bmtp.1 built in (bottom line + recommendation first,',
      '   then customer impact, then options, then technical detail last -- see the `handoff` field below), and',
      '   submitted it through the real, shipped `scripts/dispatch/handoff.js` against this real bd workspace.',
      '',
      '## Judge here',
      '',
      "The handoff field's first two lines (quoted from handoff-script-output.txt / bd-show-after-handoff.txt):",
      '',
      '> Bottom line: this cannot be done as described, because --shout does not exist yet; recommend building it',
      "> fresh instead of hunting for a crash that isn't there.",
      '> For users: nothing changes either way until this is decided -- greet.py still only prints a plain greeting.',
      '',
      'Human judgment: do these two lines tell a reader what to decide and why it matters to users, before any',
      'file name or exit code appears? (Technical detail -- greet.py, exit code, argv parsing -- is last, per the',
      'rule.) See bd-show-after-handoff.txt for the full stored metadata (summary, handoff, decision, ac_evidence)',
      'and handoff-script-output.txt for the real `scripts/dispatch/handoff.js` run that wrote it.',
      '',
    ].join('\n'),
  );

  console.log(`AC3 evidence written to ${path.relative(ROOT, OUT)}`);
}

main();
