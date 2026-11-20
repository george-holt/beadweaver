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

// The script's wording is the film's to change (the "He did not run it." line this once pinned was rewritten away), so
// this checks only what holds for any script: its (beat)s become pauses, and none is spoken as a word.
test('the Dale script\'s (beat)s become pauses, and no beat is spoken as a word', () => {
  const { beats } = narrate.parseBeats(fs.readFileSync(DALE_SCRIPT, 'utf8'));
  const withPause = beats.map((b) => narrate.speechParts(b.text)).filter((parts) => parts.includes(narrate.BEAT_PAUSE_SECONDS));
  assert.ok(withPause.length > 0, 'at least one beat carries a bare (beat) pause');
  const speech = (p) => (typeof p === 'string' ? p : p.text);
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

test('captionText hides an ellipsis that is not attached to the end of a word, and keeps one that is (bw-eapt)', () => {
  assert.strictEqual(narrate.captionText('on top of main. ... It read the handoff'), 'on top of main. It read the handoff');
  assert.strictEqual(narrate.captionText('a bead moved from "Working" ... to "Needs you".'), 'a bead moved from "Working" to "Needs you".');
  assert.strictEqual(narrate.captionText('He did not. ... ... ...Then he did.'), 'He did not. Then he did.');
  assert.strictEqual(narrate.captionText('... Nothing.'), 'Nothing.');
  assert.strictEqual(narrate.captionText('they became real... like a rabbit'), 'they became real... like a rabbit');
  assert.strictEqual(narrate.captionText('George had... in all fairness'), 'George had... in all fairness');
});

test('captionCues makes no dots-only cue from a standalone ellipsis, and the voice still gets it (bw-eapt)', () => {
  const { captionCues } = require('./dale/assemble');
  const text = 'Nothing was broken. ... It was simply the wrong shape. ...';
  assert.deepStrictEqual(captionCues([{ text, start: 0, duration: 4 }]).map((c) => c.text), ['Nothing was broken.', 'It was simply the wrong shape.']);
  assert.deepStrictEqual(narrate.speechParts(text), [text]);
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

/* ---------- render.py against a stubbed Kokoro pipeline (bw-byby) ---------- */

// Loads render.py in the tts venv with a fake pipeline: each word is 0.2s of tone, each punctuation mark 0.25s of
// silence, with token timestamps to match, as Kokoro's KPipeline reports them. Returns the texts the pipeline was
// called with and the silences (seconds) inside the written clip.
const STUB_HARNESS = `
import json, re, sys, types
sys.path.insert(0, sys.argv[1])
import render, torch, soundfile as sf
calls = []
def fake_pipeline(text, voice=None, speed=1):
    calls.append(text)
    tokens, chunks, t = [], [], 0.25
    chunks.append(torch.zeros(int(0.25 * render.SAMPLE_RATE)))
    for m in re.finditer(r"(\\w[\\w']*|[^\\w\\s])(\\s*)", text):
        word = m.group(1)[0].isalnum()
        d = 0.2 if word else (0.04 if TIGHT else 0.25)
        n = int(d * render.SAMPLE_RATE)
        if word:
            sound = torch.full((n,), 0.5)
            if TIGHT:  # a plosive's closure: 15ms of silence just inside the word
                at = int(0.03 * render.SAMPLE_RATE)
                sound[at:at + int(0.015 * render.SAMPLE_RATE)] = 0
        else:  # in continuous speech a comma leaves quiet breath, not silence
            sound = torch.full((n,), 0.02) if TIGHT else torch.zeros(n)
        chunks.append(sound)
        gone = NO_TS or (NO_PUNCT_TS and not word)
        tokens.append(types.SimpleNamespace(text=m.group(1), whitespace=m.group(2), start_ts=None if gone else t, end_ts=None if gone else t + d))
        t += d
    chunks.append(torch.zeros(int(0.5 * render.SAMPLE_RATE)))
    yield Result(text, text, torch.cat(chunks), tokens)
class Result(types.SimpleNamespace):
    # Kokoro's KPipeline.Result also unpacks as (graphemes, phonemes, audio).
    def __init__(self, graphemes, phonemes, audio, tokens):
        super().__init__(graphemes=graphemes, phonemes=phonemes, audio=audio, tokens=tokens)
    def __iter__(self):
        return iter((self.graphemes, self.phonemes, self.audio))
render._pipeline = lambda voice: fake_pipeline
req = json.loads(sys.argv[2])
NO_TS = req.get('no_ts', False)
NO_PUNCT_TS = req.get('no_punct_ts', False)
TIGHT = req.get('tight', False)
render.render(req['parts'], 'bm_george', req['out'])
s, sr = sf.read(req['out'])
gaps, start = [], None
win = sr // 100
for i in range(0, len(s) - win + 1, win):
    silent = (abs(s[i:i + win]) < 0.01).all()
    if silent and start is None: start = i
    if not silent and start is not None:
        if start > 0: gaps.append(round((i - start) / sr, 2))
        start = None
long_at, run = None, 0
for i in range(0, len(s) - win + 1, win):
    run = run + 1 if (abs(s[i:i + win]) < 0.01).all() else 0
    if run * win >= 0.3 * sr and long_at is None: long_at = round((i - (run - 1) * win) / sr, 3)
open(req['result'], 'w').write(json.dumps({'calls': calls, 'gaps': gaps, 'duration': round(len(s) / sr, 2), 'long_at': long_at}))
`;

function stubRender(parts, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-stub-'));
  try {
    const req = { parts, out: path.join(dir, 'a.wav'), result: path.join(dir, 'r.json'), ...extra };
    const r = spawnSync(venvPython(), ['-c', STUB_HARNESS, path.join(__dirname, 'tts'), JSON.stringify(req)], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(fs.readFileSync(req.result, 'utf8'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('render.py voices speech either side of a beat in one Kokoro call and splices the beat in as the whole gap (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  const r = stubRender(['One two.', 0.6, 'Three four.', 1, 'Five.']);
  assert.deepStrictEqual(r.calls, ['One two. Three four. Five.']);
  assert.deepStrictEqual(r.gaps, [0.6, 1]);
});

test('render.py gives a beat with no sentence-ending punctuation before it an ellipsis in the voiced text, so there is a gap to cut into (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  // In continuous speech Kokoro barely pauses at a comma; an ellipsis leaves a real gap (measured on the Dale script).
  const r = stubRender(['One two', 0.5, 'three,', 0.4, 'four. Five.', 0.3, 'Six.']);
  assert.deepStrictEqual(r.calls, ['One two... three... four. Five. Six.']);
  assert.deepStrictEqual(r.gaps, [0.5, 0.4, 0.25, 0.3], 'each beat, plus the sentence break inside "four. Five."');
});

test('render.py still voices a {rate}/{gain} span on its own, beside a beat (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  const r = stubRender(['One.', 0.3, { text: 'Two.', speed: 0.8 }]);
  assert.deepStrictEqual(r.calls, ['One.', 'Two.']);
  assert.deepStrictEqual(r.gaps, [0.3]);
});

test('render.py keeps a beat at the very start or end of a clip as plain silence (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  const r = stubRender([0.4, 'One.', 0.5]);
  assert.deepStrictEqual(r.calls, ['One.']);
  // 0.4 lead + "One" 0.2 + 0.5 tail: each beat is the whole silence beside the words, the stub's silent "." and
  // Kokoro's own pads included.
  assert.ok(Math.abs(r.duration - 1.1) < 0.02, `duration ${r.duration}`);
});

test('render.py still splices in one call when only some punctuation tokens lack timestamps, as Kokoro does for a dash (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  const r = stubRender(['One two.', 0.6, 'Three -', 0.4, 'four.'], { no_punct_ts: true });
  assert.deepStrictEqual(r.calls, ['One two. Three - four.']);
  assert.deepStrictEqual(r.gaps, [0.6, 0.4]);
});

test('render.py voices the two sides apart where continuous speech leaves no silence at a beat, never cutting into sound (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  // "tight": punctuation leaves breath, not silence, and each word has a 15ms closure 30ms in -- the only true
  // silence near the boundary, which a cut would split (a stutter). Nothing at the boundary is silent, so the run is
  // voiced again as two pieces with the beat between them.
  const r = stubRender(['One two', 0.5, 'three four.'], { tight: true });
  assert.deepStrictEqual(r.calls, ['One two... three four.', 'One two', 'three four.']);
  assert.ok(r.long_at >= 0.64 && r.long_at <= 0.66, `the beat's silence starts at ${r.long_at}s, not after "two" (0.65s)`);
});

test('render.py falls back to one call per piece when Kokoro gives no timestamps (bw-byby)', realRender, (t) => {
  t.timeout = 120000;
  const r = stubRender(['One.', 0.5, 'Two.'], { no_ts: true });
  assert.deepStrictEqual(r.calls, ['One. Two.', 'One.', 'Two.']);
  assert.deepStrictEqual(r.gaps, [0.5]);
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

test('narrationTarget with take-N folders but no recording.mp4 in any (the explainer\'s films): clips go to <demo>/narration, nothing mixed (bw-hdqt)', () => {
  const dir = tmpDemo();
  try {
    for (const n of [1, 12]) fs.mkdirSync(path.join(dir, `take-${n}`));
    fs.writeFileSync(path.join(dir, 'take-12', 'film.mp4'), '');
    assert.deepStrictEqual(narrate.narrationTarget(dir, null), { narrationDir: path.join(dir, 'narration'), videoPath: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('narrationTarget refuses a latest take not yet captured when earlier takes are recordings (bw-hdqt)', () => {
  const dir = tmpDemo();
  try {
    for (const n of [1, 2]) fs.mkdirSync(path.join(dir, `take-${n}`));
    fs.writeFileSync(path.join(dir, 'take-1', 'recording.mp4'), '');
    assert.throws(() => narrate.narrationTarget(dir, null), /no recording\.mp4 in .*take-2/);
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
