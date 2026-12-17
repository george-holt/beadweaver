'use strict';

/*
 * A scripted session's question asked the way a Lite session asks since bw-eptd.7: in its own terminal, with no broker
 * and no Ask form (docs/design/dispatch-views.md 4.11). The cockpit learns the session is waiting on the human from
 * Claude Code's own session file, `<CLAUDE_CONFIG_DIR>/sessions/<pid>.json` with `status: "waiting"`
 * (src/dispatch/claudeSessions.ts), shows the bead as Waiting on you · Question, and Talk brings the terminal forward,
 * where the human types the number of an option. Used by fake-claude.js's BW_FAKE_TERMINAL_ASK (bw-zdzd.5). A demo
 * must point CLAUDE_CONFIG_DIR at a temp directory: this writes there.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const look = require('./claude-look');

/** Writes this session's Claude Code session file (pid, sessionId, cwd, status); returns its path. */
function writeSessionFile({ configDir, pid, sessionId, cwd, status }) {
  const dir = path.join(configDir, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, sessionId, cwd, status }));
  return file;
}

/**
 * The session's transcript, ending on the assistant's AskUserQuestion call, where Claude Code keeps it
 * (`<config>/projects/<cwd with every non-alphanumeric as ->/<session>.jsonl`, src/dispatch/sessionTranscript.ts
 * transcriptPath). Since bw-tagp a `waiting` session whose transcript does not end on an assistant turn is a turn that died
 * mid-request, so the bead reads Stopped, not Waiting on you (the sections 4-7 take stayed Working on its question, bw-yhez).
 */
function writeTranscript({ configDir, cwd, sessionId, input }) {
  const file = path.join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rows = [
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Start the bead.' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_ask_${sessionId}`, name: 'AskUserQuestion', input }] } },
  ];
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
}

/**
 * The question as a real Claude Code session shows it (claude-look.js, the one renderer every scripted Claude window in the
 * film shares, bw-cajp): the dialog's tab strip with the header, the question, each option numbered under its description, and
 * the dialog's own footer. The number typed and Enter pick the option, as pickAnswer reads it.
 */
function renderQuestion(input, width = 100) {
  const q = input.questions[0];
  return look.questionLines({
    width,
    tabs: [{ label: q.header, done: false }],
    active: 0,
    question: { text: q.question, options: q.options, multi: q.multiSelect === true, cursor: 0, ticked: [] },
  });
}

/** The option label a typed `line` picks (its number, or its label), or undefined. */
function pickAnswer(input, line) {
  const options = input.questions[0].options;
  const t = String(line).trim();
  const n = Number(t);
  if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].label;
  return options.find((o) => o.label.toLowerCase() === t.toLowerCase())?.label;
}

/**
 * Asks `input` (an AskUserQuestion input) in this terminal: the session file says `waiting` while it waits, `busy`
 * once answered. `say` logs; `ask` reads one line (stdin by default). Resolves to the chosen label.
 */
async function terminalAsk({ input, configDir, pid, sessionId, cwd, say, ask = askStdin }) {
  writeTranscript({ configDir, cwd, sessionId, input });
  writeSessionFile({ configDir, pid, sessionId, cwd, status: 'waiting' });
  // A clear screen first, as Claude Code's own question takes its terminal: the launch's long command line scrolls away.
  const draw = () => {
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
    for (const l of renderQuestion(input, process.stdout.columns || 100)) console.log(l);
  };
  draw();
  // Redrawn when the terminal is resized, as Claude Code's own dialog is: it is drawn while the session's terminal is hidden and
  // small, and shown, and made bigger, later; without this its top rows were left behind in the scrollback (bw-cajp).
  // Node on Windows is never told a pseudo-terminal was resized (neither 'resize' nor a poll of columns and rows changed when the
  // film's terminal was made bigger), so the dialog cannot redraw itself. A blank line, an Enter pressed on nothing, draws it again:
  // the take sends one once the panel is shown and made bigger (bw-cajp).
  const redraw = () => draw();
  process.stdout.on('resize', redraw);
  say(`asking in its terminal: ${input.questions[0].question}`);
  let answer;
  while (answer === undefined) {
    const line = await ask();
    if (String(line).trim() === '') {
      redraw();
    }
    answer = pickAnswer(input, line);
  }
  process.stdout.off('resize', redraw);
  writeSessionFile({ configDir, pid, sessionId, cwd, status: 'busy' });
  for (const l of look.answeredLines([[input.questions[0].question, answer]])) console.log(l);
  say(`the human answered in the terminal: ${answer}`);
  return answer;
}

function askStdin() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin });
    rl.once('line', (line) => {
      rl.close();
      resolve(line);
    });
  });
}

module.exports = { writeSessionFile, writeTranscript, renderQuestion, pickAnswer, terminalAsk };
