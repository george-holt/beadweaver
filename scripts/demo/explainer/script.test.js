'use strict';
// The explainer film's script (bw-zdzd.1) reads cleanly through run-narrate.js's parser: docs/demos/explainer/script.md
// is the file `npm run demo:narrate -- explainer` voices, so its Screen/Narration pairs and its own voice: line are
// checked here against the parser itself, not a copy of its rules (modelled on scripts/demo/dale/script.test.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseBeats } = require('../run-narrate');
const { captionCues } = require('../dale/assemble');
const { toSrt } = require('../recorder');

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

test('the explainer script has beats in every section, in order: no 4 (State is part of 3) and no 8 (the loop is cut)', () => {
  const sections = [...new Set(parsed().beats.map((b) => b.slug))];
  assert.deepStrictEqual(sections, [
    'cold-open', 'how-ai-work-goes', 'five-things-the-ide', 'intent-and-state-spec-driven',
    'boundaries-parallel-without-trampling', 'awareness-they-come-to', 'steering-evidence-then-judgement', 'close',
  ]);
  assert.doesNotMatch(source(), /^## 8\./m, 'no loop section');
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
  const section3 = text.slice(text.indexOf('## 3.'), text.indexOf('## 5.'));
  assert.doesNotMatch(section3, /Drafts|\bApprove\b|draftsHtml|draftsApprove/);
  assert.match(section3, /\/plan-epic/);
});

// bw-yhez AC1: sections 3 and 4 are one spec-driven sequence (the agreed redraft, docs/drafts/explainer-spec-driven.md).
test('section 3 is Intent and State as spec-driven development: the request, two questions, the spec, the user\'s line, /plan-epic, Sling epic (bw-yhez)', () => {
  const text = source();
  assert.match(text, /^## 3\. Intent and State: spec-driven development/m);
  assert.doesNotMatch(text, /^## 4\./m, 'State is no longer a section of its own');
  const section3 = text.slice(text.indexOf('## 3.'), text.indexOf('## 5.'));
  assert.match(section3, /I need to build a hello world app to illustrate the benefits of using Beadweaver\. We need to\n {2}start with "hello world"/, "the user's request, verbatim");
  assert.match(section3, /Command line or web page\?/);
  assert.match(section3, /Which features beyond hello world\?/);
  assert.match(section3, /- a README that shows every command, for someone who has never run it, checked by a person/, "the line the runner types");
  assert.match(section3, /\/plan-epic from docs\/spec\.md/);
  assert.match(section3, /Blocks: 1 → 4; 1 → 5; 2 → 5; 3 → 6; 4 → 6; 5 → 6; 6 → 7; 7 → 8/);
  assert.match(section3, /\*\*Sling epic\*\*/);
  const narration = parsed().beats.filter((b) => b.slug === 'intent-and-state-spec-driven');
  assert.strictEqual(narration.length, 7, 'request, questions, spec, review, plan, written down, Sling epic');
  assert.ok(narration.some((b) => /spec-driven development/.test(b.text)), "'spec-driven development' is spoken");
  assert.match(section3, /lower third[^\n]*\n?[^\n]*\*\*Spec-driven development\*\*/, "and shown as a lower third");
});

test("section 5's first narration is the draft's handover: the agents are already working, so it keeps only the boundary (bw-yhez)", () => {
  const first = parsed().beats.find((b) => b.slug === 'boundaries-parallel-without-trampling');
  assert.match(first.text, /^Running in parallel takes Boundaries\./);
  assert.match(first.text, /its own branch/);
  assert.doesNotMatch(first.text, /Now we run them|the third waits/);
});

// bw-sydz: IDE is voiced as eye-dee-ee by misaki markup in the script; the captions built from the same text show plain IDE.
test('every spoken IDE/IDEs carries phoneme markup, and the captions show plain IDE/IDEs with none (bw-sydz)', (t) => {
  const spoken = parsed().beats.filter((b) => /\bIDEs?\b/.test(b.text));
  assert.ok(spoken.length >= 2, 'the opening and the five-things beats speak IDE');
  for (const b of spoken) {
    assert.doesNotMatch(b.text.replace(/\[IDEs?\]\(\/[^)]+\/\)/g, ''), /\bIDEs?\b/, `beat ${b.index}: no IDE left without markup`);
  }
  const clips = spoken.map((b) => ({ text: b.text, start: 0, duration: 20 }));
  const srt = toSrt(captionCues(clips));
  t.diagnostic(srt);
  assert.match(srt, /\bIDEs?\b/, 'captions name the IDE');
  assert.doesNotMatch(srt, /[\[\]()\/]|ˌ|ˈ/, 'no markup or phoneme text in any cue');
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(EXPLAINER_SCRIPT), 'narration', 'manifest.json'), 'utf8'));
  const phonemes = Object.values(manifest).map((m) => m.phonemes).join(' ');
  assert.match(phonemes, /ˌIdˌiˈi/, 'the re-voiced clips use eye-dee-ee');
  assert.doesNotMatch(phonemes, /ˈɪəɹə ɒv ˈIdz|ði ˈId haz|tədˈAz ˈIdz|ði ˈId dˈuː/, 'no IDE clip says eyed (ˈIdz)');
});

test('the explainer script\'s beat windows run in order and never overlap', () => {
  const { beats } = parsed();
  assert.strictEqual(beats[0].start, 0);
  for (const b of beats) assert.ok(b.end > b.start, `beat ${b.index} has a positive window`);
  for (let i = 1; i < beats.length; i++) {
    assert.ok(beats[i].start >= beats[i - 1].end, `beat ${i + 1} starts after beat ${i} ends`);
  }
});
