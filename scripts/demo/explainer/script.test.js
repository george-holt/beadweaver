'use strict';
// The explainer film's script (bw-zdzd.1) reads cleanly through run-narrate.js's parser: docs/demos/explainer/script.md
// is the file `npm run demo:narrate -- explainer` voices, so its Screen/Narration pairs and its own voice: line are
// checked here against the parser itself, not a copy of its rules (modelled on scripts/demo/dale/script.test.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseBeats } = require('../run-narrate');

const EXPLAINER_SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md');

function source() {
  return fs.readFileSync(EXPLAINER_SCRIPT, 'utf8');
}

function parsed() {
  return parseBeats(source());
}

test('the explainer script names the Dale narrator\'s British voice', () => {
  assert.strictEqual(parsed().voice, 'bm_george');
});

test('the explainer script has beats in every section, 0-9, in order (draft 1.3, around BASIS)', () => {
  const sections = [...new Set(parsed().beats.map((b) => b.slug))];
  assert.deepStrictEqual(sections, [
    'cold-open', 'how-ai-work-goes', 'a-sane-basis-for', 'intent-decide-before-you', 'state-work-items-kept',
    'boundaries-parallel-without-trampling', 'awareness-they-come-to', 'steering-evidence-then-judgement', 'the-loop', 'close',
  ]);
});

test('the explainer script drops no Narration block: every Narration: header and every quoted line becomes a beat', () => {
  const text = source();
  const { beats } = parsed();
  const headers = text.split(/\r?\n/).filter((l) => /^\*\*Narration:\*\*/.test(l)).length;
  assert.strictEqual(beats.length, headers, 'one beat per **Narration:** header');
  const quoted = text.split(/\r?\n/).filter((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''))
    .join(' ').replace(/\s+/g, ' ').trim();
  assert.strictEqual(beats.map((b) => b.text).join(' '), quoted, 'every quoted narration line is in some beat, in order');
});

test('section 3 plans in chat: no Drafts page or Approve, which bw-pyyk left without a producer (bw-vjtr)', () => {
  const text = source();
  const section3 = text.slice(text.indexOf('## 3.'), text.indexOf('## 4.'));
  assert.doesNotMatch(section3, /Drafts|\bApprove\b|draftsHtml|draftsApprove/);
  assert.match(section3, /\/plan-epic/);
});

test('the explainer script\'s beat windows run in order and never overlap', () => {
  const { beats } = parsed();
  assert.strictEqual(beats[0].start, 0);
  for (const b of beats) assert.ok(b.end > b.start, `beat ${b.index} has a positive window`);
  for (let i = 1; i < beats.length; i++) {
    assert.ok(beats[i].start >= beats[i - 1].end, `beat ${i + 1} starts after beat ${i} ends`);
  }
});
