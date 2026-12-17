#!/usr/bin/env node
'use strict';

/*
 * The explainer film's spec-driven session (bw-yhez; script.md section 3): a scripted stand-in for a Claude Code session,
 * filmed in a VS Code terminal by src/test/demo/explainerSections23.demo.ts, in the style of dale/plan-chat.js -- no model
 * runs, so every take films the same questions and the same spec. It is drawn by scripts/demo/claude-look.js, the one renderer
 * every scripted Claude window in the film shares, from what a real Claude Code session prints (bw-cajp).
 *
 *   node scripts/demo/explainer/spec-chat.js <bw-demo> --stages <file>
 *
 * It sits at an empty input box until `<file>` holds a stage number, then plays each stage up to that number, once, in order:
 *
 *   1  types the user's request into the input box and sends it; the session is "Pondering"
 *   2  the question dialog, on its first question (Platform)
 *   3  Command line picked: the dialog moves to its second question (Features), Platform ticked in its tab strip
 *   4  (nothing: the second question is already up; the stage is kept so a take's clicks stay one per stage)
 *   5-7 Greet by name, Choose a language and Say goodbye ticked, one at a time (Remember returning visitors stays unticked);
 *      after the last the dialog goes to Submit, submits, and "Answered Claude's questions" stays in the transcript
 *   8  the agent writes docs/spec.md (spec.js SPEC): the Write tool's result and a short message, which the take then opens
 *   9  types `/plan-epic from docs/spec.md` into the input box and sends nothing yet, so the take can hold on it (bw-zpxm)
 *   10 sends it and prints the plan, planned from the spec as it is now -- so it carries the line the user added -- ending
 *      on the one question (plan-epic.md:206-211)
 *
 * Only a `yes` after stage 10 creates anything (plan-epic.md:213): the epic and its eight pieces, then the ids read back.
 * Any other answer creates nothing. The process then stays at its input box, as a session would, until stdin closes.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const spec = require('./spec');
const look = require('../claude-look');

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
  const width = output.columns || REQUEST_WIDTH;
  const write = (text) => output.write(crlf(text));
  const lines = (ls) => write(`${ls.join('\n')}\n`);
  const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

  // The input box: a rule, the `❯` row (the typed lines), a rule and the mode line. While it is up the cursor rests on the last
  // typed row, so what the user types, and what the terminal echoes of a `yes`, lands in it.
  let typed = null; // the box's typed lines while it is on screen, else null
  const drawBox = (rows = ['']) => {
    typed = rows;
    const body = rows.map((r, i) => `${i === 0 ? '❯ ' : '  '}${r}`);
    const [top, , bottom, mode] = look.inputBoxLines(width);
    output.write(crlf([top, ...body, bottom, mode].join('\n')));
    output.write(`\x1b[2A\r\x1b[${body[body.length - 1].length}C`);
  };
  /** Takes the box off the screen. `echoed`: the terminal has echoed an Enter, so the cursor is one row lower. */
  const eraseBox = ({ echoed = false } = {}) => {
    if (!typed) return;
    const up = typed.length + (echoed ? 1 : 0);
    output.write(`\x1b[${up}A\r\x1b[J`);
    typed = null;
  };
  const typeInBox = async (text) => {
    const rows = text.split('\n').map((r) => r.replace(/^ {2}/, ''));
    if (!typed) drawBox(['']);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\n') {
        const have = typed.slice();
        have.push('');
        eraseBox();
        drawBox(have);
        i += 2; // the two spaces that indent the next line under the prompt
        continue;
      }
      typed[typed.length - 1] += ch;
      output.write(ch);
      await sleep(typeMs);
    }
    return rows;
  };

  // What stays on screen under the transcript while the model works: erased when the next thing arrives.
  let transientRows = 0;
  const clearTransient = () => {
    if (transientRows) output.write(`\x1b[${transientRows}A\r\x1b[J`);
    transientRows = 0;
  };

  // The question dialog is redrawn in place, as Claude Code redraws it.
  let dialogRows = 0;
  const showDialog = (ls) => {
    if (dialogRows) output.write(`\x1b[${dialogRows}A\r\x1b[J`);
    lines(ls);
    dialogRows = ls.length;
  };
  const clearDialog = () => {
    if (dialogRows) output.write(`\x1b[${dialogRows}A\r\x1b[J`);
    dialogRows = 0;
  };

  const [platform, features] = spec.QUESTIONS;
  const tabs = (platformDone, featuresDone) => [
    { label: platform.header, done: platformDone },
    { label: features.header, done: featuresDone },
  ];
  const opts = (q) => q.options.map((label) => ({ label, description: spec.OPTION_DESCRIPTIONS[label] }));
  const platformDialog = () => look.questionLines({ width, tabs: tabs(false, false), active: 0, question: { text: platform.question, options: opts(platform), multi: false, cursor: 0, ticked: [] } });
  const ticked = [];
  const featuresDialog = (cursor) => look.questionLines({ width, tabs: tabs(true, false), active: 1, question: { text: features.question, options: opts(features), multi: true, cursor, ticked } });
  const submitDialog = () => look.submitLines({ width, tabs: tabs(true, true), answers: [[platform.header, platform.answers.join(', ')], [features.header, features.answers.join(', ')]] });
  const answersSummary = () => look.answeredLines([[platform.question, platform.answers.join(', ')], [features.question, features.answers.join(', ')]]);

  /** The transcript so far ends with the sent prompt; the session then shows `word` until something replaces it. */
  const pondering = (word) => {
    lines(look.spinnerLines(word));
    transientRows = 2;
  };

  // The stages the take names one at a time, each on the narration's words, with the pointer on what it clicks.
  const stages = {
    async 1() {
      const wrapped = await typeInBox(wrapRequest(spec.REQUEST));
      await sleep(pauseMs);
      eraseBox();
      lines(look.promptEchoLines(wrapped.join('\n')));
      write('\n');
      pondering('Pondering');
      drawBox();
    },
    async 2() {
      eraseBox();
      clearTransient();
      showDialog(platformDialog());
    },
    async 3() {
      await sleep(pauseMs / 2); // Command line, highlighted, taken: the dialog moves on to its second question
      showDialog(featuresDialog(0));
    },
    async 4() {
      // The second question went up with the first one's answer: nothing to draw.
    },
    async 5() {
      ticked.push(features.answers[0]);
      showDialog(featuresDialog(features.options.indexOf(features.answers[0])));
    },
    async 6() {
      ticked.push(features.answers[1]);
      showDialog(featuresDialog(features.options.indexOf(features.answers[1])));
    },
    async 7() {
      ticked.push(features.answers[2]);
      showDialog(featuresDialog(features.options.indexOf(features.answers[2])));
      await sleep(pauseMs);
      showDialog(submitDialog());
      await sleep(pauseMs);
      clearDialog();
      lines(answersSummary());
      pondering('Writing');
      drawBox();
    },
    async 8() {
      eraseBox();
      clearTransient();
      fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(dir, SPEC_FILE), spec.SPEC);
      lines(look.writeLines(SPEC_FILE.replace(/\\/g, '/'), spec.SPEC));
      lines(look.messageLines('I wrote docs/spec.md from your answers.'));
      write('\n');
      lines([look.doneLine(6), '']);
      drawBox();
    },
    async 9() {
      await typeInBox(PLAN_COMMAND);
    },
    async 10() {
      eraseBox();
      lines(look.promptEchoLines(PLAN_COMMAND));
      write('\n');
      const text = fs.readFileSync(path.join(dir, SPEC_FILE), 'utf8');
      if (!text.includes(spec.README_LINE)) {
        lines(look.messageLines('docs/spec.md has no README line yet: add one to "What done looks like" and save it.'));
        write('\n');
        drawBox();
        return;
      }
      lines(look.messageLines('Plan'));
      write(`\n${spec.planText()}\n`);
      planned = true;
      drawBox();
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
  lines(['', ...look.headerLines(dir)]);
  drawBox();
  poll = setInterval(() => void playStages(), 40);

  let created = false;
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input });
    rl.on('close', () => {
      clearInterval(poll);
      resolve();
    });
    rl.on('line', (line) => {
      if (created || !planned || running) return;
      const answer = line.trim();
      // The terminal echoed the Enter: the box is one row lower than the cursor's row, and is replaced by what was said.
      eraseBox({ echoed: input.isTTY === true });
      lines(look.promptEchoLines(answer));
      write('\n');
      if (answer.toLowerCase() !== 'yes') {
        lines(look.messageLines('Nothing created. Say yes when the plan is right.'));
        write('\n');
        drawBox();
        return;
      }
      create(dir);
      created = true;
      const ids = spec.CHILDREN.map((c) => c.id).join(', ');
      lines(look.messageLines(`Created ${spec.EPIC_ID} (epic) and ${ids}; read back with bd children ${spec.EPIC_ID}.`));
      write('\n');
      drawBox();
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
