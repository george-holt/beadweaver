'use strict';
// Tests for what the Dale cut (bw-dbjw.7) added to scripts/demo/run-narrate.js: the `(beat)` pause marker, the
// markdown emphasis that must not reach the voice, and narrating a demo that has no recorded take yet; and the
// directing controls (bw-fzuj): misaki stress markup, {rate ...} and {gain ...} spans. The rest
// of run-narrate.js is covered by narrate.test.js (bw-dsnw).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const narrate = require('./run-narrate');
const { venvPython } = require('./tts-setup');

const DALE_SCRIPT = path.join(__dirname, '..', '..', 'docs', 'demos', 'flagship-dale', 'script.md');

/* ---------- speechParts: the (beat) pause marker ---------- */

test('speechParts turns a *(beat)* marker into a pause of BEAT_PAUSE_SECONDS between the speech either side', () => {
  assert.deepStrictEqual(
    narrate.speechParts('He did not run it. *(beat)* He did not.'),
    ['He did not run it.', narrate.BEAT_PAUSE_SECONDS, 'He did not.'],
  );
});

test('speechParts accepts a bare (beat) too, in any case', () => {
  assert.deepStrictEqual(narrate.speechParts('One. (Beat) Two.'), ['One.', narrate.BEAT_PAUSE_SECONDS, 'Two.']);
});

test('speechParts turns (beat 0.4) into a pause of that many seconds, with or without emphasis stars (bw-cubk)', () => {
  assert.deepStrictEqual(narrate.speechParts('One. (beat 0.4) Two. *(beat 2)* Three. (Beat .25) Four.'), ['One.', 0.4, 'Two.', 2, 'Three.', 0.25, 'Four.']);
});

test('speechParts refuses a beat whose length is not a positive number of seconds (bw-cubk)', () => {
  for (const bad of ['(beat 0)', '(beat x)', '(beat -1)', '(beat 1s)', '(beat 1 2)']) {
    assert.throws(() => narrate.speechParts(`One. ${bad} Two.`), /bad narration marker.*beat/, bad);
  }
});

test('speechParts leaves text with no marker as one part', () => {
  assert.deepStrictEqual(narrate.speechParts('Nothing happened.'), ['Nothing happened.']);
});

test('speechParts drops markdown emphasis, so the voice reads *work* as work', () => {
  assert.deepStrictEqual(
    narrate.speechParts('not *does it pass*, but *is it right*.'),
    ['not does it pass, but is it right.'],
  );
});

test('speechParts gives a marker at the very start or end a pause with no empty speech beside it', () => {
  assert.deepStrictEqual(narrate.speechParts('*(beat)* Hm. *(beat)*'), [narrate.BEAT_PAUSE_SECONDS, 'Hm.', narrate.BEAT_PAUSE_SECONDS]);
});

test('the Dale script\'s (beat) lands between "He did not run it." and "He did not.", and no beat is spoken as a word', () => {
  const { beats } = narrate.parseBeats(fs.readFileSync(DALE_SCRIPT, 'utf8'));
  const withPause = beats.map((b) => narrate.speechParts(b.text)).filter((parts) => parts.includes(narrate.BEAT_PAUSE_SECONDS));
  assert.strictEqual(withPause.length, 1, 'exactly one beat carries the pause');
  const parts = withPause[0];
  const at = parts.indexOf(narrate.BEAT_PAUSE_SECONDS);
  const speech = (p) => (typeof p === 'string' ? p : p.text);
  assert.match(speech(parts[at - 1]), /He did not run it\.$/);
  assert.match(speech(parts[at + 1]), /^He did not\./);
  for (const b of beats) {
    for (const p of narrate.speechParts(b.text)) {
      if (typeof p !== 'number') {
        assert.doesNotMatch(speech(p), /\(beat\)/i);
        assert.doesNotMatch(speech(p), /[*{}]/);
      }
    }
  }
});

test('cacheKey changes when only the parts change (a moved pause re-renders the clip)', () => {
  const a = narrate.cacheKey({ text: 'x', parts: ['a', 1.5, 'b'], voice: 'v', engine: 'e' });
  const b = narrate.cacheKey({ text: 'x', parts: ['a b'], voice: 'v', engine: 'e' });
  assert.notStrictEqual(a, b);
});

/* ---------- directing the voice: stress, rate and gain (bw-fzuj) ---------- */

test('speechParts passes misaki stress markup through untouched: [word](+2), [word](-2) and [word](/phonemes/)', () => {
  for (const line of ['He [did](+2) not run it.', 'He did [not](-2) run it.', 'The [narrator](/nəɹˈAtə/) checked.']) {
    assert.deepStrictEqual(narrate.speechParts(line), [line]);
  }
});

test('speechParts turns {rate 0.8: ...} into one part voiced at that speed, leaving the rest of the beat as it was', () => {
  assert.deepStrictEqual(
    narrate.speechParts('Dale read the evidence. {rate 0.8: It took about thirty seconds.} He clicked Merge.'),
    ['Dale read the evidence.', { text: 'It took about thirty seconds.', speed: 0.8 }, 'He clicked Merge.'],
  );
});

test('speechParts turns {gain -6: ...} into one part carrying that gain in dB, and accepts rate and gain together', () => {
  assert.deepStrictEqual(narrate.speechParts('Agents {gain -6: rarely} do.'), ['Agents', { text: 'rarely', gain_db: -6 }, 'do.']);
  assert.deepStrictEqual(narrate.speechParts('{rate 1.2, gain +3: Of course he did.}'), [{ text: 'Of course he did.', speed: 1.2, gain_db: 3 }]);
});

test('a gain span stays on its own words when the line around it, or inside it, is edited (no stale time range)', () => {
  const before = narrate.speechParts('Dale had learned three things. {gain +4: First,} the loop transfers.');
  const editedAround = narrate.speechParts('Dale, at last, had learned three whole things. {gain +4: First,} the loop transfers but the machinery does not.');
  const editedInside = narrate.speechParts('Dale had learned three things. {gain +4: First of all,} the loop transfers.');
  assert.deepStrictEqual(before[1], { text: 'First,', gain_db: 4 });
  assert.deepStrictEqual(editedAround[1], { text: 'First,', gain_db: 4 });
  assert.deepStrictEqual(editedInside[1], { text: 'First of all,', gain_db: 4 });
});

test('a span keeps (beat) and emphasis handling inside it, and stress markup inside a span still reaches render.py', () => {
  assert.deepStrictEqual(
    narrate.speechParts('{rate 0.7: He did *not*. *(beat)* He [did](-2) not.}'),
    [{ text: 'He did not.', speed: 0.7 }, narrate.BEAT_PAUSE_SECONDS, { text: 'He [did](-2) not.', speed: 0.7 }],
  );
});

test('captionText shows a spoken part as read: a span\'s own text, stress markup reduced to the word', () => {
  assert.strictEqual(narrate.captionText('but [is](-2) it [right](+2).'), 'but is it right.');
  assert.strictEqual(narrate.captionText({ text: 'The [narrator](/nəɹˈAtə/) checked.', speed: 0.8 }), 'The narrator checked.');
});

test('speechParts refuses a malformed marker rather than reading the braces aloud', () => {
  assert.throws(() => narrate.speechParts('{slow 0.8: x}'), /narration marker/);
  assert.throws(() => narrate.speechParts('{rate 0: x}'), /narration marker/);
  assert.throws(() => narrate.speechParts('{rate 0.8 x}'), /narration marker/);
  assert.throws(() => narrate.speechParts('a } b'), /narration marker/);
});

test('main sends the stress markup and the rate/gain parts to render.py as written in script.md', () => {
  const root = tmpDemo();
  const demoDir = path.join(root, 'fixture');
  fs.mkdirSync(demoDir);
  fs.writeFileSync(path.join(demoDir, 'script.md'), [
    '## 0. Only beat (0:00–0:09)', '', '**Screen:** x', '', '**Narration:**', '',
    '> He [did](-2) not. {rate 0.8, gain -3: Agents rarely do.}', '',
  ].join('\n'));
  const sent = [];
  const run = (input) => {
    const reqs = input.trim().split('\n').map((l) => JSON.parse(l));
    sent.push(...reqs);
    return { status: 0, stdout: reqs.map((r) => JSON.stringify({ out: r.out, duration: 3, phonemes: 'x' })).join('\n') + '\n', stderr: '' };
  };
  try {
    narrate.main(['fixture'], () => {}, root, { run });
    assert.deepStrictEqual(sent[0].parts, ['He [did](-2) not.', { text: 'Agents rarely do.', speed: 0.8, gain_db: -3 }]);
    const manifest = narrate.loadManifest(path.join(demoDir, 'narration'));
    assert.strictEqual(manifest['01-only-beat.wav'].phonemes, 'x', 'the manifest records what misaki made of the markup');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/* ---------- a real render through render.py (skipped without the tts venv) ---------- */

function kokoroImportable() {
  const python = venvPython();
  if (!fs.existsSync(python)) return false;
  return spawnSync(python, ['-c', 'import kokoro'], { stdio: 'ignore' }).status === 0;
}
const realRender = kokoroImportable() ? {} : { skip: 'needs a tts venv with kokoro installed (npm run demo:tts-setup)' };

/** A 16-bit PCM WAV (what render.py's soundfile writes) -> its samples as numbers in [-1, 1). */
function wavSamples(file) {
  const buf = fs.readFileSync(file);
  let at = 12;
  while (at < buf.length) {
    const id = buf.toString('ascii', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === 'data') {
      const samples = [];
      for (let i = at + 8; i + 1 < at + 8 + size; i += 2) samples.push(buf.readInt16LE(i) / 32768);
      return samples;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}

function rms(samples) {
  return Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
}

test('a real render: stress markup changes the phonemes and the clip, rate stretches its phrase, gain scales its phrase', realRender, (t) => {
  t.timeout = 300000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-direct-'));
  const voice = 'bm_george';
  const out = (name) => path.join(dir, `${name}.wav`);
  try {
    const [plain, stressed, slow, quiet] = narrate.renderClips([
      { parts: narrate.speechParts('He did not run it.'), voice, out: out('plain') },
      { parts: narrate.speechParts('He did not [run](-2) it.'), voice, out: out('stressed') },
      { parts: narrate.speechParts('{rate 0.6: He did not run it.}'), voice, out: out('slow') },
      { parts: narrate.speechParts('{gain -12: He did not run it.}'), voice, out: out('quiet') },
    ]);
    assert.notStrictEqual(stressed.phonemes, plain.phonemes, `${plain.phonemes} vs ${stressed.phonemes}`);
    assert.notDeepStrictEqual(fs.readFileSync(out('stressed')), fs.readFileSync(out('plain')));
    assert.ok(slow.duration > plain.duration * 1.3, `slow ${slow.duration}s vs plain ${plain.duration}s`);
    const ratio = rms(wavSamples(out('quiet'))) / rms(wavSamples(out('plain')));
    assert.ok(ratio > 0.15 && ratio < 0.4, `-12 dB should scale RMS by ~0.25, got ${ratio.toFixed(3)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a real render: a [word](/phonemes/) override and other non-ASCII text reach Kokoro intact (render.py reads UTF-8)', realRender, (t) => {
  t.timeout = 300000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-utf8-'));
  try {
    const [r] = narrate.renderClips([{ parts: ['[Either](/ˈIðə/) way.'], voice: 'bm_george', out: path.join(dir, 'a.wav') }]);
    assert.match(r.phonemes, /^ˈIðə /, r.phonemes);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Silent stretches (every 10ms window below 0.01) longer than `minSeconds`, ignoring the clip's own lead-in and tail. */
function innerSilences(samples, minSeconds) {
  const win = 240;
  const runs = [];
  let start = null;
  for (let i = 0; i + win <= samples.length; i += win) {
    const silent = samples.slice(i, i + win).every((x) => Math.abs(x) < 0.01);
    if (silent && start === null) start = i;
    if (!silent && start !== null) {
      if (start > 0 && (i - start) / 24000 > minSeconds) runs.push((i - start) / 24000);
      start = null;
    }
  }
  return runs;
}

test('a real render: a span joins the speech either side with a sentence-sized gap, not each piece\'s own lead-in and tail', realRender, (t) => {
  t.timeout = 300000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-join-'));
  const out = path.join(dir, 'joined.wav');
  try {
    // Kokoro pads each call with ~0.25s before and ~0.5s after the speech; inside one call a sentence break is ~0.2-0.35s.
    narrate.renderClips([{
      parts: narrate.speechParts('Dale tried at once. {rate 0.8: Nothing happened.} To be precise, a notice appeared.'),
      voice: 'bm_george',
      out,
    }]);
    const gaps = innerSilences(wavSamples(out), 0.4);
    assert.deepStrictEqual(gaps, [], `gaps over 0.4s inside the clip: ${gaps.map((g) => g.toFixed(2)).join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a real render: the silence at a (beat N) is N seconds, not N plus each piece\'s own lead-in and tail (bw-cubk)', realRender, (t) => {
  t.timeout = 300000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-beat-'));
  const out = path.join(dir, 'beats.wav');
  try {
    narrate.renderClips([{ parts: narrate.speechParts('George looked. (beat 0.2) Nothing. (beat 1) Then the branches.'), voice: 'bm_george', out }]);
    const gaps = innerSilences(wavSamples(out), 0.1);
    assert.strictEqual(gaps.length, 2, `silences over 0.1s inside the clip: ${gaps.map((g) => g.toFixed(2)).join(', ')}`);
    assert.ok(Math.abs(gaps[0] - 0.2) < 0.05, `(beat 0.2) held ${gaps[0].toFixed(2)}s`);
    assert.ok(Math.abs(gaps[1] - 1) < 0.05, `(beat 1) held ${gaps[1].toFixed(2)}s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- narrationTarget: a demo with no take yet ---------- */

function tmpDemo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-target-'));
}

test('narrationTarget with no take-N: clips go to <demo>/narration and there is no video to mix', () => {
  const dir = tmpDemo();
  try {
    assert.deepStrictEqual(narrate.narrationTarget(dir, null), { narrationDir: path.join(dir, 'narration'), videoPath: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('narrationTarget picks the latest take and its recording when one exists', () => {
  const dir = tmpDemo();
  try {
    for (const n of [1, 2]) fs.mkdirSync(path.join(dir, `take-${n}`));
    fs.writeFileSync(path.join(dir, 'take-2', 'recording.mp4'), '');
    assert.deepStrictEqual(narrate.narrationTarget(dir, null), {
      narrationDir: path.join(dir, 'take-2', 'narration'),
      videoPath: path.join(dir, 'take-2', 'recording.mp4'),
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('narrationTarget still refuses a take that has not been captured', () => {
  const dir = tmpDemo();
  try {
    fs.mkdirSync(path.join(dir, 'take-1'));
    assert.throws(() => narrate.narrationTarget(dir, '1'), /no recording\.mp4/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main with no take renders the clips, prints the timing report with overruns, and skips the mix', () => {
  const root = tmpDemo();
  const demoDir = path.join(root, 'fixture');
  fs.mkdirSync(demoDir);
  fs.writeFileSync(path.join(demoDir, 'script.md'), [
    '## 0. Only beat (0:00–0:02)', '', '**Screen:** x', '', '**Narration:**', '', '> One. *(beat)* Two.', '',
  ].join('\n'));
  const sent = [];
  const run = (input) => {
    const reqs = input.trim().split('\n').map((l) => JSON.parse(l));
    sent.push(...reqs);
    return { status: 0, stdout: reqs.map((r) => JSON.stringify({ out: r.out, duration: 3.5 })).join('\n') + '\n', stderr: '' };
  };
  const lines = [];
  try {
    const result = narrate.main(['fixture'], (l) => lines.push(l), root, { run });
    assert.deepStrictEqual(sent[0].parts, ['One.', narrate.BEAT_PAUSE_SECONDS, 'Two.']);
    assert.strictEqual(sent[0].out, path.join(demoDir, 'narration', '01-only-beat.wav'));
    assert.strictEqual(result.narratedPath, null);
    assert.ok(lines.some((l) => /OVERRUN \+1\.5s/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /no take yet/.test(l)), lines.join('\n'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
