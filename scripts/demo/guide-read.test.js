'use strict';
// The author's timing in the narrator's voice (bw-zdzd.8, bw-sukq level 1): a guide read's pauses become (beat x)
// marks in script.md. Synthetic transcripts and pauses only; neither whisper nor the author's recording runs here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const guide = require('./guide-read');
const { parseBeats, speechParts } = require('./run-narrate');

const SCRIPT = [
  'voice: bm_george',
  '',
  '## 0. Open (0:00–0:10)',
  '',
  '**Screen:** a slide.',
  '',
  '**Narration:**',
  '',
  '> It took ten (beat 0.3) minutes. **The first is the long',
  '> conversation.** (beat 0.4) It answers.',
  '',
  '## 1. Close (0:10–0:20)',
  '',
  '**Screen:** another slide.',
  '',
  '**Narration:**',
  '',
  '> So, three things.',
  '>',
  '> Not read aloud. (beat 0.3) Still kept.',
  '',
].join('\n');

/** A transcript of SCRIPT as read: "10" for "ten", "the long conversation" misheard as "something", the last line skipped. */
const TRANSCRIPT = [
  ['It', 0.0, 0.2], ['took', 0.25, 0.5], ['10', 0.55, 0.8], ['minutes.', 0.85, 1.3],
  ['The', 2.0, 2.1], ['first', 2.15, 2.4], ['is', 2.45, 2.5], ['something.', 2.55, 3.0],
  ['It', 3.9, 4.0], ['answers.', 4.05, 4.5],
  ['So,', 10.0, 10.3], ['three', 11.0, 11.3], ['things.', 11.35, 11.9],
].map(([w, s, e]) => ({ w, s, e }));

const SILENCES = [
  { start: 1.3, end: 2.0 }, // after "minutes.": 0.7s
  { start: 2.42, end: 2.44 }, // inside "first is": too short to mark
  { start: 3.0, end: 3.9 }, // after the misheard words: no timed boundary to land on
  { start: 4.5, end: 10.0 }, // between the beats
  { start: 10.3, end: 11.0 }, // after "So,": 0.7s
];

function run() {
  return guide.guideScript(SCRIPT, TRANSCRIPT, SILENCES);
}

test('normWord compares words as lowercase letters and digits only', () => {
  assert.strictEqual(guide.normWord('"Don\'t,'), 'dont');
  assert.strictEqual(guide.normWord('*feels*'), 'feels');
  assert.strictEqual(guide.normWord('19%'), '19');
  assert.strictEqual(guide.normWord('—'), '');
});

test('alignWords pairs the script\'s words with the transcript\'s around a substitution and a skipped word', () => {
  const pair = guide.alignWords(['it', 'took', 'ten', 'minutes', 'today'], ['it', 'took', '10', 'minutes']);
  assert.deepStrictEqual(pair, [0, 1, 2, 3, -1]);
});

test('a pause in the read becomes a (beat x) of its length at the word boundary it falls on, replacing the script\'s mark', () => {
  const [open, close] = parseBeats(run().text).beats;
  assert.match(open.text, /minutes\. \(beat 0\.7\) \*\*The first/);
  assert.doesNotMatch(open.text, /ten \(beat 0\.3\)/, 'the read did not pause after "ten", so its old mark goes');
  assert.match(close.text, /^So, \(beat 0\.7\) three things\./);
});

test('the script stays the text source: the transcript\'s "10" and "something" never replace the script\'s words', () => {
  const { text } = run();
  const narration = text.split('\n').filter((l) => l.startsWith('>')).join('\n');
  assert.match(narration, /It took ten minutes\./);
  assert.doesNotMatch(narration, /\b10\b|something/);
  const strip = (s) => s.replace(/\(beat[^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  assert.deepStrictEqual(parseBeats(text).beats.map((b) => strip(b.text)), parseBeats(SCRIPT).beats.map((b) => strip(b.text)));
});

test('a misheard word still carries its timing, so the pause after it is measured', () => {
  // "something" pairs with the script's "conversation" as a substitution: the 0.9s after it is the read's own.
  const [open] = parseBeats(run().text).beats;
  assert.match(open.text, /conversation\.\*\* \(beat 0\.9\) It answers\./);
});

test('where the read cannot time a boundary (a line not read), the script\'s own mark stays', () => {
  const [, close] = parseBeats(run().text).beats;
  assert.match(close.text, /Not read aloud\. \(beat 0\.3\) Still kept\./);
});

test('a pause under 0.2s is not marked, and one between beats lands nowhere', () => {
  const { text, unplaced } = run();
  assert.doesNotMatch(text, /first \(beat/);
  assert.ok(unplaced.some((p) => p.start === 4.5), 'the 5.5s gap between the beats is reported, not placed');
});

test('no mark lands inside an emphasis run, where it would leave a stray asterisk in what Kokoro reads', () => {
  const tokens = ['**The', 'first', 'is', 'long.**', '*feels*', 'fast.'];
  assert.deepStrictEqual(guide.insideEmphasis(tokens), [true, true, true, false, false, false]);
  const transcript = ['The', 'first', 'is', 'long.', 'feels', 'fast.'].map((w, i) => ({ w, s: i, e: i + 0.5 }));
  const script = SCRIPT.replace('**The first is the long\n> conversation.** (beat 0.4) It answers.', '**The first is long.** *feels* fast.');
  const { text } = guide.guideScript(script, [...TRANSCRIPT.slice(0, 4), ...transcript.map((t) => ({ ...t, s: t.s + 2, e: t.e + 2 })), ...TRANSCRIPT.slice(10)],
    [{ start: 2.5, end: 3.0 }, { start: 5.5, end: 6.0 }]);
  const [open] = parseBeats(text).beats;
  assert.doesNotMatch(open.text, /\*\*The \(beat|first \(beat/);
  assert.match(open.text, /long\.\*\* \(beat 0\.5\) \*feels\*/);
  // Each speech part holds whole emphasis runs: an odd number of asterisks would mean a mark split one.
  for (const part of speechParts(open.text)) if (typeof part === 'string') assert.strictEqual((part.match(/\*/g) ?? []).length % 2, 0, `split emphasis in "${part}"`);
});

test('the rewritten Narration blocks are wrapped quote paragraphs, and everything outside them is untouched', () => {
  const { text } = run();
  const lines = text.split('\n');
  for (const l of lines.filter((x) => x.startsWith('>'))) assert.ok(l.length <= 100, `line over 100 columns: ${l}`);
  assert.ok(lines.includes('>'), 'the paragraph break in beat 2 survives');
  const outside = (s) => s.split('\n').filter((l) => !l.startsWith('>'));
  assert.deepStrictEqual(outside(text), outside(SCRIPT));
});

test('main reads the transcript cache and pauses through its seams, and only --write touches script.md', () => {
  const demos = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guide-'));
  fs.mkdirSync(path.join(demos, 'd'));
  const scriptPath = path.join(demos, 'd', 'script.md');
  fs.writeFileSync(scriptPath, SCRIPT);
  const wav = path.join(demos, 'take.wav');
  fs.writeFileSync(wav, 'not audio');
  const deps = { transcript: () => TRANSCRIPT, silences: () => SILENCES };
  const log = [];
  guide.main(['d', '--wav', wav], (l) => log.push(l), demos, deps);
  assert.strictEqual(fs.readFileSync(scriptPath, 'utf8'), SCRIPT, 'a dry run leaves the script alone');
  assert.match(log.join('\n'), /01 {2}2 pause\(s\) marked; 10\/12 words paired; 0\.0-4\.5s in the read/);
  assert.match(log.join('\n'), /02 {2}1 pause\(s\) marked; 3\/8 words paired/);
  guide.main(['d', '--wav', wav, '--write'], () => {}, demos, deps);
  assert.match(fs.readFileSync(scriptPath, 'utf8'), /minutes\. \(beat 0\.7\)/);
});

test('parseArgs wants a demo and a recording', () => {
  assert.throws(() => guide.parseArgs(['explainer']), /usage: demo:guide-read -- <demo> --wav <recording>/);
  assert.deepStrictEqual(guide.parseArgs(['explainer', '--wav', 'x.wav', '--write']), { demo: 'explainer', wav: 'x.wav', write: true });
});
