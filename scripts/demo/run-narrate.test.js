'use strict';
// Tests for what the Dale cut (bw-dbjw.7) added to scripts/demo/run-narrate.js: the `(beat)` pause marker, the
// markdown emphasis that must not reach the voice, and narrating a demo that has no recorded take yet. The rest
// of run-narrate.js is covered by narrate.test.js (bw-dsnw).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const narrate = require('./run-narrate');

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
  assert.match(parts[at - 1], /He did not run it\.$/);
  assert.match(parts[at + 1], /^He did not\./);
  for (const b of beats) {
    for (const p of narrate.speechParts(b.text)) {
      if (typeof p === 'string') {
        assert.doesNotMatch(p, /\(beat\)/i);
        assert.doesNotMatch(p, /\*/);
      }
    }
  }
});

test('cacheKey changes when only the parts change (a moved pause re-renders the clip)', () => {
  const a = narrate.cacheKey({ text: 'x', parts: ['a', 1.5, 'b'], voice: 'v', engine: 'e' });
  const b = narrate.cacheKey({ text: 'x', parts: ['a b'], voice: 'v', engine: 'e' });
  assert.notStrictEqual(a, b);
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
