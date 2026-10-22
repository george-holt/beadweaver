'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { TOOL_USE_ID, askInput, answeredLine } = require('./promo-ask-session.js');

// bw-vzhd.22 shot 4: one plain question (not the Scope ask, which opens the decision-style screen instead of the Ask form).
test('askInput is one single-select AskUserQuestion that is not shaped as the Scope ask', () => {
  const input = askInput('demo-promo-s4');
  assert.strictEqual(input.questions.length, 1);
  const [q] = input.questions;
  assert.notStrictEqual(q.header, 'Scope');
  assert.strictEqual(q.multiSelect, false);
  assert.ok(q.options.length >= 2 && q.options.every((o) => o.label && o.description));
  assert.match(TOOL_USE_ID, /^toolu_/);
});

test("answeredLine reads the permission server's reply text", () => {
  assert.strictEqual(answeredLine({ result: { content: [{ text: 'Flag' }] } }), 'the human answered: Flag');
  assert.match(answeredLine({ error: { message: 'x' } }), /the human answered: \{"error"/);
});
