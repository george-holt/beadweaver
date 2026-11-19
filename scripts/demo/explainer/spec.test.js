'use strict';

// The explainer film's spec-driven data (bw-yhez; script.md section 3): the request is the script's, verbatim; the spec
// and the four-piece plan are what the draft (docs/drafts/explainer-spec-driven.md) prints; the plan's edges are the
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

test('two clarifying questions, the second several-allowed, answered Command line; Greet by name and Say goodbye (AC1)', () => {
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.question), ['Command line or web page?', 'Which features beyond hello world?']);
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.multi), [false, true]);
  assert.deepStrictEqual(spec.QUESTIONS.map((q) => q.answers), [['Command line'], ['Greet by name', 'Say goodbye']]);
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

test('four pieces: 1 Say hello; 2 Greet by name after 1; 3 Say goodbye; 4 README, [review], after 2 and 3 (AC2)', () => {
  assert.deepStrictEqual(spec.CHILDREN.map((c) => c.title), ['Say hello', 'Greet by name', 'Say goodbye', 'README shows all three']);
  const after = Object.fromEntries(spec.CHILDREN.map((c) => [c.id, c.after ?? []]));
  assert.deepStrictEqual(after, {
    'demo-hello.1': [],
    'demo-hello.2': ['demo-hello.1'],
    'demo-hello.3': [],
    'demo-hello.4': ['demo-hello.2', 'demo-hello.3'],
  });
  assert.strictEqual(spec.blocksLine(), '1 → 2; 2 → 4; 3 → 4');
  const reviews = spec.CHILDREN.filter((c) => c.criteria.some((t) => t.startsWith('[review]')));
  assert.deepStrictEqual(reviews.map((c) => c.id), ['demo-hello.4'], 'only the README piece is judged by a person');
  assert.ok(spec.EPIC.description.startsWith('Customer value: '));
});

test("the printed plan is the draft's: the epic and its Customer value, the pieces, the edges, one question (AC2)", () => {
  const plan = spec.planText();
  assert.match(plan, /^Epic: Hello, visitor\n {2}Customer value: /);
  for (const c of spec.CHILDREN) assert.ok(plan.includes(`${spec.CHILDREN.indexOf(c) + 1}. ${c.title}\n`), c.title);
  assert.ok(plan.includes('4. README shows all three\n   - [review] someone who has never run it can follow it\n   - each command in it runs as shown\n'));
  assert.ok(plan.endsWith('Blocks: 1 → 2; 2 → 4; 3 → 4\n\nCreate the epic and these 4 beads? (yes / no)\n'));
  // The script shows the same plan.
  assert.ok(SCRIPT.includes('Blocks: 1 → 2; 2 → 4; 3 → 4') && SCRIPT.includes('Create the epic and these 4 beads? (yes / no)'));
});
