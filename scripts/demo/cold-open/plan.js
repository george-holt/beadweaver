'use strict';

/*
 * The cold-open film's plan (bw-ysqd): 22 seconds of product footage on one left-to-right camera move, cut from the
 * explainer's recorded takes and voiced by the narration clip in docs/demos/cold-open/narration/. Pure: this module
 * turns the clip's word timings into shots, clips, dissolves and the camera's path; build.js runs ffmpeg on the result.
 *
 * The move (docs/demos/cold-open/README.md "The camera"). One velocity profile for the whole film, `panD(T)` the source
 * pixels the camera has travelled by film time T: it eases in once (EASE_IN), then travels at SPEED, then eases out once
 * (EASE_OUT) to rest before Merge is pressed. Every clip is a crop of its recording whose left edge is `x0 + panD(T) -
 * panD(clip start)`, so a clip keeps moving at that speed whatever else is happening around it, and in a dissolve both the
 * outgoing and the incoming clip are moving at it. (The explainer's own crossfade freezes the outgoing frame, which would
 * stop the pan at every dissolve: assemble.js "lends its last frame".)
 */

const { narrationSource } = require('../narration-source');
const { shutter } = require('../explainer/camera');

const FPS = 60;
/** The pan is cropped from the recording scaled up this much, so it moves by fractions of a source pixel. */
const SUPERSAMPLE = 2;
const OUTPUT = { width: 1920, height: 1080 };
// The takes record 3840x2016 (frame.js windowSize, bw-gtru: no caption band under the picture); 1776 was the height before.
const SOURCE = { width: 3840, height: 2016 };
/** The crop is 1/ZOOM of the recording's width, 16:9. The bead asks for 1.3 to 1.4x. */
const ZOOM = 1.4;
const CROP = { width: Math.round(SOURCE.width / ZOOM), height: Math.round((SOURCE.width / ZOOM) * 9 / 16) };
/** Camera speed, as a share of the film frame's width per second (the bead: about 3 to 4%). */
const SPEED_PERCENT = 3.2;
/** Source pixels per second. */
const SPEED = (SPEED_PERCENT / 100) * CROP.width;
const EASE_IN = 0.6;
const EASE_OUT = 0.8;
/** Every dissolve is this many frames: a third of a second (the bead: 8 to 12 frames at 30 fps). */
const DISSOLVE_FRAMES = 20;
const DISSOLVE = DISSOLVE_FRAMES / FPS;
/** Seconds of silence before the narration begins: the spec is on screen for a moment first. */
const LEAD_IN = 1;
/** The film's length for a voice: 26 s for the user's recorded read, which runs 23.4 s (the default); 23 s for the Kokoro clip (21.8 s with the lead-in). */
const totalFor = (source) => (source === 'kokoro' ? 23 : 26);
const TOTAL = totalFor(narrationSource());

/** Where a voice's clip of the film is, and the command that makes it: `{ dir, file, fix }`. The user's read is cut into the explainer's voiceover/ (explainer/align.js --cold-open). */
function narrationFor(source, repo = require('node:path').join(__dirname, '..', '..', '..')) {
  const path = require('node:path');
  const demos = path.join(repo, 'docs', 'demos');
  return source === 'kokoro'
    ? { dir: path.join(demos, 'cold-open', 'narration'), file: '01-cold-open.wav', fix: 'npm run demo:narrate -- cold-open' }
    : { dir: path.join(demos, 'explainer', 'voiceover'), file: '00-cold-open.wav', fix: 'npm run demo:align-voiceover -- --cold-open --wav <the read>; or BW_NARRATION=kokoro for the generated voice' };
}
const FADE_OUT = 1;
/** Dark the page shows left of the window's edge: the padding that lets the camera arrive at Merge at rest. */
const PAD_COLOR = '0x101114';
const PAD_LEFT = 360;

/** The take of the explainer's sections 4, 5 and 7, which both films are cut from (footage.js says where the recordings are). */
const SECTIONS457 = 'sections457';

/**
 * The Dependencies graph with the pieces running, in sections457's take: the take holds it, its cards unlit, from its
 * `running-hold` mark to its `parallel` mark (sections457.js COLD_OPEN_HOLD_S). The clip opens RUNNING_LEAD into the hold, uses
 * RUNNING_SRC_SECONDS of it and holds its last frame for the rest. The Ready graph is not shown: the graph is only on screen
 * while the beads are working.
 */
const RUNNING_LEAD = 0.1;
const RUNNING_SRC_SECONDS = 5.6;

/**
 * The decision-page walk of sections457's take (explainerSections457.demo.ts): the page at its top for
 * `topHoldS`, then one slow scroll of `scrollS` seconds (a `rampS` ramp at each end, steady between) down through the Customer
 * value and the Checks to the Acceptance criteria, where it stops and holds for `endHoldS` with nothing lit (a lit heading scrolled itself to the middle of the screen: the page jumped back up, bw-fjvz). It starts at the take's `walk-top` mark.
 */
const WALK = { topHoldS: 1, scrollS: 6.2, rampS: 1, endHoldS: 3.5 };
/** The clip opens this far into the top hold, so the scroll starts just after the dip into the walk has cleared. */
const WALK_LEAD = 0.45;

/** The questions clip opens this long before the first box is ticked: the features question is up, so it does not pop in beside the dissolve. */
const TICK_LEAD = 1.3;
/** Where that clip opens in a recording with no `first-tick` mark (filmed before bw-djga). */
const QUESTIONS_AT = 14.5;

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Where the film cuts its recordings, read from what they logged (bw-djga; these were seconds typed in from one recording, so
 * a new one needed them measured again). `beats457` and `clicks457` are the sections 4, 5, 7 take's beats.json and clicks.json,
 * `beatsQuestions` the questions scene's beats.json if it has one. Each result is a second of its recording.
 */
function footageTimes({ beats457, clicks457, beatsQuestions }) {
  const mark = (doc, name) => doc?.beats.find((b) => b.name === name)?.t;
  const older = (what) => new Error(`the sections 4,5,7 recording ${what}: it was filmed before the cold open shared it; film it again (npm run demo:cold-open-take, or npm run demo:explainer-take)`);
  const need = (name) => {
    const t = mark(beats457, name);
    if (t === undefined) throw older(`has no "${name}" mark`);
    return t;
  };
  const merge = clicks457.clicks.find((k) => k.label === 'Merge');
  if (!merge) throw new Error('the sections 4,5,7 recording logged no "Merge" click');
  const running = round3(need('running-hold') + RUNNING_LEAD);
  const runningUntil = need('parallel');
  if (runningUntil < running) throw older('holds the running graph after its "parallel" mark, not before');
  if (running + RUNNING_SRC_SECONDS > runningUntil) throw new Error(`the running graph is held to ${runningUntil}s, short of the ${RUNNING_SRC_SECONDS}s the cold open uses from ${running}s`);
  const tick = mark(beatsQuestions, 'first-tick');
  return { running, runningUntil, walkTop: need('walk-top'), merge: merge.t, questions: tick === undefined ? QUESTIONS_AT : round3(tick - TICK_LEAD) };
}

const onFrame = (t) => Math.round(t * FPS) / FPS;

/** The first word of `words` (a words.json: [{w, s, e}]) that matches `re`, at or after word index `from`. */
function wordIndex(words, re, from = 0) {
  const i = words.findIndex((w, k) => k >= from && re.test(w.w));
  if (i < 0) throw new Error(`the narration has no word matching ${re}`);
  return i;
}

/**
 * The film times the narration gives the cuts. `words`: the clip's word timings (seconds into the clip). Each boundary
 * is a phrase's first word, a little early so the shot is up before the words reach it.
 */
function cues(words, { leadIn = LEAD_IN } = {}) {
  const at = (re, from) => words[wordIndex(words, re, from)];
  const spec = at(/^spec/);
  const agent = at(/^agent$/);
  const pieces = at(/^broke$/);
  const three = at(/^three$/);
  const some = at(/^some$/);
  const review = at(/^review$/);
  const merge = at(/^merge/);
  const tagline = at(/^Every$/);
  const lastLine = at(/^You$/, wordIndex(words, /^code\.$/));
  const L = leadIn;
  return {
    spec: round3(L + spec.s - 0.34),
    questions: round3(L + agent.s),
    pieces: round3(L + pieces.s),
    running: round3(L + three.s),
    board: round3(L + some.s),
    review: round3(L + review.s),
    tagline: round3(L + tagline.s),
    lastLine: round3(L + lastLine.s),
    narrationEnd: round3(L + words.at(-1).e),
    // Merge lands in the middle of the pause after "and merge".
    merge: round3(L + (merge.e + tagline.s) / 2),
    pause: [round3(L + merge.e), round3(L + tagline.s)],
  };
}

/** The boundaries between the film's clips, in film time: where each dissolve (or, at `running`, the cut) is centred. */
function boundaries(c) {
  // On the frame grid, so every clip is a whole number of frames and a dissolve starts and ends on one.
  return {
    spec2q: onFrame(c.questions - 0.3), // the spec -> the agent's questions
    q2graph: onFrame(c.pieces - 0.3), // the questions -> the pieces (the Dependencies graph, the beads running)
    board2decision: onFrame(c.review + 0.1), // the running graph -> the decision screen, once "review" is said
    decision2whole: onFrame(c.tagline - 0.1), // the decision screen -> the whole decision page (purpose and proof), held to the end
  };
}

/** Where the camera comes to rest: just before Merge is pressed, and in the pause after "and merge". */
function restAt(c) {
  return onFrame(c.merge - 0.45);
}

/**
 * The camera's moves: `[[start, end], ...]` in film seconds. Each move eases in (EASE_IN) from rest, travels at SPEED, and
 * eases out (EASE_OUT) to rest at `end`; between moves the camera is still. A bare number is the one move `[0, number]`.
 */
const asMoves = (moves) => (typeof moves === 'number' ? [[0, moves]] : moves);

/** The source pixels one move has travelled by film time `T`. */
function moveD(T, start, end) {
  const g = Math.min(Math.max(T - start, 0), end - start);
  const tIn = Math.max(0, Math.min(EASE_IN, EASE_IN - g));
  const tOut = Math.max(0, Math.min(EASE_OUT, g - (end - start - EASE_OUT)));
  return SPEED * ((g - EASE_IN / 2) + (tIn * tIn) / (2 * EASE_IN) - (tOut * tOut) / (2 * EASE_OUT));
}

/** The source pixels the camera has travelled by film time `T`. */
function panD(T, moves) {
  return asMoves(moves).reduce((sum, [s, e]) => sum + moveD(T, s, e), 0);
}

/** The camera's speed (source px/s) at film time `T`. */
function panSpeed(T, moves) {
  let v = 0;
  for (const [s, e] of asMoves(moves)) {
    if (T < s || T >= e) continue;
    if (T - s < EASE_IN) v += SPEED * ((T - s) / EASE_IN);
    else if (T > e - EASE_OUT) v += SPEED * ((e - T) / EASE_OUT);
    else v += SPEED;
  }
  return v;
}

/**
 * `panD` as an ffmpeg expression in the clip's frame number `n`, where the clip's first frame is film time `from`.
 * `now` is the expression for the seconds since the clip's first frame (clipFilter passes a sub-frame's instant).
 */
function panExpr(from, moves, now = `n/${FPS}`) {
  const terms = asMoves(moves).map(([s, e]) => {
    const g = `clip(${from}+${now}-${s},0,${e - s})`;
    const tIn = `clip(${EASE_IN}-${g},0,${EASE_IN})`;
    const tOut = `clip(${g}-${e - s - EASE_OUT},0,${EASE_OUT})`;
    return `((${g}-${EASE_IN / 2})+${tIn}*${tIn}/${2 * EASE_IN}-${tOut}*${tOut}/${2 * EASE_OUT})`;
  });
  return `(${round3(SPEED)})*(${terms.join('+')})`;
}

/**
 * The film's clips. Each `{ id, shot, take, recFrom, from, to, x0, y, pad?, pointer?, hold?, whole? }`: `from`/`to` film
 * seconds (a dissolve's two clips overlap by DISSOLVE), `recFrom` the second of its recording the clip opens at, `x0` the
 * crop's left edge in the recording at the clip's first frame (before the camera has moved), `y` its top. `times` is
 * footageTimes' result.
 */
function clips(c, times, { rest = restAt(c), total = TOTAL } = {}) {
  const b = boundaries(c);
  const h = DISSOLVE / 2;
  const f = onFrame;
  // The camera makes one move: eases in once, travels at one speed through every shot, and eases out to rest just before Merge.
  // (`moves` is a list so that a stop can be made; there is none now.)
  const moves = [[0, rest]];
  // The recording's second for a clip showing the decision screen = film second + this, so Merge lands at `c.merge` in the film.
  const delta = times.merge - c.merge;
  // The camera arrives at Merge at rest, its left edge 85 px outside the button (x 45): left of the recording, on the padding.
  const xRest = -40;
  const x5 = (from) => round3(xRest - (panD(rest, moves) - panD(from, moves)));
  // `take` names each clip's recording (footage.js finds it).
  // Left-aligned pages open on `pad`ding left of the window, so the camera moving right never crops the text's left edge.
  const spec = { id: 'spec', shot: 1, take: 'spec', recFrom: 0.8, from: 0, to: f(b.spec2q + h), x0: -300, y: 100, pad: true };
  // The questions: the platform answered and the features question already up, opening TICK_LEAD before its first box is ticked
  // (it goes up 1.5 s before: opening after that avoids a pop-in beside the dissolve), its three boxes ticked 0.75 s apart (film
  // 4.2, 4.95 and 5.7 s, "then filled the gaps"). The take scrolls about 0.7 s after the last, so only 3.25 s are used and the
  // last frame is held through the dip into the graph: nothing changes on screen around the transition.
  const questions = { id: 'questions', shot: 2, take: 'questions', recFrom: times.questions, srcSeconds: 3.25, from: f(b.spec2q - h), to: f(b.q2graph + h), x0: -300, y: 100, pad: true };
  // The Dependencies graph with the three pieces running, their bars moving, up from "broke it down into pieces" through "some
  // finished work to review" (about 5.8 s, to the dip into the decision screen): the only graph shot, since the graph is
  // shown only while the beads are working. The take's Dependencies tab settles to fit before the hold starts (Beadweaver's
  // own zoom-to-fit) and the take lights its cards only after the hold. The camera pans right across it, from the
  // three running cards at the left to the ones waiting on them.
  const running = { id: 'running', shot: 3, take: SECTIONS457, recFrom: times.running, srcSeconds: RUNNING_SRC_SECONDS, from: f(b.q2graph - h), to: f(b.board2decision + h), x0: -250, y: 41, pad: true };
  // The decision screen: its lower half (the evidence, then Merge), the pointer gliding on to Merge and pressing it.
  const merge = { id: 'merge', shot: 4, take: SECTIONS457, recFrom: round3(f(b.board2decision - h) + delta), from: f(b.board2decision - h), to: f(b.decision2whole + h), x0: x5(f(b.board2decision - h)), y: 233, pad: true, pointer: 'merge' };
  // The walk down the decision page (the take's walk marks), the camera still where Merge left it and the page
  // scrolling slowly and steadily under it, top to bottom, through the Customer value ("Every change comes with a purpose"),
  // the Checks, all passed, and their run ("proof that it works", "You've stopped reading the code") to the criteria and their
  // evidence ("You don't have to stop understanding the project"). The clip opens WALK_LEAD s into the top hold, so the scroll
  // (WALK) begins after the dip into it has cleared and ends with the end hold in front of the fade out.
  const walk = { id: 'walk', shot: 5, take: SECTIONS457, recFrom: round3(times.walkTop + WALK_LEAD), from: f(b.decision2whole - h), to: total, x0: x5(total), y: 40, pad: true };
  return { clips: [spec, questions, running, merge, walk], boundaries: b, rest, moves, delta };
}

/** The dissolves, in film time: `{ at, from, to }` the centre and the two clip ids. Every one is DISSOLVE_FRAMES frames. */
function dissolves(plan) {
  const b = plan.boundaries;
  return [
    { at: b.spec2q, from: 'spec', to: 'questions' },
    // A dip through the dark: the terminal's text and the graph's cards, crossfaded, are two busy layouts on top of each other.
    { at: b.q2graph, from: 'questions', to: 'running', dip: true },
    // Another dip: the graph's cards and the decision page's text are two busy layouts too.
    { at: b.board2decision, from: 'running', to: 'merge', dip: true },
    // And another: the same page at another scroll, its text over itself.
    { at: b.decision2whole, from: 'merge', to: 'walk', dip: true },
  ].map((d) => ({ ...d, frames: DISSOLVE_FRAMES, start: round3(d.at - DISSOLVE / 2), end: round3(d.at + DISSOLVE / 2) }));
}

/** A clip's crop (padded coordinates) at its frame `n`, as the film shows it: `{ x, y, width, height }` in source pixels. */
function cropAt(clip, n, moves) {
  const T = clip.from + n / FPS;
  const pad = clip.pad ? PAD_LEFT : 0;
  const max = SOURCE.width + pad - CROP.width;
  const x = Math.max(0, Math.min(max, pad + clip.x0 + panD(T, moves) - panD(clip.from, moves)));
  return { x: round3(x), y: clip.y, width: CROP.width, height: CROP.height };
}

/** The one filter chain for `clip` (an input's video, named by the caller) -> a 1920x1080 stream at FPS. */
function clipFilter(clip, moves, { inLabel, overlayLabel, outLabel }) {
  const dur = round3(clip.to - clip.from);
  // A clip with `srcSeconds` uses only that much of its recording: the last frame is held (tpad) for the rest of the clip,
  // so content that changes later in the recording (a scroll, a new line) is never shown.
  const hold = clip.srcSeconds && !clip.whole ? `,tpad=stop_mode=clone:stop_duration=${dur}` : '';
  const start = `[${inLabel}]setpts=PTS-STARTPTS,fps=${FPS}${hold}`;
  if (clip.whole) {
    // The whole window, held still: the last frame carries on once the recording ends.
    return `${start},tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},scale=${OUTPUT.width}:-2:flags=lanczos,pad=${OUTPUT.width}:${OUTPUT.height}:0:(oh-ih)/2:color=${PAD_COLOR},setsar=1,format=yuv420p[${outLabel}]`;
  }
  // The pointer is drawn into the recording before the crop, so it zooms with the interface.
  const head = overlayLabel ? `${start}[base];[${overlayLabel}]setpts=PTS-STARTPTS[ptr];[base][ptr]overlay=0:0:format=auto:eof_action=pass` : start;
  const pad = clip.pad ? `,pad=${SOURCE.width + PAD_LEFT}:${SOURCE.height}:${PAD_LEFT}:0:color=${PAD_COLOR}` : '';
  const offset = clip.pad ? PAD_LEFT : 0;
  const max = SOURCE.width + offset - CROP.width;
  // The pan is drawn through the film's one shutter (explainer/camera.js `shutter`, bw-tfpx), like every camera move in
  // the explainer: each film frame is repeated `samples` times, each copy cropped where the camera is at its own instant
  // within the shutter, and the copies averaged back to one frame after the crop is scaled to the film's size.
  const sh = shutter(FPS);
  const N = sh.samples;
  const x = `max(0,min(${max},${offset}+${round3(clip.x0)}+${panExpr(clip.from, moves, sh.at(`floor(n/${N})`, 'n'))}-(${round3(panD(clip.from, moves))})))`;
  // The crop moves in whole pixels, so it is cut from the recording scaled up SUPERSAMPLE times: the pan then steps in
  // 1/SUPERSAMPLE source pixel and reads as smooth (a 3 s test pan, 2x at 60 fps, against 1x at 30 fps).
  const k = SUPERSAMPLE;
  const up = `,scale=${(SOURCE.width + offset) * k}:${SOURCE.height * k}:flags=lanczos`;
  return `${head}${pad}${up},fps=${FPS * N},crop=w=${CROP.width * k}:h=${CROP.height * k}:x='${k}*(${x})':y=${clip.y * k}:exact=1,scale=${OUTPUT.width}:${OUTPUT.height}:flags=lanczos${sh.average},setsar=1,trim=duration=${dur},format=yuv420p[${outLabel}]`;
}

/**
 * Caption cues for a read's word timings ([{w, s, e}], seconds into the clip) as .srt text: a cue ends at a word that closes a
 * phrase (a trailing . , ; ? !) or after `maxWords`, and sits on screen from its first word to its last, `leadIn` into the film.
 */
function captionsSrt(words, { leadIn = LEAD_IN, maxWords = 8 } = {}) {
  const groups = [];
  let line = [];
  for (const w of words) {
    line.push(w);
    if (/[.,;:?!]$/.test(w.w) || line.length >= maxWords) { groups.push(line); line = []; }
  }
  if (line.length) groups.push(line);
  const stamp = (t) => {
    const ms = Math.round(t * 1000);
    const p = (n, d) => String(n).padStart(d, '0');
    return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor(ms / 60000) % 60, 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`;
  };
  return `${groups.map((g, i) => `${i + 1}\n${stamp(leadIn + g[0].s)} --> ${stamp(leadIn + g.at(-1).e)}\n${g.map((w) => w.w).join(' ')}\n`).join('\n')}`;
}

module.exports = {
  captionsSrt, FPS, SUPERSAMPLE, OUTPUT, SOURCE, CROP, ZOOM, SPEED, SPEED_PERCENT, EASE_IN, EASE_OUT, DISSOLVE, DISSOLVE_FRAMES, LEAD_IN, TOTAL, totalFor, narrationFor, FADE_OUT,
  PAD_COLOR, PAD_LEFT, SECTIONS457, RUNNING_LEAD, RUNNING_SRC_SECONDS, WALK, WALK_LEAD, TICK_LEAD, QUESTIONS_AT,
  footageTimes, cues, boundaries, restAt, asMoves, moveD, panD, panSpeed, panExpr, clips, dissolves, cropAt, clipFilter,
};
