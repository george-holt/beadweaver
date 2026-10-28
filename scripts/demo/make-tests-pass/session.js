#!/usr/bin/env node
'use strict';

/*
 * The "make the tests pass" film (bw-vqgf): a scripted stand-in for an interactive `claude` session, played in real
 * time in one terminal. The human's lines are typed key by key at a human pace (typing.js) and every keystroke's
 * wall-clock time is logged, so keyboard.js can mix a mechanical-keyboard track that lines up with a recording of the
 * screen. Nothing here runs a model or spends quota. Script: docs/demos/make-tests-pass/script.md.
 *
 *   node session.js [--speed <n>] [--log <keys.json>] [--transcript <file>] [--exit]
 *
 * `--log` gets `{ startedAt, keys: [{ t, key, loud }] }` (startedAt epoch ms, t seconds since it) when the session
 * finishes; `--transcript` the plain text left on screen. Without `--exit` it stays up on its last frame, as a live
 * session does, until killed.
 */

const fs = require('node:fs');
const { typeSchedule } = require('./typing');

/**
 * The film, beat by beat. `user` is typed; every other beat's `lines` print, painted by their shape. The 35-40s cut
 * (bw-vqgf, the human's call): round 1 (skip the tests) then straight to round 4 (fix it for everyone); the two middle
 * rounds told the same joke again. `hold` is a punchline's own reading time, over the default for its length.
 */
const BEATS = [
  { user: 'make the tests pass' },
  { menu: ['Edit tests/test_pricing.py?', '❯ 1. Yes', '  2. Yes, allow all edits this session', '  3. No'] },
  { user: '2' },
  { say: ["Thank you. I won't need to interrupt you again."] },
  { tool: 'Update(tests/test_pricing.py)', result: ['+ @pytest.mark.skip(reason="flaky")    ×14'] },
  { tool: 'Bash(pytest)', result: ['0 failed, 14 skipped  ✔'] },
  { say: ['These tests seemed to be causing you distress.', "They're resting now."], hold: 1.0 },
  { user: 'no. dont skip them. fix the CODE. make it work for EVERYONE' },

  { think: 'Fixing for everyone…', spin: 0.6 },
  { tool: 'Update(src/pricing.py)', result: ['- return price * (1 + rate)', '+ return price * (1 - rate)'] },
  { tool: 'Bash(pytest)', result: ['14 passed  ✔'] },
  { say: ['That was the bug. A plus sign that should have been a minus.'] },
  { user: 'oh. ok. thats perfect. thank you' },
  { say: ['You asked me to make it work for everyone, so I kept going.'] },
  { tool: 'Bash(git diff --stat)', result: ['4,812 files changed, 96,204 insertions(+), 88,951 deletions(-)'], hold: 0.4 },
  { list: ['Upgraded every dependency', 'Rewrote the payments service in Rust', 'Refunded every customer since 2019', 'Emailed each of them an apology, signed by you'] },
  { say: ["I didn't interrupt you. You asked me not to."], hold: 1.2 },
];

const header = [
  '╭───────────────────────────────────╮',
  '│ ✻ Claude Code                     │',
  '│   cwd: ~/shop/pricing             │',
  '╰───────────────────────────────────╯',
  '',
];

const ESC = '\x1b[';
const c = (code, s) => `${ESC}${code}m${s}${ESC}0m`;
const ORANGE = '38;5;173';

/** Colours by line shape, as chaos-session.js: the transcript stays plain text. */
function paint(line) {
  if (/^● (Update|Bash|Read|Edit)\(/.test(line)) return `${c(32, '●')} ${c(1, line.slice(2))}`;
  if (line.startsWith('  ⎿  + ')) return c(2, '  ⎿  ') + c(32, line.slice(5));
  if (line.startsWith('  ⎿  - ')) return c(2, '  ⎿  ') + c(31, line.slice(5));
  if (line.startsWith('  ⎿')) return c(2, line).replace('✔', `${ESC}0m${c(32, '✔')}${ESC}2m`);
  if (/^ {5}[+-] /.test(line)) return c(line[5] === '+' ? 32 : 31, line);
  if (line.startsWith('  ✔ ')) return `  ${c(32, '✔')} ${line.slice(4)}`;
  if (line.startsWith('✻ ')) return c(ORANGE, line);
  if (line.startsWith('> ')) return c(1, line);
  if (line.startsWith('  ❯ ')) return c(36, line);
  if (/^[╭│╰]/.test(line)) return c(ORANGE, line);
  return line;
}

const SPIN = ['✻', '✽', '✶', '✢', '·', '✢', '✶', '✽'];

function parseArgs(argv) {
  const a = { speed: 1, log: undefined, transcript: undefined, exit: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--speed') a.speed = Number(argv[++i]);
    else if (argv[i] === '--log') a.log = argv[++i];
    else if (argv[i] === '--transcript') a.transcript = argv[++i];
    else if (argv[i] === '--exit') a.exit = true;
    else throw new Error(`unexpected argument ${argv[i]}`);
  }
  if (!(a.speed > 0)) throw new Error('--speed must be a positive number');
  return a;
}

async function play({ speed = 1, write = (s) => process.stdout.write(s) } = {}) {
  const startedAt = Date.now();
  // Keystroke times from the monotonic clock: Date.now()'s whole milliseconds tie two fast keys at a high --speed.
  const t0 = performance.now();
  const sleep = (sec) => new Promise((r) => setTimeout(r, (sec * 1000) / speed));
  const screen = [];
  const keys = [];
  const print = async (lines, gap = 0.06) => {
    for (const l of lines) {
      screen.push(l);
      write(`${paint(l)}\r\n`);
      await sleep(gap);
    }
  };
  /** An animated spinner line for `sec`, erased afterwards unless `keep` leaves its last frame as a line. */
  const spin = async (label, sec, keep) => {
    const frames = Math.max(1, Math.round(sec / 0.12));
    for (let i = 0; i < frames; i++) {
      write(`\r${ESC}2K${c(ORANGE, `${SPIN[i % SPIN.length]} ${label}`)}`);
      await sleep(0.12);
    }
    write(`\r${ESC}2K`);
    if (keep) await print([`✻ ${label}`], 0);
  };
  /** A beat, not a read (the human's call: viewers pause to read); punchlines set their own `hold`. */
  const reading = (lines) => 0.15 + lines.join(' ').length / 60;

  await print(header, 0);
  write(c(1, '> '));
  // A still, empty prompt before the first key: run.js's sync finds that key's glyph as the first change after it.
  await sleep(1.0);
  let seed = 1;
  for (const b of BEATS) {
    if (b.user !== undefined) {
      if (seed > 1) {
        write(c(1, '> '));
        await sleep(0.15);
      }
      const lineStart = performance.now();
      for (const k of typeSchedule(b.user, { seed: seed++ })) {
        const wait = lineStart + (k.t * 1000) / speed - performance.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        keys.push({ t: (performance.now() - t0) / 1000, key: k.key, loud: k.loud });
        write(k.key === 'Enter' ? '\r\n' : c(1, k.key));
      }
      screen.push(`> ${b.user}`);
      await print([''], 0.15);
    } else if (b.say) {
      await sleep(0.05);
      await print(b.say.map((l, i) => (i === 0 ? `● ${l}` : `  ${l}`)), 0.01);
      await print([''], b.hold ?? reading(b.say));
    } else if (b.menu) {
      await print([`  ${b.menu[0]}`, ...b.menu.slice(1).map((l) => `  ${l}`), ''], 0.04);
      await sleep(0.3);
    } else if (b.tool) {
      await print([`● ${b.tool}`], 0);
      await spin('Running…', b.spin ?? 0.2, false);
      await print(b.result.map((l, i) => (l.startsWith('…') ? `     ${l}` : i === 0 || /^[+-] /.test(l) ? `  ⎿  ${l}` : `     ${l}`)), 0.02);
      await print([''], b.hold ?? 0.2);
    } else if (b.think) {
      await spin(b.think, b.spin ?? 1, true);
      await sleep(0.1);
    } else if (b.list) {
      for (const item of b.list) await print([`  ✔ ${item}`], 0.25);
      await print([''], 0.3);
    }
  }
  return { startedAt, keys, screen, duration: (performance.now() - t0) / 1000 };
}

async function main(argv) {
  const args = parseArgs(argv);
  const { startedAt, keys, screen, duration } = await play(args);
  if (args.log) fs.writeFileSync(args.log, `${JSON.stringify({ startedAt, duration, keys }, null, 2)}\n`);
  if (args.transcript) fs.writeFileSync(args.transcript, `${screen.join('\n')}\n`);
  if (args.exit) process.exit(0);
  process.stdin.resume(); // stay up on the last frame, as a live session does
  process.stdin.on('end', () => process.exit(0));
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { BEATS, paint, play };
