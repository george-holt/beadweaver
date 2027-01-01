'use strict';
// Run: node --test scripts/kit/decision-contract.test.js
// bw-gjtv: the user decides, agent drafts, Merge approves. Every session contract must say so, and none may go back
// to forbidding agent to write a decision-log entry (which made a bead naming one stop to ask which rule wins).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { stealthDispatchContract } = require('./stealth-contract.js');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Contracts are wrapped prose: compare them with line breaks and runs of spaces flattened. */
const flat = (text) => text.replace(/\s+/g, ' ');

const CONTRACTS = {
  'kit/commands/bead.md': () => read('kit/commands/bead.md'),
  '.claude/commands/bead.md': () => read('.claude/commands/bead.md'),
  '.claude/commands/bw-dispatch.md': () => read('.claude/commands/bw-dispatch.md'),
  'pack/agents/bw-worker/prompt.template.md': () => read('pack/agents/bw-worker/prompt.template.md'),
  'pack/formulas/mol-bw-work.toml': () => read('pack/formulas/mol-bw-work.toml'),
  'the stealth contract': () => stealthDispatchContract(read('.claude/commands/bw-dispatch.md')),
};

const OLD_PROHIBITION = [
  /never write a decision/i,
  /instead of writing (an entry|one)/i,
  /write nothing about it into the repo/i,
];

for (const [name, load] of Object.entries(CONTRACTS)) {
  test(`${name}: carries no prohibition on writing a decision-log entry`, () => {
    for (const old of OLD_PROHIBITION) {
      assert.doesNotMatch(flat(load()), old);
    }
  });

  test(`${name}: an entry the bead names is written without asking and named in the handoff for Merge`, () => {
    assert.match(flat(load()), /acceptance criteria or description name a decision-log entry to write or amend, write it without asking/i);
    assert.match(flat(load()), /name it in the (handoff|close reason)[^.]*for (the user's )?review at Merge/i);
  });

  test(`${name}: a candidate the bead did not name is asked first, then written by agent`, () => {
    assert.match(flat(load()), /candidate decision the bead did not name/i);
    assert.match(flat(load()), /once (it is )?answered, write the entry/i);
  });
}

test('the stealth-contract.js source carries no prohibition either', () => {
  for (const old of OLD_PROHIBITION) {
    assert.doesNotMatch(flat(read('scripts/kit/stealth-contract.js')), old);
  }
});

test('kit/DECISIONS.md "Who writes" separates deciding from writing', () => {
  const who = flat(read('kit/DECISIONS.md').split('## Who writes')[1].split('\n## ')[0]);
  assert.match(who, /agent may always draft an entry/i);
  assert.match(who, /deciding stays with the user/i);
  assert.match(who, /approved only once (it is )?merged/i);
});
