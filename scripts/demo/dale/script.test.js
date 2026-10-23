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

test('the Dale script parses into 12 beats, one per Screen/Narration pair (1 + 2 + 4 + 4 + 1 across sections 0-4)', () => {
  const { beats } = parsed();
  assert.strictEqual(beats.length, 12);
  assert.deepStrictEqual(
    beats.map((b) => b.slug),
    ['cold-open', 'the-terminals', 'the-terminals', 'the-drafts', 'the-drafts', 'the-drafts', 'the-drafts',
      'the-team', 'the-team', 'the-team', 'the-team', 'ending'],
  );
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

test('the Dale script\'s narration opens on Dale and closes on the false ending, not the un-narrated title card', () => {
  const { beats } = parsed();
  assert.match(beats[0].text, /^This is the story of a man named Dale\./);
  const lastParts = speechParts(beats[beats.length - 1].text);
  assert.match(captionText(lastParts[lastParts.length - 1]), /Of course he did\.$/, 'the last words spoken, delivery marks aside');
});
