'use strict';

// The explainer film's Boundaries-to-close take (bw-zdzd.5; draft 1.3's sections 5, 6, 7 and 9, bw-zdzd.9):
// `--section 4,5,7` is one take whose beats are held for the narration, whose stand-in sessions keep the asking bead
// Working to the end, and whose clicks.json must hold one valid entry per scripted click.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections457');
const run = require('./run');

test('--section 4,5,7 picks the sections 4-5-7 take and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '4,5,7', '--record']), { sections: ['4', '5', '7'], rest: ['--record'] });
  assert.deepStrictEqual(run.parseSections(['--section', '2,3']).sections, ['2', '3']);
  assert.throws(() => run.parseSections(['--section', '4']), /4,5,7/);
});

test('each beat is held for its narration, as the film cuts it, the trust beat and Awareness among them (bw-zdzd.7, bw-zdzd.9)', () => {
  const { footageHolds } = require('./assemble');
  const { voicedBeats } = require('./align');
  const holds = s.beatHolds();
  assert.deepStrictEqual(holds, footageHolds(voicedBeats().beats).sections457);
  assert.deepStrictEqual(Object.keys(holds), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide', 'close']);
});

test('the take is Sling epic over the eight-piece epic: pieces 1, 2 and 3 start, the other five wait; 3 asks, 1 is merged, 4 starts after it (bw-yhez AC4, bw-kcmp)', () => {
  assert.deepStrictEqual([s.MERGE_BEAD, s.THIRD_ROOT, s.ASK_BEAD, s.BLOCKED_BEAD, s.README_BEAD], ['demo-hello.1', 'demo-hello.2', 'demo-hello.3', 'demo-hello.4', 'demo-hello.8']);
  // Not "Start Next Eligible Bead" twice: one Sling epic, then its preview's Confirm.
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  assert.ok(/executeCommand\('beadweaver\.startEpic', EPIC\)/.test(demo), 'Sling epic');
  assert.ok(!/Start Next Eligible Bead/.test(demo.replace(/^\s*\*.*$/gm, '').replace(/^\s*\/\/.*$/gm, '')), 'no slinging twice');
  assert.match(demo, /4 ready, 5 blocked/, 'four Ready (the three roots and the one open bead the landed spec bead freed, bw-jewa) and five Blocked before; the same five Blocked after');
  assert.match(demo, /count\(b, 'system working'\) === 3 && count\(b, 'blocked'\) \+ count\(b, 'queued'\) === 5/, 'three Working and the five that wait (Blocked or queued) after Sling epic');
});

test('the asking bead raises its question after Sling epic and stays Working to the end; the merged bead hands off as it goes up', () => {
  const holds = s.beatHolds();
  const dry = s.sessionEnv({ record: false, holds });
  assert.strictEqual(dry.BW_FAKE_TERMINAL_ASK, s.ASK_BEAD);
  assert.match(dry.BW_FAKE_TERMINAL_ASK_INPUT, /farewell\(\)/);
  assert.ok(!('BW_FAKE_OUTPUT' in dry), 'no broken farewell: nothing in this take fails the gate');
  const lingers = (env) => Object.fromEntries(env.BW_FAKE_LINGERS.split(',').map((p) => p.split(':')).map(([id, n]) => [id, Number(n)]));
  assert.ok(lingers(dry)[s.ASK_BEAD] >= 3600, 'the asking bead is still Working at the close');
  assert.ok(lingers(dry)[s.THIRD_ROOT] >= 3600, 'piece 2, the third root, stays Working too');
  assert.ok(lingers(dry)[s.BLOCKED_BEAD] >= 3600, 'piece 4, started when piece 1 merges, stays Working too');
  assert.ok(lingers(dry)[s.MERGE_BEAD] > Number(dry.BW_FAKE_TERMINAL_ASK_AFTER), 'the merged bead is still Working when the question goes up');
  const rec = s.sessionEnv({ record: true, holds });
  const askAfter = Math.max(holds.sling + holds.parallel + holds.trust + holds.aware - s.ASK_EARLY, 60);
  assert.strictEqual(s.ASK_EARLY, 4 + s.RECONCILE_POLL_SECONDS, 'the question goes up 4s before the ask beat (bw-zdzd.9) plus the reconciler\'s 60s poll, which is what moves the bead to Waiting on you (bw-mjzh.5, bw-yhez)');
  assert.strictEqual(s.RECONCILE_POLL_SECONDS, 60);
  assert.strictEqual(Number(rec.BW_FAKE_TERMINAL_ASK_AFTER), askAfter, 'but never before 60s: a recorded take is slower than the holds (bw-dnkp)');
  assert.strictEqual(lingers(rec)[s.MERGE_BEAD], askAfter + 4, 'it hands off as the question goes up, so its verify runs under the ask');
  assert.strictEqual(s.answerKey(), '1', 'Just goodbye is the first option');
  assert.strictEqual(dry.BW_FAKE_STAYS, s.MERGE_BEAD, 'the merged bead idles at its prompt after its handoff, so Merge can close its terminal');
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 14);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 14/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every phrase the take acts on is spoken in its beat, in the order the take acts (bw-zdzd.9)', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues();
  for (const [mark, phrases] of Object.entries(s.CUES)) {
    assert.ok(cues[mark], `${mark} is one of the take's beats`);
    const at = Object.values(phrases).map((p) => cueAt(cues[mark], p));
    for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${mark}: "${Object.values(phrases)[i]}" comes after "${Object.values(phrases)[i - 1]}"`);
  }
  assert.deepStrictEqual(Object.keys(s.CUES), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide']);
});

test('the trust beat films the Gates page: a team policy with a lock is committed to main for its Locked chip (bw-qkbm)', () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-policy-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: dir, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'init');
    s.landTeamPolicy(dir);
    const landed = JSON.parse(git('show', 'refs/beadweaver/main:.beadweaver/settings.json'));
    assert.deepStrictEqual(landed, s.TEAM_POLICY);
    assert.ok(landed.gates.merge.lock, 'the Merge gate is locked by the team');
    assert.strictEqual(git('rev-parse', 'refs/beadweaver/main'), git('rev-parse', 'main'), 'the integration ref is main, so bead branches descend from it');
    assert.strictEqual(git('status', '--porcelain'), '', 'the policy is committed, not left in the tree');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
