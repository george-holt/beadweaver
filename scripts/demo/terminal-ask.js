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

/** The question as the terminal shows it: header, question, each option numbered with its description, the prompt. */
function renderQuestion(input) {
  const q = input.questions[0];
  return [
    '',
    `● ${q.header}`,
    `  ${q.question}`,
    '',
    ...q.options.flatMap((o, i) => [`  ${i + 1}. ${o.label}`, `     ${o.description}`]),
    '',
    `  Type a number (1-${q.options.length}) and press Enter:`,
  ];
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
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  for (const l of renderQuestion(input)) console.log(l);
  say(`asking in its terminal: ${input.questions[0].question}`);
  let answer;
  while (answer === undefined) {
    answer = pickAnswer(input, await ask());
  }
  writeSessionFile({ configDir, pid, sessionId, cwd, status: 'busy' });
  console.log(`  ✓ ${answer}`);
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
