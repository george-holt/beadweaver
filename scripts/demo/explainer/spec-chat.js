#!/usr/bin/env node
'use strict';

/*
 * The explainer film's spec-driven session (bw-yhez; script.md section 3): a scripted stand-in for a Claude Code session,
 * filmed in a VS Code terminal by src/test/demo/explainerSections23.demo.ts, in the style of dale/plan-chat.js -- no model
 * runs, so every take films the same questions and the same spec.
 *
 *   node scripts/demo/explainer/spec-chat.js <bw-demo> --stages <file>
 *
 * It sits at an empty prompt until `<file>` holds a stage number, then plays each stage up to that number, once, in order:
 *
 *   1  types the user's request, a character at a time, and sends it
 *   2-7  the agent's two clarifying questions, each answered with one click: 2 asks the first, 3 answers it (Command line),
 *      4 asks the second, 5, 6 and 7 tick Greet by name, Choose a language and Say goodbye (Remember returning visitors stays unticked)
 *   8  the agent writes docs/spec.md (spec.js SPEC), which the take then opens in the editor
 *   9  types `/plan-epic from docs/spec.md` and sends nothing yet: the command sits at the prompt, so the take can hold on it
 *      while the viewer reads it (bw-zpxm)
 *   10 sends it and prints the plan, planned from the spec as it is now -- so it carries the line the user added -- ending
 *      on the one question (plan-epic.md:206-211)
 *
 * Only a `yes` after stage 10 creates anything (plan-epic.md:213): the epic and its eight pieces, then the ids read back.
 * Any other answer creates nothing. The process then stays at its prompt, as a session would, until stdin closes.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const spec = require('./spec');

const PROMPT = '❯ ';
const PLAN_COMMAND = '/plan-epic from docs/spec.md';
const SPEC_FILE = path.join('docs', 'spec.md');
/** The number of the last stage, and what each is (the header comment's list, one number per click the take logs). */
const LAST_STAGE = 10;
const STAGE = { request: 1, askPlatform: 2, answerPlatform: 3, askFeatures: 4, answerGreet: 5, answerLanguage: 6, answerGoodbye: 7, writeSpec: 8, command: 9, plan: 10 };

const crlf = (text) => text.replace(/\r?\n/g, '\r\n');
/**
 * The widest line the request is typed in, the prompt included: at the film's framings of the session (assemble.js
 * BEAT_SOURCES, the questions at 1.6x) the terminal shows about 128 columns, so a request run across the whole 4K
 * terminal was cut off at the frame's edge.
 */
const REQUEST_WIDTH = 100;

/** `text` as typed after the prompt: wrapped at a word to REQUEST_WIDTH, each later line indented under the prompt. */
function wrapRequest(text) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && PROMPT.length + `${last} ${word}`.length > REQUEST_WIDTH) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines.join('\n  ');
}

/**
 * Plays the session in `dir`, writing to `output`, until `input` closes. `stageFile` names the file read for the stage
 * number; `typeMs` is the delay between typed characters and `pauseMs` a beat between a dialog's answers (0 in tests).
 * `create(dir)` is what a `yes` runs. Resolves when `input` closes.
 */
function run(dir, { input = process.stdin, output = process.stdout, stageFile, typeMs = 22, pauseMs = 800, create = spec.importEpic } = {}) {
  const write = (text) => output.write(crlf(text));
  const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
  const typeOut = async (text) => {
    for (const ch of text) {
      output.write(ch === '\n' ? '\r\n' : ch);
      await sleep(typeMs);
    }
  };

  // A question's options as drawn, and one answer ticked in place (cursor up, rewrite the row, back down).
  const box = (q, on) => (q.multi ? (on ? '☑' : '☐') : on ? '◉' : '○');
  const ask = (q) => {
    write(`\n  ${q.header}\n  ${q.question}${q.multi ? '  (several allowed)' : ''}\n`);
    for (const o of q.options) write(`    ${box(q, false)} ${o}\n`);
  };
  const tick = (q, answer) => {
    const up = q.options.length - q.options.indexOf(answer);
    output.write(`\x1b[${up}A\r    ${box(q, true)} ${answer}\x1b[K\x1b[${up}B\r`);
  };
  const [platform, features] = spec.QUESTIONS;

  // The stages the take names one at a time, each on the narration's words, with the pointer on what it clicks.
  const stages = {
    async 1() {
      await typeOut(wrapRequest(spec.REQUEST));
      await sleep(pauseMs);
      write('\n\n● Before I build anything, two questions.\n');
    },
    async 2() {
      ask(platform);
    },
    async 3() {
      tick(platform, platform.answers[0]);
    },
    async 4() {
      ask(features);
    },
    async 5() {
      tick(features, features.answers[0]);
    },
    async 6() {
      tick(features, features.answers[1]);
    },
    async 7() {
      tick(features, features.answers[2]);
      await sleep(pauseMs);
      write(`\n● Got it: ${spec.QUESTIONS.map((q) => q.answers.join(', ')).join('; ')}.\n`);
    },
    async 8() {
      fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(dir, SPEC_FILE), spec.SPEC);
      write(`\n● Write(${SPEC_FILE.replace(/\\/g, '/')})\n  ⎿  Wrote ${spec.SPEC.trimEnd().split('\n').length} lines\n\n${PROMPT}`);
    },
    async 9() {
      await typeOut(PLAN_COMMAND);
    },
    async 10() {
      write('\n');
      const text = fs.readFileSync(path.join(dir, SPEC_FILE), 'utf8');
      if (!text.includes(spec.README_LINE)) {
        write('\n● docs/spec.md has no README line yet: add one to "What done looks like" and save it.\n');
        return;
      }
      write(`\n● Plan\n\n${spec.planText()}`);
      planned = true;
    },
  };

  let shown = 0;
  let planned = false;
  let running = false;
  let poll;
  const playStages = async () => {
    if (running) return;
    let named = 0;
    try {
      named = Number.parseInt(fs.readFileSync(stageFile, 'utf8'), 10) || 0;
    } catch {
      return; // not written yet
    }
    running = true;
    try {
      while (shown < Math.min(named, LAST_STAGE)) await stages[++shown]();
    } finally {
      running = false;
    }
  };
  write(`\n  ✻ Claude Code\n\n${PROMPT}`);
  poll = setInterval(() => void playStages(), 40);

  let created = false;
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input });
    rl.on('close', () => {
      clearInterval(poll);
      resolve();
    });
    rl.on('line', (line) => {
      if (created || !planned) return;
      if (line.trim().toLowerCase() !== 'yes') {
        write('Nothing created. Say yes when the plan is right.\n');
        return;
      }
      create(dir);
      created = true;
      const ids = spec.CHILDREN.map((c) => c.id).join(', ');
      write(`\n● Created ${spec.EPIC_ID} (epic) and ${ids}; read back with bd children ${spec.EPIC_ID}.\n`);
    });
  });
}

module.exports = { run, PROMPT, PLAN_COMMAND, SPEC_FILE, LAST_STAGE, STAGE, REQUEST_WIDTH, wrapRequest };

if (require.main === module) {
  const [dir, flag, stageFile] = process.argv.slice(2);
  if (!dir || flag !== '--stages' || !stageFile) {
    console.error('usage: node scripts/demo/explainer/spec-chat.js <bw-demo> --stages <file>');
    process.exit(2);
  }
  void run(dir, { stageFile });
}
