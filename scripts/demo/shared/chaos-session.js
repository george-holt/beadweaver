#!/usr/bin/env node
'use strict';

/*
 * One pane of the terminal-chaos shot (bw-jfdv, flagship section 1): a scripted stand-in for an interactive `claude`
 * running in a scratch folder, or the `git branch` pane beside them. Nothing here does real work or spends quota; it
 * draws what four agents in four terminals look like to the person juggling them.
 *
 *   node chaos-session.js <kind> [--repo-name <name>]
 *
 * `working` kinds print their history and then keep a live spinner ticking (an agent still busy); `question` prints
 * its history, asks, and sits at its prompt waiting on stdin (the agent that has been waiting on its human);
 * `branches` prints `git branch` for the repo it runs in, then a bare prompt. Every kind stays alive until killed,
 * as a live session does. Output is plain text plus a few ANSI colours; no real paths, names or hosts.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const header = (folder) => [
  '╭──────────────────────────────────────╮',
  `│ ✻ Claude Code${' '.repeat(24)}│`,
  `│   cwd: ${`~/scratch/${folder}`.padEnd(30)}│`,
  '╰──────────────────────────────────────╯',
  '',
];

/** Each kind's scratch folder, what it was asked, and what it has done so far. */
const SCRIPTS = {
  export: {
    folder: 'invoice-export',
    state: 'working',
    elapsed: 7 * 60 + 41,
    lines: [
      '> Add CSV export to the invoices page',
      '',
      '● Read(src/invoices/InvoiceTable.tsx)',
      '  ⎿  Read 212 lines',
      '● Write(src/invoices/exportCsv.ts)',
      '  ⎿  Wrote 48 lines',
      '● Edit(src/invoices/InvoiceTable.tsx)',
      '  ⎿  Added an Export button to the toolbar',
      '● Bash(npm test -- invoices)',
      '  ⎿  14 passing, 1 failing: exportCsv quotes commas in names',
      '● Edit(src/invoices/exportCsv.ts)',
    ],
  },
  tests: {
    folder: 'flaky-checkout',
    state: 'working',
    elapsed: 23 * 60 + 5,
    lines: [
      '> The checkout tests pass locally but fail on CI. Find out why.',
      '',
      '● Bash(npm test -- checkout)',
      '  ⎿  31 passing',
      '● Read(.github/workflows/ci.yml)',
      '  ⎿  Read 64 lines',
      '● Grep("Date.now|new Date", src/checkout)',
      '  ⎿  Found 6 matches',
      '● Bash(TZ=UTC npm test -- checkout)',
      '  ⎿  29 passing, 2 failing: delivery window is off by one day',
      '● Read(src/checkout/deliveryWindow.ts)',
    ],
  },
  question: {
    folder: 'login-redirect',
    state: 'question',
    lines: [
      '> Fix the redirect loop after the session expires',
      '',
      '● Read(src/auth/session.ts)',
      '  ⎿  Read 140 lines',
      '● Grep("returnTo", src/)',
      '  ⎿  Found 4 matches in 2 files',
      '',
      'Two places set the return address, and they disagree. Before I change',
      'either: when a session expires, where should the person land after',
      'signing back in?',
      '',
      '  1. Back on the page they were on',
      '  2. Always on the home page',
      '  3. Something else',
      '',
    ],
  },
  refactor: {
    folder: 'settings-api',
    state: 'working',
    elapsed: 12 * 60 + 18,
    lines: [
      '> Move the settings endpoints onto the new router',
      '',
      '● Read(src/server/routes/settings.js)',
      '  ⎿  Read 188 lines',
      '● Write(src/server/router/settings.ts)',
      '  ⎿  Wrote 96 lines',
      '● Bash(npm run typecheck)',
      '  ⎿  3 errors in src/server/router/settings.ts',
      '● Edit(src/server/router/settings.ts)',
      '  ⎿  Typed the request bodies',
      '● Bash(npm run typecheck)',
    ],
  },
};

const KINDS = [...Object.keys(SCRIPTS), 'branches'];

/** The plain lines a kind prints before it settles. `branches` needs the repo's name, its branches and the current one. */
function transcript(kind, { repoName = 'repo', branches = [], current = 'main' } = {}) {
  if (kind === 'branches') {
    return [`${repoName} $ git branch`, ...[current, ...branches].sort().map((b) => (b === current ? `* ${b}` : `  ${b}`)), ''];
  }
  const s = SCRIPTS[kind];
  if (!s) throw new Error(`unknown kind ${kind}; one of ${KINDS.join(', ')}`);
  return [...header(s.folder), ...s.lines];
}

const ESC = '\x1b[';
/** Colours by line shape, so the transcripts stay plain text: tool calls green-dotted, results dim, the human's ask bold. */
function paint(line) {
  if (line.startsWith('● ')) return `${ESC}32m●${ESC}0m ${line.slice(2)}`;
  if (line.startsWith('  ⎿')) return `${ESC}2m${line}${ESC}0m`;
  if (line.startsWith('> ')) return `${ESC}1m${line}${ESC}0m`;
  if (/^[╭│╰]/.test(line)) return `${ESC}38;5;173m${line}${ESC}0m`;
  return line;
}

const clock = (s) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
const SPIN = ['✻', '✽', '✶', '✢', '·', '✢', '✶', '✽'];

function gitBranches(cwd) {
  const r = spawnSync('git', ['branch', '--format=%(refname:short)%09%(HEAD)'], { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git branch failed in ${cwd}: ${(r.stderr || '').trim()}`);
  const rows = r.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
  return { current: (rows.find(([, h]) => h === '*') || ['main'])[0], branches: rows.filter(([, h]) => h !== '*').map(([b]) => b) };
}

function main(argv) {
  const kind = argv[0];
  const ri = argv.indexOf('--repo-name');
  const repoName = ri >= 0 ? argv[ri + 1] : path.basename(process.cwd());
  const write = (s) => process.stdout.write(s);
  const lines = kind === 'branches' ? transcript(kind, { repoName, ...gitBranches(process.cwd()) }) : transcript(kind);
  write(lines.map(paint).join('\r\n') + '\r\n');

  if (kind === 'branches') {
    write(`${repoName} $ `);
  } else if (SCRIPTS[kind].state === 'question') {
    write(`${ESC}1m>${ESC}0m `);
  } else {
    let t = SCRIPTS[kind].elapsed;
    let i = 0;
    const tick = () => write(`\r${ESC}2K${ESC}38;5;173m${SPIN[i++ % SPIN.length]}${ESC}0m Working… ${ESC}2m(${clock(t++)} · esc to interrupt)${ESC}0m`);
    tick();
    setInterval(tick, 1000);
  }
  // Stay up as a live session does; stdin keeps the process alive and its keystrokes are ignored.
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { SCRIPTS, KINDS, transcript, paint };
