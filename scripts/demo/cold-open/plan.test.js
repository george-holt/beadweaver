'use strict';

/* The cold open's assembly test (bw-ysqd): the plan build.js runs ffmpeg on. node --test scripts/demo/cold-open/plan.test.js */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const P = require('./plan');

const words = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'cold-open', 'words.json'), 'utf8'));
const c = P.cues(words);
/** What a recording logs, as take.ts and the scenes write it: the marks the cold open is cut at and the Merge click. */
const logged = ({ hold = 6.5, merge = 217.656, tick = 15.8 } = {}) => ({
  beats457: { beats: [{ name: 'sling', t: 2 }, { name: 'running-hold', t: 40 }, { name: 'parallel', t: 40 + hold }, { name: 'walk-setup', t: 192 }, { name: 'walk-top', t: 194.212 }] },
  clicks457: { clicks: [{ t: 180, label: 'Merge… demo-hello.1' }, ...(merge === null ? [] : [{ t: merge, label: 'Merge' }])] },
  ...(tick === null ? {} : { beatsQuestions: { beats: [{ name: 'first-tick', t: tick }] } }),
});
const times = P.footageTimes(logged());
/** These words.json are the generated voice's, so the fixtures plan the film at its length whatever BW_NARRATION is (bw-teyu). */
const TOTAL = P.totalFor('kokoro');
const plan = P.clips(c, times, { total: TOTAL });
const byId = Object.fromEntries(plan.clips.map((k) => [k.id, k]));
const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);
/** The film second a word of the clip is said at (the lead-in added). */
const said = (w, which = 's') => P.LEAD_IN + words.find((x) => x.w === w)[which];

test('cues: each phrase is cued at its own word, in the order the script gives them', () => {
  const order = [c.spec, c.questions, c.pieces, c.running, c.board, c.review, c.tagline, c.lastLine, c.narrationEnd];
  assert.deepStrictEqual([...order].sort((a, b) => a - b), order);
  near(c.questions, P.LEAD_IN + 2.36);
  near(c.merge, P.LEAD_IN + (12.5 + 13.32) / 2, 1e-6, 'Merge lands in the middle of the pause after "and merge"');
  assert.ok(c.merge > c.pause[0] && c.merge < c.pause[1]);
});

test('captionsSrt: one cue per phrase, from its first word to its last, after the lead-in (the recorded read, bw-fjvz)', () => {
  const words = [{ w: 'You', s: 0, e: 0.4 }, { w: 'started', s: 0.4, e: 0.9 }, { w: 'small', s: 1, e: 1.4 }, { w: 'spec.', s: 1.4, e: 1.82 }, { w: 'Your', s: 2.3, e: 2.5 }, { w: 'agent', s: 2.5, e: 2.9 }];
  assert.strictEqual(P.captionsSrt(words, { leadIn: 1 }),
    '1\n00:00:01,000 --> 00:00:02,820\nYou started small spec.\n\n2\n00:00:03,300 --> 00:00:03,900\nYour agent\n');
});

test('the generated voice\'s film runs 20 to 25 seconds, over its narration and a fade-out (these words.json are Kokoro\'s)', () => {
  assert.strictEqual(P.totalFor('kokoro'), 23);
  assert.ok(P.totalFor('kokoro') >= 20 && P.totalFor('kokoro') <= 25);
  assert.ok(c.narrationEnd < P.totalFor('kokoro') - P.FADE_OUT, 'the narration is over before the fade-out');
});

test('the film is voiced by the user\'s recording by default: 26 s, its clip in the explainer\'s voiceover/ (bw-teyu)', () => {
  const { narrationSource } = require('../narration-source');
  const unset = narrationSource({});
  assert.strictEqual(unset, 'voiceover');
  assert.strictEqual(P.totalFor(unset), 26);
  assert.strictEqual(P.totalFor('voiceover'), 26);
  assert.deepStrictEqual(path.relative(path.join(__dirname, '..', '..', '..'), path.join(P.narrationFor('voiceover').dir, P.narrationFor('voiceover').file)).split(path.sep), ['docs', 'demos', 'explainer', 'voiceover', '00-cold-open.wav']);
});

test('BW_NARRATION=kokoro asks for the generated voice: 23 s, its clip in the cold open\'s narration/ (bw-teyu)', () => {
  const n = require('../narration-source').narrationSource({ BW_NARRATION: 'kokoro' });
  assert.strictEqual(`${n} ${P.totalFor(n)} ${P.narrationFor(n).file}`, 'kokoro 23 01-cold-open.wav');
});

test('five shots in the script\'s order, each on screen while its phrase is spoken', () => {
  assert.deepStrictEqual(plan.clips.map((k) => k.shot), [1, 2, 3, 4, 5]);
  assert.deepStrictEqual(plan.clips.map((k) => k.id), ['spec', 'questions', 'running', 'merge', 'walk']);
  const sorted = [...plan.clips].sort((a, b) => a.from - b.from);
  assert.deepStrictEqual(sorted.map((k) => k.id), plan.clips.map((k) => k.id));
  const on = (id, t) => byId[id].from <= t && t <= byId[id].to;
  assert.ok(on('spec', c.spec + 0.3), 'the spec on "a small spec"');
  assert.ok(on('questions', c.questions + 0.5), 'the questions on "your agent asked a few questions"');
  assert.ok(on('running', c.pieces + 0.3), 'the graph, with the beads running, on "broke it down into pieces"');
  assert.ok(on('running', c.running + 0.4), 'and on "three agents building"');
  assert.ok(on('running', c.board + 0.4), 'and on "some finished work"');
  assert.ok(on('running', c.review + 0.05), 'and while "review" is said');
  assert.ok(byId.running.to - byId.running.from >= 5, 'the beads working get over five seconds, one shot');
  assert.ok(byId.running.recFrom + byId.running.srcSeconds <= times.runningUntil, 'the clip ends before the take lights the graph\'s cards: the graph is shown as the beads work, unlit');
  assert.ok(on('merge', c.review + 0.6), 'the decision screen once "review" is said');
  assert.ok(on('merge', c.merge), 'the decision screen at Merge');
  assert.ok(on('walk', c.tagline + 0.3), 'the walk down the decision page on "Every change comes with a purpose and proof that it works"');
  assert.ok(on('walk', c.lastLine + 0.3), 'and on "You don\'t have to stop understanding the project": no cut back to another shot');
  assert.strictEqual(byId.walk.to, TOTAL);
});

test('every dissolve is a third of a second (20 frames at 60 fps), and its two clips overlap for exactly that long', () => {
  const ds = P.dissolves(plan);
  assert.strictEqual(ds.length, 4);
  for (const d of ds) {
    assert.ok(d.frames / P.FPS >= 8 / 30 && d.frames / P.FPS <= 12 / 30, 'the bead: 8 to 12 frames at 30 fps');
    assert.strictEqual(d.frames, P.DISSOLVE_FRAMES);
    near(d.end - d.start, d.frames / P.FPS, 1e-3, 'length');
    const [a, b] = [byId[d.from], byId[d.to]];
    near(a.to, d.end, 1e-3, `${d.from} runs to the dissolve's end`);
    near(b.from, d.start, 1e-3, `${d.to} opens at the dissolve's start`);
  }
  assert.ok(!plan.clips.some((k) => k.take === 'sections23'), 'the Ready graph is not shown: the graph is only on screen while the beads are working');
});

test('the camera moves at one steady speed through shots 1 to 4, easing in once and out once', () => {
  const m = plan.moves;
  assert.strictEqual(m.length, 1, 'one move, no stop');
  near(m[0][0], 0, 1e-9);
  near(m[0][1], plan.rest, 1e-9);
  const speeds = [];
  for (let t = 0; t <= TOTAL; t += 1 / P.FPS) speeds.push(P.panSpeed(t, m));
  assert.strictEqual(speeds[0], 0);
  assert.strictEqual(speeds.at(-1), 0);
  near(Math.max(...speeds), P.SPEED);
  near(P.SPEED / P.CROP.width * 100, P.SPEED_PERCENT, 1e-9);
  assert.ok(P.SPEED_PERCENT >= 3 && P.SPEED_PERCENT <= 4, 'about 3-4% of the frame width a second');
  // Steady through the first three transitions (the dissolve and the two dips); the last is after the camera has come to rest.
  const ds = P.dissolves(plan);
  for (const d of ds.slice(0, 3)) {
    for (let t = d.start; t <= d.end; t += 1 / P.FPS) near(P.panSpeed(t, m), P.SPEED, 1e-9, `speed at ${t}`);
  }
  for (let t = ds[3].start; t <= ds[3].end; t += 1 / P.FPS) near(P.panSpeed(t, m), 0, 1e-9, `speed at ${t}`);
  // ...and the speed integrates to the distance (panD is the velocity profile's integral).
  let sum = 0;
  const dt = 1 / 3000;
  for (let t = 0; t < plan.rest; t += dt) sum += P.panSpeed(t + dt / 2, m) * dt;
  near(sum, P.panD(plan.rest, m), 0.3);
});

test('in a dissolve both clips keep moving, each by the camera\'s step each frame; at rest both are still', () => {
  const step = P.SPEED / P.FPS;
  const ds = P.dissolves(plan);
  for (const [i, d] of ds.entries()) {
    for (const id of [d.from, d.to]) {
      const k = byId[id];
      for (let t = d.start; t < d.end - 1e-6; t += 1 / P.FPS) {
        const n = Math.round((t - k.from) * P.FPS);
        const [a, b] = [P.cropAt(k, n, plan.moves), P.cropAt(k, n + 1, plan.moves)];
        near(b.x - a.x, i < 3 ? step : 0, 0.01, `${id} frame ${n} of the dissolve at ${d.at}`);
      }
    }
  }
});

test('the camera pans across the graph with the beads running, the three running cards entering at the left', () => {
  const k = byId.running;
  const at = (t) => P.cropAt(k, Math.round((t - k.from) * P.FPS), plan.moves).x;
  assert.ok(at(k.to) - at(k.from) > 300, 'the crop moves right by more than 300 source px over the shot');
  assert.ok(at(k.from) - P.PAD_LEFT <= 40, 'and opens with the first card (recording x 40) in the picture');
});

test('the picture is at rest when Merge is pressed, in the pause after "and merge"', () => {
  assert.ok(plan.rest < c.merge);
  assert.ok(plan.rest > c.review, 'the last ease-out is in shot 4');
  assert.ok(P.dissolves(plan)[2].end <= plan.rest - 0.8 + 1e-6, 'the last steady dissolve ends before the ease-out starts');
  for (const k of [byId.merge]) {
    const n0 = Math.round((plan.rest - k.from) * P.FPS);
    if (n0 < 0) continue;
    const [a, b] = [P.cropAt(k, Math.max(0, n0), plan.moves), P.cropAt(k, Math.round((c.merge + 0.5 - k.from) * P.FPS), plan.moves)];
    near(a.x, b.x, 0.5, `${k.id} still from the end of the ease-out to half a second after Merge`);
  }
  // Merge (recording x 45) is in the picture at rest, with room to spare.
  const k = byId.merge;
  const x = P.cropAt(k, Math.round((c.merge - k.from) * P.FPS), plan.moves).x - P.PAD_LEFT;
  assert.ok(x <= 0, `the crop's left edge is at ${x}`);
  assert.ok(x + P.CROP.width > 45 + 160);
  // The recording's own Merge click is the film's.
  near(k.recFrom + (c.merge - k.from), times.merge, 1e-2);
});

test('footageTimes: every cut is read from the recording\'s own marks and clicks, so another recording is cut at its own (bw-djga)', () => {
  assert.deepStrictEqual(times, { running: 40 + P.RUNNING_LEAD, runningUntil: 46.5, walkTop: 194.212, merge: 217.656, questions: 14.5 });
  const later = logged({ merge: 230, tick: 20 });
  for (const b of later.beats457.beats) b.t += 5;
  const moved = P.clips(c, P.footageTimes(later), { total: TOTAL });
  const at = (id) => moved.clips.find((k) => k.id === id).recFrom - byId[id].recFrom;
  near(at('running'), 5, 1e-3);
  near(at('walk'), 5, 1e-3);
  near(at('merge'), 230 - 217.656, 2e-3);
  near(at('questions'), 4.2, 1e-3);
  assert.deepStrictEqual(moved.clips.map((k) => [k.id, k.from, k.to]), plan.clips.map((k) => [k.id, k.from, k.to]), 'the film\'s own times are the narration\'s, whatever the footage');
  assert.strictEqual(P.footageTimes(logged({ tick: null })).questions, P.QUESTIONS_AT, 'a questions recording with no mark opens where it always did');
});

test('footageTimes: a recording it cannot cut is refused, naming what it lacks and how to film one (bw-djga)', () => {
  for (const name of ['running-hold', 'parallel', 'walk-top']) {
    const l = logged();
    l.beats457.beats = l.beats457.beats.filter((b) => b.name !== name);
    assert.throws(() => P.footageTimes(l), (e) => e.message.includes(`"${name}"`) && e.message.includes('demo:cold-open-take'));
  }
  assert.throws(() => P.footageTimes(logged({ merge: null })), /no "Merge" click/);
  assert.throws(() => P.footageTimes(logged({ hold: 5 })), /short of the 5\.6s/);
  assert.throws(() => P.footageTimes(logged({ hold: -1 })), /after its "parallel" mark.*film it again/, 'the order the 2026-12-01 recording logged');
});

test('the take holds the running graph for as long as the cold open uses it (bw-djga)', () => {
  const { COLD_OPEN_HOLD_S } = require('../explainer/sections457');
  assert.ok(COLD_OPEN_HOLD_S >= P.RUNNING_LEAD + P.RUNNING_SRC_SECONDS, `${COLD_OPEN_HOLD_S}s`);
});

test('the walk: the camera stays where Merge left it and the page scrolls slowly and steadily, top to bottom, under the closing lines', () => {
  const k = byId.walk;
  const n = Math.round((k.to - k.from) * P.FPS);
  const x0 = P.cropAt(k, 0, plan.moves).x;
  near(x0, P.cropAt(byId.merge, Math.round((c.merge - byId.merge.from) * P.FPS), plan.moves).x, 1e-6, 'the same camera position as at Merge');
  for (let i = 0; i <= n; i++) near(P.cropAt(k, i, plan.moves).x, x0, 1e-6, `the camera does not move in the walk (frame ${i})`);
  // The take's stops, in film time: film second = k.from + (take second - k.recFrom), with the take's walk starting at its walk-top mark.
  const W = P.WALK;
  const film = (takeSecond) => k.from + (takeSecond - k.recFrom);
  const scroll = [film(times.walkTop + W.topHoldS), film(times.walkTop + W.topHoldS + W.scrollS)];
  assert.ok(film(times.walkTop) <= k.from + P.DISSOLVE, 'the walk is at its top by the time the dip has finished');
  assert.ok(scroll[0] >= k.from + P.DISSOLVE, `the scroll starts after the dip into the walk (${scroll[0]})`);
  assert.ok(scroll[0] <= c.tagline + 0.6, `and with the first closing line (${scroll[0]})`);
  assert.ok(scroll[1] >= c.lastLine && scroll[1] <= c.lastLine + 1.5, `it reaches the criteria as the last line begins (${scroll[1]})`);
  assert.ok(scroll[1] <= TOTAL - P.FADE_OUT + 1e-6, `and is done before the fade out (${scroll[1]})`);
  assert.ok(W.rampS * 2 < W.scrollS, 'one steady scroll with a ramp at each end');
  assert.ok(W.scrollS >= 6, 'slow: at least six seconds');
  assert.ok(k.to - scroll[1] >= 2, 'the criteria are on screen at rest for at least two seconds');
  assert.ok(times.walkTop + W.topHoldS + W.scrollS + W.endHoldS - k.recFrom >= k.to - k.from, 'the take holds the end long enough for the clip');
});

test('every clip is cut from inside its recording, and pans stay inside the picture', () => {
  const lengths = { [P.SECTIONS457]: 225, spec: 10.2, questions: 21.5 };
  for (const k of plan.clips) {
    assert.ok(k.recFrom >= 0 && k.recFrom < lengths[k.take], `${k.id} opens inside its recording`);
    assert.ok(k.recFrom + (k.to - k.from) <= lengths[k.take] + 1e-9 || k.srcSeconds, `${k.id} ends inside its recording`);
    for (let n = 0; n <= Math.round((k.to - k.from) * P.FPS); n++) {
      const cr = P.cropAt(k, n, plan.moves);
      const pad = k.pad ? P.PAD_LEFT : 0;
      assert.ok(cr.x >= 0 && cr.x + cr.width <= P.SOURCE.width + pad, `${k.id} frame ${n} x ${cr.x}`);
      assert.ok(cr.y + cr.height <= P.SOURCE.height);
    }
  }
});

test('a left-aligned page keeps its left edge in the picture while the camera moves right', () => {
  // The spec's preview and the terminal start 100 px in.
  for (const [id, edge] of [['spec', 100], ['questions', 40]]) {
    const k = byId[id];
    for (let n = 0; n <= Math.round((k.to - k.from) * P.FPS); n++) {
      const left = P.cropAt(k, n, plan.moves).x - P.PAD_LEFT;
      assert.ok(left <= edge, `${id} frame ${n}: the crop's left edge is at ${left}, past the text at ${edge}`);
    }
  }
});

test('the crop is 16:9 at 1.3 to 1.4x', () => {
  assert.ok(P.ZOOM >= 1.3 && P.ZOOM <= 1.4);
  near(P.CROP.width / P.CROP.height, 16 / 9, 0.002);
});

test('panExpr is panD: the ffmpeg expression and the plan agree', () => {
  // Evaluate the expression with a minimal interpreter of the functions it uses.
  const evalExpr = (expr, n) => {
    const fn = { min: Math.min, max: Math.max, clip: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) };
    return new Function('n', 'min', 'max', 'clip', `return ${expr};`)(n, fn.min, fn.max, fn.clip);
  };
  for (const from of [0, 3.783, 8.333, 11.7167]) {
    for (const n of [0, 7, 30, 61, 150, 300]) {
      const T = from + n / P.FPS;
      near(evalExpr(P.panExpr(from, plan.moves), n), P.panD(T, plan.moves), 0.01, `at ${T}`);
    }
  }
});

test('the pan is drawn through the film\'s one shutter: each film frame cropped at BLUR.samples instants and averaged (bw-tfpx)', () => {
  const { BLUR, shutter } = require('../explainer/camera');
  const N = BLUR.samples;
  const clip = plan.clips.find((k) => !k.whole);
  const filter = P.clipFilter(clip, plan.moves, { inLabel: '0:v', overlayLabel: null, outLabel: 'o' });
  assert.ok(filter.includes(`fps=${P.FPS * N},crop=`), `the crop sees ${N} copies of each film frame: ${filter}`);
  assert.ok(filter.includes(`flags=lanczos${shutter(P.FPS).average},setsar=1`), `averaged as the explainer's camera is: ${filter}`);
  // Each copy is cropped where the camera is at its own instant: spread over BLUR.shutter of a frame, centred on the frame.
  const fn = { clip: (v, lo, hi) => Math.max(lo, Math.min(hi, v)), mod: (a, b) => a % b, floor: Math.floor };
  const expr = P.panExpr(clip.from, plan.moves, shutter(P.FPS).at(`floor(n/${N})`, 'n'));
  const at = (n) => new Function('n', 'clip', 'mod', 'floor', `return ${expr};`)(n, fn.clip, fn.mod, fn.floor);
  for (const frame of [30, 90, 200]) {
    for (const sub of [0, 3, N - 1]) {
      const T = clip.from + frame / P.FPS + ((sub / N - 0.5) * BLUR.shutter) / P.FPS;
      near(at(frame * N + sub), P.panD(T, plan.moves), 0.01, `frame ${frame} copy ${sub}`);
    }
  }
  const still = plan.clips.find((k) => k.whole);
  if (still) assert.ok(!P.clipFilter(still, plan.moves, { inLabel: '0:v', overlayLabel: null, outLabel: 'o' }).includes('tmix='), 'a clip held still is drawn once');
});
