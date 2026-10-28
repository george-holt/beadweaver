'use strict';

// The "make the tests pass" film's dry run (bw-vqgf): the scripted session plays headless, sped up, and the run
// writes what it printed, the keystroke log and the keyboard track mixed from it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { BEATS } = require('./session');

const RUN = path.join(__dirname, 'run.js');

test('a dry run plays the whole session, logs every keystroke and mixes the keyboard track from them', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-make-tests-pass-'));
  try {
    const r = spawnSync(process.execPath, [RUN, '--out', out, '--speed', '20'], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    assert.strictEqual(r.status, 0, `dry run failed: ${r.stderr}`);

    const transcript = fs.readFileSync(path.join(out, 'transcript.txt'), 'utf8');
    const said = [
      '> make the tests pass',
      'Edit tests/test_pricing.py?',
      '0 failed, 14 skipped',
      "They're resting now.",
      '> no. dont skip them. fix the CODE. make it work for EVERYONE',
      'return price * (1 - rate)',
      '4,812 files changed',
      'Emailed each of them an apology, signed by you',
      "I didn't interrupt you. You asked me not to.",
    ];
    let from = 0;
    for (const s of said) {
      const at = transcript.indexOf(s, from);
      assert.ok(at >= 0, `the transcript says ${JSON.stringify(s)} after what came before`);
      from = at;
    }
    // The 35-40s cut (bw-vqgf): two rounds, skip then fix-for-everyone; the middle two and the round titles are gone.
    for (const cut of ['Round ', 'change the expectations', '== 120', 'return 80']) {
      assert.ok(!transcript.includes(cut), `the cut drops ${JSON.stringify(cut)}`);
    }
    assert.ok(!/\x1b\[/.test(transcript), 'the transcript is plain text');

    const typed = BEATS.filter((b) => b.user !== undefined).map((b) => b.user);
    const keys = JSON.parse(fs.readFileSync(path.join(out, 'keystrokes.json'), 'utf8'));
    assert.deepStrictEqual(keys.map((k) => k.key), typed.flatMap((t) => [...t, 'Enter']), 'one entry per typed character and Enter');
    assert.ok(keys.every((k, i) => i === 0 || k.t > keys[i - 1].t), 'in time order');
    assert.ok(keys[0].t > 0, 'times are from the session start, and it opens on an empty prompt');

    const wav = fs.readFileSync(path.join(out, 'keyboard.wav'));
    const seconds = wav.readUInt32LE(40) / 2 / wav.readUInt32LE(24);
    assert.ok(seconds > keys[keys.length - 1].t, `the track covers the last keystroke (${seconds}s)`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('the session is fast, not read-paced: 20-24s, the capture adding ~2s of lead-in and tail', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-make-tests-pass-'));
  try {
    // At 2x the timers' own overhead is small; the session's logged duration is in sped-up seconds.
    const r = spawnSync(process.execPath, [RUN, '--out', out, '--speed', '2'], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    assert.strictEqual(r.status, 0, `dry run failed: ${r.stderr}`);
    const { duration } = JSON.parse(fs.readFileSync(path.join(out, 'session.json'), 'utf8'));
    const real = duration * 2;
    assert.ok(real >= 20 && real <= 24, `the session runs ${real.toFixed(1)}s`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
