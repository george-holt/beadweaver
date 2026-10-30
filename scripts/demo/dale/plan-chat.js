#!/usr/bin/env node
'use strict';

/*
 * The Dale cut's planning chat (bw-vjtr; docs/demos/flagship-dale/script.md 1:15-2:10): a scripted stand-in for a
 * `claude` session running /plan-epic, filmed in a VS Code terminal by src/test/demo/daleSections02.demo.ts.
 *
 *   node scripts/demo/dale/plan-chat.js <bw-demo>
 *
 * It shows the plan the way /plan-epic's Step 7 does (.claude/commands/plan-epic.md:206-211) -- the epic with its
 * Customer value first, every child with its acceptance criteria, the one blocks edge -- and asks once. Only a `yes`
 * creates anything (:213): the epic and its children, open, as seed.js importDale writes them, then the ids read back
 * (:222-223). Any other answer creates nothing and waits again. The process then stays at its prompt, as a session
 * would, until stdin closes.
 *
 * `--stages <file>` (the explainer film, bw-zdzd.9) prints the plan a piece at a time as the file names each piece.
 */

const fs = require('node:fs');
const readline = require('node:readline');
const { EPIC, CHILDREN, importDale } = require('./seed');

const PROMPT = '> /plan-epic from docs/design.md';
const QUESTION = `Create the epic and these ${CHILDREN.length} beads? (yes / no)`;

const indent = (text, pad) => text.split('\n').map((l) => `${pad}${l}`).join('\n');

/**
 * The plan in the pieces the explainer film prints it in (bw-zdzd.9): the epic with its Customer value, one per child
 * with its criteria, then the blocks edge and the question. Joined, they are planText.
 */
function planStages() {
  const [customerValue, ...rest] = EPIC.description.split('\n\n');
  const epic = [
    PROMPT,
    '',
    `● Plan: epic ${EPIC.id} "${EPIC.title}"`,
    '',
    indent(customerValue, '  '),
    indent(rest.filter((p) => !p.startsWith('Untracked paths:')).join('\n\n'), '  '),
    '',
  ];
  const edges = CHILDREN.filter((c) => c.after).map((c) => `${c.id} blocked by ${c.after}`);
  return [
    `${epic.join('\n')}\n`,
    ...CHILDREN.map((c) => `  ${c.id}  ${c.title}\n${indent(c.acceptance, '      ')}\n\n`),
    `  Blocks: ${edges.join('; ')}\n\n${QUESTION}\n`,
  ];
}

/** The plan as the session prints it, ending on the one question. */
function planText() {
  return planStages().join('');
}

/**
 * Prints the plan to `output`, then reads answers from `input` until one is `yes`, which runs `create(dir)` once.
 * Resolves when `input` closes. With `stageFile`, each of planStages is printed only once that file holds its number
 * (1-based) or a later one, so a filmed scenario can print the plan on its narration's words.
 */
function main(dir, { input = process.stdin, output = process.stdout, create = importDale, stageFile } = {}) {
  // A terminal wants CRLF; a test's stream does not mind it.
  const write = (text) => output.write(text.replace(/\r?\n/g, '\r\n'));
  const stages = planStages();
  let shown = 0;
  let poll;
  if (!stageFile) {
    write(planText());
    shown = stages.length;
  } else {
    poll = setInterval(() => {
      let named = 0;
      try {
        named = Number.parseInt(fs.readFileSync(stageFile, 'utf8'), 10) || 0;
      } catch {
        return; // not written yet
      }
      while (shown < Math.min(named, stages.length)) write(stages[shown++]);
      if (shown === stages.length) clearInterval(poll);
    }, 40);
  }
  let created = false;
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input });
    rl.on('close', () => clearInterval(poll));
    rl.on('line', (line) => {
      if (created) return;
      if (line.trim().toLowerCase() !== 'yes') {
        write('Nothing created. Say yes when the plan is right.\n');
        return;
      }
      create(dir);
      created = true;
      const ids = CHILDREN.map((c) => c.id).join(', ');
      write(`\n● Created ${EPIC.id} (epic) and ${ids}; read back with bd children ${EPIC.id}.\n`);
    });
    rl.on('close', resolve);
  });
}

module.exports = { main, planText, planStages, PROMPT, QUESTION };

if (require.main === module) {
  const [dir, flag, stageFile] = process.argv.slice(2);
  if (!dir || (flag !== undefined && (flag !== '--stages' || !stageFile))) {
    console.error('usage: node scripts/demo/dale/plan-chat.js <bw-demo> [--stages <file>]');
    process.exit(2);
  }
  main(dir, { stageFile });
}
