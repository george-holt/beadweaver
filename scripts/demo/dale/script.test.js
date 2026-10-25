'use strict';
// The Dale cut's script (bw-dbjw.2) reads cleanly through run-narrate.js's parser: docs/demos/flagship-dale/script.md
// is the file `npm run demo:narrate -- flagship-dale` voices, so its Screen/Narration pairs and its own voice: line
// are checked here against the parser itself, not a copy of its rules.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseBeats, speechParts, captionText } = require('../run-narrate');

const DALE_SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale', 'script.md');

function parsed() {
  return parseBeats(fs.readFileSync(DALE_SCRIPT, 'utf8'));
}

test('the Dale script names its own British voice (a Kokoro b* voice, so render.py loads the British pipeline)', () => {
  const { voice } = parsed();
  assert.strictEqual(voice, 'bm_george');
  assert.strictEqual(voice[0], 'b', 'Kokoro takes the language from the voice id\'s first letter; b is British English');
});

test('the Dale script parses into 11 beats, one per Screen/Narration pair (1 + 2 + 3 + 4 + 1 across sections 0-4)', () => {
  const { beats } = parsed();
  assert.strictEqual(beats.length, 11);
  assert.deepStrictEqual(
    beats.map((b) => b.slug),
    ['cold-open', 'the-terminals', 'the-terminals', 'the-plan', 'the-plan', 'the-plan',
      'the-team', 'the-team', 'the-team', 'the-team', 'ending'],
  );
});

test('no beat of the Dale script shows or names the draft-planning command, Drafts or Approve, which bw-pyyk removed (bw-vjtr)', () => {
  const script = fs.readFileSync(DALE_SCRIPT, 'utf8');
  // Assembled, so the bead's own grep for the command's name over scripts/demo stays empty.
  assert.doesNotMatch(script, new RegExp(['bw', 'plan', 'epic', 'draft'].join('-')));
  const section2 = script.slice(script.indexOf('## 2.'), script.indexOf('## 3.'));
  assert.doesNotMatch(section2, /Open Drafts|\bApprove\b|draftsHtml|draftsApprove|Sling Next/);
  assert.match(section2, /\/plan-epic/);
});

test('the Dale script\'s beat windows run 0:00-4:00 in order, without gaps or overlaps', () => {
  const { beats } = parsed();
  assert.strictEqual(beats[0].start, 0);
  assert.strictEqual(beats[0].end, 20, 'section 0\'s Screen names no range, so the beat takes the heading\'s');
  for (let i = 1; i < beats.length; i++) {
    assert.strictEqual(beats[i].start, beats[i - 1].end, `beat ${i + 1} starts where beat ${i} ends`);
  }
  assert.strictEqual(beats[beats.length - 1].end, 240);
});

test('the Dale script\'s narration opens on George and closes on the false ending, not the un-narrated title card', () => {
  const { beats } = parsed();
  assert.match(captionText(speechParts(beats[0].text)[0]), /^This is the story of a man named George\./, 'the first words spoken, delivery marks aside');
  const lastParts = speechParts(beats[beats.length - 1].text);
  assert.match(captionText(lastParts[lastParts.length - 1]), /Of course he did\.$/, 'the last words spoken, delivery marks aside');
});
