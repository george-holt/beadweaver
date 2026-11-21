'use strict';

// The explainer film's spec-driven data (bw-yhez; script.md section 3): the request is the script's, verbatim; the spec
// and the eight-piece plan are what the draft (docs/drafts/explainer-spec-driven.md) prints; the plan's edges are the
// children's edges; and the user's README line, added to the spec, is what piece 4 carries.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const spec = require('./spec');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md'), 'utf8');
const squash = (s) => s.replace(/\s+/g, ' ').trim();

test("the request is the script's, word for word (AC1)", () => {
  const block = /❯ (I need to build[\s\S]*?broken down\.)/.exec(SCRIPT)?.[1];
  assert.ok(block, 'script.md has the request');
  assert.strictEqual(squash(block), spec.REQUEST);
});

test('two clarifying questions, the second several-allowed, answered Command line; Greet by name, Choose a language and Say goodbye (AC1)', () => {
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.question), ['Command line or web page?', 'Which features beyond hello world?']);
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.multi), [false, true]);
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.answers), [['Command line'], ['Greet by name', 'Choose a language', 'Say goodbye']]);
  assert.ok(spec.QUESTIONS[1].options.includes('Remember returning visitors') && !spec.QUESTIONS[1].answers.includes('Remember returning visitors'));
  for (const q of spec.QUESTIONS) for (const a of q.answers) assert.ok(q.options.includes(a), a);
});

test("the spec is the script's, and does not ask for a README: that line is the user's (AC1, AC2)", () => {
  const written = /```markdown\n([\s\S]*?)```/.exec(SCRIPT)?.[1];
  assert.strictEqual(written, spec.SPEC);
  assert.doesNotMatch(spec.SPEC, /README/);
  const edited = spec.specWithReadmeLine();
  assert.ok(edited.includes(`${spec.LAST_DONE_LINE}\n${spec.README_LINE}\n`), 'the line goes at the end of "What done looks like"');
  assert.ok(edited.indexOf(spec.README_LINE) < edited.indexOf('## Out of scope'));
  assert.throws(() => spec.specWithReadmeLine('# nothing'), /no last/);
});

test('the agent fills in the gaps the request never mentioned: a Standards section it added, between "done" and out of scope', () => {
  const at = (h) => spec.SPEC.indexOf(h);
  assert.ok(at('## What done looks like') < at('## Standards the agent added') && at('## Standards the agent added') < at('## Out of scope'), spec.SPEC);
  const standards = spec.SPEC.slice(at('## Standards the agent added'), at('## Out of scope'));
  for (const gap of [/100 ms/, /--help/, /NO_COLOR/, /a test/i, /Windows, macOS and Linux/]) assert.match(standards, gap);
  for (const gap of ['100 ms', 'NO_COLOR', 'macOS']) assert.ok(!spec.REQUEST.includes(gap), `the request never asked for ${gap}`);
});

test('the README piece the film opens carries what its building agent needs: description, design, notes and four criteria', () => {
  const readme = spec.CHILDREN.find((c) => c.id === 'demo-hello.8');
  assert.strictEqual(readme.criteria.length, 4);
  assert.ok(readme.criteria[0].startsWith('[review]'), 'the person\'s check first');
  assert.ok(readme.description.includes(spec.README_LINE.replace(/^- /, '')), "it quotes the user's line it came from");
  assert.ok(readme.design && readme.notes, 'design and notes filled in');
  // importEpic writes them to the bead, so the bead panel shows them.
  const rows = [];
  const fakeImport = spec.epicRows();
  for (const r of fakeImport) rows.push(r);
  const row = rows.find((r) => r.id === 'demo-hello.8');
  assert.deepStrictEqual([row.design, row.notes], [readme.design, readme.notes]);
  assert.strictEqual(row.acceptance_criteria.split('\n').length, 4);
});

test('eight pieces: three roots, a diamond (1 -> 4, 1 -> 5, then 4 -> 6, 5 -> 6) joining two chains, then 6 -> 7 -> 8 README [review] (bw-kcmp AC1)', () => {
  assert.deepStrictEqual(spec.CHILDREN.map((c) => c.title), [
    'Parse arguments', 'Greetings by language', 'Say goodbye', 'Greet by name', 'Choose a language', 'Tests for every command', 'Package it', 'README shows every command',
  ]);
  const after = Object.fromEntries(spec.CHILDREN.map((c) => [c.id, c.after ?? []]));
  assert.deepStrictEqual(after, {
    'demo-hello.1': [],
    'demo-hello.2': [],
    'demo-hello.3': [],
    'demo-hello.4': ['demo-hello.1'],
    'demo-hello.5': ['demo-hello.1', 'demo-hello.2'],
    'demo-hello.6': ['demo-hello.3', 'demo-hello.4', 'demo-hello.5'],
    'demo-hello.7': ['demo-hello.6'],
    'demo-hello.8': ['demo-hello.7'],
  });
  assert.strictEqual(spec.blocksLine(), '1 → 4; 1 → 5; 2 → 5; 3 → 6; 4 → 6; 5 → 6; 6 → 7; 7 → 8');
  const roots = spec.CHILDREN.filter((c) => !(c.after ?? []).length);
  assert.strictEqual(roots.length, 3, 'three pieces start on Sling epic');
  const reviews = spec.CHILDREN.filter((c) => c.criteria.some((t) => t.startsWith('[review]')));
  assert.deepStrictEqual(reviews.map((c) => c.id), ['demo-hello.8'], 'only the README piece is judged by a person');
  assert.ok(spec.EPIC.description.startsWith('Customer value: '));
});

test("the printed plan is the draft's: the epic and its Customer value, the pieces, the edges, one question (AC2)", () => {
  const plan = spec.planText();
  assert.match(plan, /^Epic: Hello, visitor\n {2}Customer value: /);
  for (const c of spec.CHILDREN) assert.ok(plan.includes(`${spec.CHILDREN.indexOf(c) + 1}. ${c.title}\n`), c.title);
  assert.ok(plan.includes('8. README shows every command\n   - [review] someone who has never run it can follow it\n   - each command in it runs as shown\n'));
  for (const c of spec.CHILDREN.at(-1).criteria.slice(1)) assert.ok(plan.includes(`   - ${c}\n`) && squash(SCRIPT).includes(`"${c}"`), `the plan prints, and the script names, "${c}"`);
  assert.ok(plan.endsWith('Blocks: 1 → 4; 1 → 5; 2 → 5; 3 → 6; 4 → 6; 5 → 6; 6 → 7; 7 → 8\n\nCreate the epic and these 8 beads? (yes / no)\n'));
  // The script shows the same plan.
  assert.ok(SCRIPT.includes('Blocks: 1 → 4; 1 → 5; 2 → 5; 3 → 6; 4 → 6; 5 → 6; 6 → 7; 7 → 8') && SCRIPT.includes('Create the epic and these 8 beads? (yes / no)'));
});
