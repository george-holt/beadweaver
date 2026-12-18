'use strict';

/*
 * The explainer film (bw-zdzd.7): docs/demos/explainer/take-<n>/film.mp4 from the slides (docs/demos/explainer/slides/,
 * slides.js, bw-zdzd.3), the two screen takes run.js records into that take -- sections23/ (sections 2 and 3,
 * bw-zdzd.4) and sections457/ (sections 4, 5 and 7, bw-zdzd.5) -- and terminals/ (the cold open's eight real Claude Code
 * sessions, terminals.js), the narrator's clips (align.js voicedBeats, bw-zdzd.6/.8), captions and the
 * shared cursor overlay from each take's clicks.json. Model: scripts/demo/dale/assemble.js (bw-dbjw.8), whose
 * fit, captions and beat marks this reuses.
 *
 * The narration sets the pace: each beat lasts as long as its footage or its clip plus TAIL, whichever is longer, and
 * a beat whose footage runs out first holds its last frame. A slide beat lasts its clip plus TAIL. The takes are filmed
 * to the same lengths (footageHolds: sections23.js and sections457.js hold each beat for it), so the footage matches the
 * narration rather than the script's windows (George, 2026-10-28, after cutting the script to draft 1.2).
 *
 * Where each slide goes is the script's: a slide's section (slides.json) must be the section of the beat it is shown
 * in, and every slide is shown once, in slides.json's order (its variants and repeats aside). The title card is shown
 * both first and after the close, the terminals' zoom out (ZOOM) in its poster slide's place, and the long
 * conversation's figures as captions over its footage.
 * Each fix opens on a two-second recall of the failure it answers (the script's "caption for two seconds, the first
 * failure's slide line"): that failure's slide again, outside the shown-once order. Pure: planFilm, filmArgs.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { captionCues, readMarks } = require('../dale/assemble');
const { voicedBeats } = require('./align');
const { speechParts } = require('../run-narrate');
const { aboveCaptions, STRIP_HEIGHT, stripId, PICTURE } = require('./slides');
const { PAPER } = require('./slide-pages');
const { OUTPUT, FRAME, PICTURE_HEIGHT, TAKE_PICTURE, THEME } = require('./frame');
const { toSrt, findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../recorder');
const { followPath, slicePath, cameraFilter, shutter, stateAt, closerTo, EASE_SCALE } = require('./camera');
/** The paint mark the take logs once the README piece's bead panel has its content (explainerSections23.demo.ts); a hand frame is reached at it. */
const STATE_PAINT = 'State: bead panel';
const { viewerMinimum, countWords, slideCounts, takeCounts, retime, pacingReport, formatReport } = require('./pacing');

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_DIR = path.join(ROOT, 'docs', 'demos', 'explainer');
const SLIDES_DIR = path.join(DEMO_DIR, 'slides');

/** The scripted long chat (the "make the tests pass" film, scripts/demo/make-tests-pass/run.js, bw-vqgf; no model runs), kept in the repo beside the slides; played whole in section 1. */
const LONG_CONVERSATION = 'long-conversation';
const FOOTAGE_DIR = path.join(DEMO_DIR, 'footage');
/** Seconds a fix's recall of its failure is shown before its footage (the script's "caption for two seconds"). */
const RECALL_SECONDS = 2;
const TITLE_SECONDS = 6;
/** The closing title card's slide. */
const TITLE_SLIDE_ID = 'title-card';
/**
 * A slide's entrance (bw-mcqv): the slide arrives as one piece (its lines are one picture, slides.js), once, on its first
 * showing; a slide carried on, shown again or recalled does not move again. Which one is the slide's own (slides.json `entrance`,
 * bw-xevr): `rise` (the stat, quote and figure slides) lifts it RISE pixels into place on outExpo over the slide's own paper; `fade`
 * (the slides with the art band across the top: title, chapter cards, closing) only fades in, since a band lifted 48px would leave a
 * gap above it. `pop` grows it from `from` of its size to full on outBack, a ten percent overshoot (mcut's curves,
 * skills/mcut-editing/references/animation.md); no slide asks for it since the Cobalt Paper slides are full-bleed. All fade in over
 * `fade` seconds. `seconds` is how long the motion takes: the text is at rest only after it, so a slide's viewer minimum counts from
 * there (planFilm). The template's staged title (band, then lockup, then tagline) and the stat zoom's camera move need the slide in
 * layers or a move between two stills, which a one-still slide cannot do; slides.js says so in the film's README.
 */
const ENTRANCE = { seconds: 0.7, fade: 0.45, rise: 48, from: 0.9 };
/** A caption's rise as it fades in (the template's "lines rise in", bw-xevr): pixels, and the seconds it takes on outExpo. */
const CAPTION_RISE = { px: 24, seconds: 0.6 };
/** Seconds before a word's spoken onset its highlight lands (bw-xnsz): a late cue reads worse than an early one. */
const HIGHLIGHT_LEAD = 0.1;
/** outExpo and outBack (easings.net) of the progress `p` (an ffmpeg expression in 0..1), as expressions. */
const outExpo = (p) => `((1-pow(2,-10*(${p})))/(1-pow(2,-10)))`;
const outBack = (p) => `(1+2.70158*pow((${p})-1,3)+1.70158*pow((${p})-1,2))`;
/**
 * The ffmpeg for `preset`: `pre` filters the slide's rgba still, `overlay` the overlay options placing it over the
 * background (both in the film's own time: the slide starts at 0).
 */
function entranceFilter(preset) {
  const progress = `min(t/${ENTRANCE.seconds},1)`;
  const fade = `fade=t=in:st=0:d=${ENTRANCE.fade}:alpha=1`;
  if (preset === 'pop') {
    const size = (dim) => `2*trunc(${dim}*(${ENTRANCE.from}+${1 - ENTRANCE.from}*${outBack(progress)})/2)`;
    return {
      pre: `${fade},scale=w='${size('iw')}':h='${size('ih')}':eval=frame`,
      overlay: `x='(main_w-overlay_w)/2':y='(main_h-overlay_h)/2'`,
    };
  }
  if (preset === 'rise') return { pre: fade, overlay: `x=0:y='${ENTRANCE.rise}*(1-${outExpo(progress)})'` };
  if (preset === 'fade') return { pre: fade, overlay: 'x=0:y=0' };
  throw new Error(`no entrance ${preset}`);
}
/** Seconds a cut's crossfade takes: the last frame before it dissolving over the start of what follows. */
const CROSSFADE = 0.7;
/** The crossfade between two slides: their text is on screen together for this long, so it is shorter (bw-pekz). */
const SLIDE_CROSSFADE = 0.3;
/**
 * A scene change (a cut that is not slide into slide) fades through an in-between frame (bw-zdrm), not a crossfade: the shot before fades
 * out to a plate with a short blue rule across its middle, and the new shot fades in from it. `seconds` is the whole change, half
 * out and half in; the film is not lengthened by it. The plate is the paper of the Cobalt Paper slides (bw-xevr) when a slide is on
 * either side of the cut, so a slide leaves to and arrives from its own paper with the template's blue rule, and a cut between two
 * pieces of footage keeps the plate in VS Code Dark Modern's panel grey (bw-zdrm) -- footage fades through dark, never through a flash of cream.
 */
const THROUGH = { seconds: 0.8, rule: { width: 360, height: 4 } };
/** The plate's lavfi source: the paper (`paper`) or the theme's panel colour at the film's frame, the rule across its centre. */
function throughPlate(paper = false) {
  const { width, height } = THROUGH.rule;
  const [plate, rule] = paper ? [PAPER.paper, PAPER.blue] : [THEME.panel, THEME.accent];
  return `color=c=${plate}:s=${OUTPUT.width}x${OUTPUT.height}:r=${OUTPUT.fps},drawbox=x=${(OUTPUT.width - width) / 2}:y=${(OUTPUT.height - height) / 2}:w=${width}:h=${height}:color=${rule}:t=fill`;
}
/** Seconds the Mona Lisa reroll is held after its clip ends: the film's one deliberate silence (bw-acee). */
const REROLL_HOLD = 3;
/** Seconds the strip's lit word takes to move: the new strip fading in over the old one (bw-fymg). */
const STRIP_FADE = 0.5;
/** Seconds a caption (a figure, a quote) takes to fade in over its picture. */
const CAPTION_FADE = 0.5;
/** How opaque the PILOT slide is over the Dispatch panel, and how long it takes to light up. */
const PILOT_OPACITY = 0.82;
const PILOT_FADE = 0.6;
/**
 * The captions' style (no longer burned in, bw-fjvz: they are a soft track a player draws or hides). libass lays an .srt out on
 * a 288-line canvas scaled to the frame, so a cue of up to two lines sits within captionTop() of the bottom. No band is kept
 * for it (bw-gtru): slides.js keeps its slides above CAPTION_TOP, itself above captionTop().
 */
const CAPTION_STYLE = { fontSize: 10, marginV: 4, outline: 1 };
const CAPTION_CANVAS = 288;
function captionTop() {
  const { fontSize, marginV, outline } = CAPTION_STYLE;
  return OUTPUT.height - ((marginV + 2 * 1.25 * fontSize + outline) * OUTPUT.height) / CAPTION_CANVAS;
}

/**
 * The cold open's zoom out (George, 2026-10-28): one terminal, four, then eight, over the terminals take
 * (terminals.js: eight real Claude Code sessions in a 3x3 editor grid, the ninth cell empty). `ease` is each step's
 * length in seconds; `skip` how far into the take the zoom starts.
 */
const ZOOM = { ease: 1.1, skip: 1, busy: 6 };

/**
 * Where the zoom starts in the terminals take, in seconds: the first second at least ZOOM.busy sessions were working
 * (terminals.json's busyPerSecond, sampled each second from the take's start), else the busiest second, else ZOOM.skip.
 */
function zoomStart(busyPerSecond) {
  if (!busyPerSecond.length) return ZOOM.skip;
  const first = busyPerSecond.findIndex((n) => n >= ZOOM.busy);
  return first >= 0 ? first : busyPerSecond.indexOf(Math.max(...busyPerSecond));
}

/**
 * One zoom step as an ffmpeg expression, 0 before `from` seconds and 1 `ease` seconds after, on camera.js's easeOutExpo (bw-zdrm:
 * the push-ins and the terminals' zoom-out were smoothstep, the one camera move the exponential ease had not reached). `t` is the
 * expression for the time in seconds.
 */
const expoStep = (t, from, ease) => `((1-pow(2,-10*clip((${t}-(${from.toFixed(3)}))/${ease},0,1)))*${EASE_SCALE})`;

/** One steady (linear) zoom step as an ffmpeg expression: 0 before `from` seconds, 1 `ease` seconds after, a straight ramp between. */
const linearStep = (t, from, ease) => `clip((${t}-(${from.toFixed(3)}))/${ease},0,1)`;

/**
 * The zoom's three framings in the terminals take, from its panes.json (each grid cell's rectangle, in the grid's
 * column-by-column order): one is the top-left cell, four the top-left 2x2 (cells 1, 2, 4, 5, the asking session at 2),
 * eight the whole window. The take is padded to 16:9 for the zoom (`canvas`, `top` the rows added above); each view is
 * `{ z, cx, cy }` in that canvas, z how far in.
 */
function zoomViews(cells, take) {
  if (cells.length !== 9) throw new Error(`the terminals take's panes.json has ${cells.length} cells, not a 3x3 grid`);
  const canvas = { width: take.width, height: Math.round((take.width * 9) / 16 / 2) * 2 };
  if (canvas.height < take.height) throw new Error(`the terminals take is taller than 16:9 (${take.width}x${take.height})`);
  const top = Math.round((canvas.height - take.height) / 2);
  const view = (rs) => {
    const x0 = Math.min(...rs.map((r) => r.x));
    const y0 = Math.min(...rs.map((r) => r.y));
    const x1 = Math.max(...rs.map((r) => r.x + r.w));
    const y1 = Math.max(...rs.map((r) => r.y + r.h));
    const w = Math.max(x1 - x0, ((y1 - y0) * 16) / 9);
    return { z: canvas.width / w, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + top };
  };
  return {
    canvas,
    top,
    one: view([cells[0]]),
    four: view([cells[0], cells[1], cells[3], cells[4]]),
    eight: { z: 1, cx: canvas.width / 2, cy: canvas.height / 2 },
  };
}

/**
 * When each spoken part of a clip starts, in seconds: its `(beat)` pauses as they are, and each part between them timed
 * by its share of the clip's characters (as captionCues times captions). `[{ t, text }]`, in order.
 */
function phraseTimes(text, duration) {
  const parts = speechParts(text);
  const silence = parts.filter((p) => typeof p === 'number').reduce((a, b) => a + b, 0);
  const chars = parts.filter((p) => typeof p === 'string').reduce((a, p) => a + p.length, 0);
  const perChar = Math.max(0, duration - silence) / chars;
  const out = [];
  let t = 0;
  for (const p of parts) {
    if (typeof p === 'number') {
      t += p;
      continue;
    }
    out.push({ t: Math.round(t * 1000) / 1000, text: p });
    t += p.length * perChar;
  }
  return out;
}

/** When the spoken part starting with `phrase` begins in the clip, in seconds; refuses a clip that never says it. */
function phraseAt(text, duration, phrase) {
  const hit = phraseTimes(text, duration).find((p) => p.text.replace(/^[\s*]+/, '').startsWith(phrase));
  if (!hit) throw new Error(`the narration never starts a phrase with "${phrase}": ${text}`);
  return hit.t;
}

/** When the zoom steps out, in seconds into its beat: where "Four" and "Eight" are spoken (phraseTimes). */
function zoomSteps(text, duration) {
  const at = {};
  for (const p of phraseTimes(text, duration)) {
    const word = /^\W*(\w+)/.exec(p.text)?.[1];
    if (word === 'Four') at.four = p.t;
    if (word === 'Eight') at.eight = p.t;
  }
  if (at.four === undefined || at.eight === undefined) throw new Error(`the zoom's narration names no "Four" and "Eight" to step out on: ${text}`);
  return at;
}

/**
 * The zoom's ffmpeg filter chain from the terminals take's input label to `out`: the take on its 16:9 canvas, then
 * zoompan moving steadily (linear, in log zoom; the user's choice, bw-zdrm) from one to four at `steps.four` and to eight at `steps.eight`, fitted above
 * the captions like the slides, `duration` seconds long. `views` is zoomViews'.
 */
function zoomChain({ input, views, steps, duration, out }) {
  const { ease } = ZOOM;
  const { canvas, top, one, four, eight } = views;
  // Drawn through the film's one shutter (bw-tfpx), so the zoom-out is blurred while it moves like the follow camera.
  const sh = shutter(OUTPUT.fps);
  const t = sh.at('in', 'on');
  // The one place the user asked for a steady move (bw-zdrm): each step of the zoom-out is linear, not eased.
  const s = (at) => linearStep(t, at, ease);
  const lerp = (k) => `${one[k]}+(${four[k] - one[k]})*${s(steps.four)}+(${eight[k] - four[k]})*${s(steps.eight)}`;
  const lz = `${Math.log(one.z).toFixed(6)}+(${Math.log(four.z / one.z).toFixed(6)})*${s(steps.four)}+(${Math.log(eight.z / four.z).toFixed(6)})*${s(steps.eight)}`;
  return [
    `[${input}]fps=${OUTPUT.fps},setpts=PTS-STARTPTS,setsar=1,pad=${canvas.width}:${canvas.height}:0:${top}:color=${THEME.background},` +
      `zoompan=z='exp(${lz})':x='(${lerp('cx')})-iw/zoom/2':y='(${lerp('cy')})-ih/zoom/2':d=${sh.samples}:s=${OUTPUT.width}x${OUTPUT.height}:fps=${OUTPUT.fps * sh.samples}${sh.average},` +
      `${aboveCaptions()},setsar=1,format=yuv420p,trim=duration=${duration.toFixed(3)},setpts=PTS-STARTPTS[${out}]`,
  ].join(';');
}

/**
 * A take segment's push-in (George, 2026-10-29: "zoom in on the beads when we first show beads executing" until they
 * are readable): eased (easeOutExpo, ZOOM.ease) into `z` times on the point `cx`,`cy` of the film's frame from `at`
 * seconds into the segment, held, and eased back out over the segment's last ZOOM.ease seconds. `scale` is how many
 * times the film's frame the input is: the push-in is drawn from the take at its recorded resolution (2x for a 3840-wide
 * take on its 16:9 canvas), so the text it enlarges is the recording's own pixels, not the fitted frame's. An ffmpeg
 * filter, to the film's frame size.
 */
function pushIn({ z, cx, cy, at, duration, scale = 1, size = OUTPUT }) {
  const { ease } = ZOOM;
  const { width: W, height: H } = size;
  const { fps } = OUTPUT;
  const sh = shutter(fps); // the film's one shutter (bw-tfpx): blurred while it moves
  const t = sh.at('in', 'on');
  const step = (reg, from) => expoStep(t, from, ease);
  const k = `(${step(9, at)}-${step(8, duration - ease)})`;
  const toward = (centre, target) => `(${centre * scale}+(${(target - centre) * scale})*${k})`;
  return `zoompan=z='1+${z - 1}*${k}':x='max(0,min(iw-iw/zoom,${toward(W / 2, cx)}-iw/zoom/2))':y='max(0,min(ih-ih/zoom,${toward(H / 2, cy)}-ih/zoom/2))':d=${sh.samples}:s=${W}x${H}:fps=${fps * sh.samples}${sh.average},setsar=1`;
}

/**
 * A take's canvas at its recorded size: `{ width, height, top, left }`, the take centred with `top` rows above it and
 * `left` columns beside it, padded to `ratio` (16:9 unless a picture's view asks otherwise, viewOf). A take recorded in the
 * shape of its view (frame.js windowSize) is its own canvas.
 */
function canvasOf(width, height, ratio = 16 / 9) {
  const h = Math.max(height, Math.round(width / ratio / 2) * 2);
  const w = Math.max(width, Math.round((h * ratio) / 2) * 2);
  return { width: w, height: h, top: Math.round((h - height) / 2), left: Math.round((w - width) / 2) };
}

/**
 * What a take fills of the film's frame (bw-vjme): `{ width, height, top }` in film pixels -- under the strip when it has
 * one, and always above the caption band. Takes are drawn into this view directly (camera) or fitted to it (fitPicture), never
 * scaled after.
 */
function viewOf(strip) {
  const top = strip ? STRIP_HEIGHT : 0;
  return { width: FRAME.width, height: strip ? TAKE_PICTURE.height : PICTURE_HEIGHT, top };
}

/** `fit` (the biggest size inside the picture above the caption band) for a recording of `width` x `height`. */
function fitPicture(width, height) {
  const f = Math.min(FRAME.width / width, PICTURE_HEIGHT / height);
  const even = (n) => 2 * Math.round((n * f) / 2);
  return { width: even(width), height: even(height) };
}

/** ffmpeg's `pad` of a view-sized picture into the full frame: the strip's rows above, the caption band below. */
const intoFrame = (view) => `pad=${FRAME.width}:${FRAME.height}:(ow-iw)/2:${view.top}:color=${FOOTAGE_BACKGROUND}`;

/**
 * A hand framing (handFraming) of a region of the screen measured by the take (explainerRegions.ts: shares of the window,
 * `{ left, top, right, bottom }`): centred on it and as far in as keeps it inside the view with `margin` (a share of the
 * view) to spare on each side, never past `max`. `canvas` is canvasOf's, `take` the recording's size. `{ z, x, y }`, x and y
 * shares of the recorded screen as a hand framing's are.
 */
function regionFrame(region, { canvas, take, margin = 0.06, max = 3, anchor }) {
  const w = (region.right - region.left) * take.width;
  const h = (region.bottom - region.top) * take.height;
  // The view shows canvas.width / z of the take across and canvas.height / z down.
  const z = Math.max(1, Math.min(max, canvas.width / (w * (1 + 2 * margin)), canvas.height / (h * (1 + 2 * margin))));
  const seen = canvas.height / z / take.height; // the share of the screen's height in view
  const y = anchor === 'top' && seen > region.bottom - region.top
    // The view starts just above the region and runs down past it, so whatever sits above (a form's dropdowns) is off frame.
    ? region.top + seen / 2
    : (region.top + region.bottom) / 2;
  // `reach`: the region's right edge, which a view pinned to the take's left edge (leftEdgeView) must still include.
  return { z, x: (region.left + region.right) / 2, y, reach: region.right };
}

/**
 * The long conversation's chat as a share of the screen's width, its left edge on the screen's: its widest line (the
 * 4,812-file diff) ends about 35% across in footage/long-conversation.mp4, with a margin.
 */
const CHAT_WIDTH = 0.37;
/**
 * Its framing (handFraming, `at` seconds into the recording): in to the chat's width, the frame following the newest line
 * down (the text's lowest row, measured per half second: 0.38 by 5 s, 0.52 by 6 s, 0.57 by 7.5 s, 0.70 by 12 s); then
 * from 12.3 s to 17.3 s out to twice the width, centred low on the punchline, held to the end.
 */
const CHAT_IN = 1 / CHAT_WIDTH;
/**
 * The film's long conversation starts this far into the recording (bw-znuy): the recording opens on an empty prompt for
 * about a second before the first word is typed (0:48 to 0:51 in take-1 was a near-empty screen). The framing's times
 * below are as measured in the recording, so each is moved back by it.
 */
const CHAT_SKIP = 0.9;
const CHAT_FRAMES = [
  { z: CHAT_IN, x: CHAT_WIDTH / 2, y: 0.3 },
  { at: 6, glide: 1, z: CHAT_IN, x: CHAT_WIDTH / 2, y: 0.36 },
  { at: 7.5, glide: 1, z: CHAT_IN, x: CHAT_WIDTH / 2, y: 0.38 },
  { at: 12.1, glide: 0.8, z: CHAT_IN, x: CHAT_WIDTH / 2, y: 0.52 },
  { at: 17.3, glide: 5, z: 1 / (2 * CHAT_WIDTH), x: CHAT_WIDTH, y: 0.6 },
].map((f) => (f.at === undefined ? f : { ...f, at: Math.round((f.at - CHAT_SKIP) * 1000) / 1000 }));

/**
 * The clicks a take's drawn pointer visits. Intent's request and its questions show none (George, 2026-11-21: the clicks
 * were distracting): the request typed, the pick and the ticks are left out, so the pointer first appears at the spec's
 * Preview button. The take still logs them (clicks.json, pointer-targets.js).
 */
const NO_POINTER = { sections23: /^(Type I need to build|Pick |Tick )/ };
/**
 * The film never shows two click rings at once (bw-tuhx): a click followed by another inside a ring's life (overlay.js
 * DEFAULTS.ring) is dropped, the later one kept -- the take's Open Dispatch lands on the whole tab row a moment before the
 * Dependencies tab is clicked, and both rings showed. The follow camera still takes every click (assemble's `targets`).
 */
const pointerClicks = (take, clicks) => {
  const { DEFAULTS } = require('../shared/cursor/overlay');
  const shown = clicks.filter((c) => !NO_POINTER[take]?.test(c.label));
  return shown.filter((c, i) => i === shown.length - 1 || shown[i + 1].t - c.t >= DEFAULTS.ring);
};

/**
 * Where the dice roll pushes in to, and holds the reroll: her head and shoulders (hair top about row 65 of the slide's
 * 1080, shoulders about 420) -- George, 2026-11-21: a little less than her head alone. The portrait picture leaves a thin
 * band of the slide's background either side. Shares of the slide.
 */
// Her face sits about 0.28 of the way down the picture and the picture is 2:3, so the centre follows wherever slides.js puts it (PICTURE, type 6).
const MONA_FRAME = { z: 3, x: (PICTURE.x + (PICTURE.h * 2) / 3 / 2) / 1920, y: (PICTURE.y + 0.2763 * PICTURE.h) / 1080 };
/** The canvas a picture slide is drawn on for a push-in: twice the film's frame, so the zoom stays sharp. */
const PICTURE_CANVAS = { width: 3840, height: 2160, top: 0, left: 0 };
/** The paper a slide sits on unless slides.json says otherwise (its `background`; the quote slide is on the alternate paper), behind its entrance and under its picture. */
const SLIDE_BACKGROUND = PAPER.paper;
/** The footage's background (VS Code Dark Modern's editor background, bw-zdrm): what a take is padded with, which stays dark beside cream slides (the takes are Dark Modern). */
const FOOTAGE_BACKGROUND = THEME.background;
const REPO = ROOT;
/**
 * How much the picture canvas is enlarged before its camera crops it (camera.js cameraFilter `supersample`, bw-zdrm): the dice
 * roll's slow push-in on the Mona Lisa stepped a whole pixel at a time at the long end of its ease-out, which reads as stutter.
 */
const PICTURE_SUPERSAMPLE = 2;
/** Seconds the quote takes to fade out as the push-in starts. */
const PICTURE_TEXT_FADE = 2;

/** The strip with Intent and State lit (the five words counted from 0 in film order): section 3's State beats. */
const STRIP_STATE = [0, 1];

/** The Now board framed on the piece's card, while it is Verifying and Ready to merge (the Steering beat's first two parts). */
const VERIFY_BOARD = { z: 1.4, x: 0.42, y: 0.36 };
/** The plan's one question as /plan-epic prints it, and the words from which it fills the frame with the typed yes (bw-zpxm). */
const PLAN_QUESTION = 'Create the epic and these 8 beads? (yes / no)';
const PLAN_QUESTION_ON = 'Nothing starts until you say yes';
/**
 * The words from which the question counts as being on screen for its viewer minimum: the plan has printed by then and the
 * question sits at the window's bottom, under the README piece. Counting from PLAN_QUESTION_ON left the beat 1.5 s past its
 * narration, a silence gaps.js refuses (bound 0.8 s, bw-txry).
 */
const PLAN_QUESTION_READ_FROM = 'including the line you just added';
/** The window's whole width, nothing cropped: the Now board's three columns whole (bw-ekvv). */
const WHOLE_WIDTH = { z: 1, x: 0.5, y: 0.5 };
/** The paint the take logs when the Dispatch panel is back after the Gates page (sections457.js DISPATCH_BACK_PAINT; assemble.test.js checks they agree). */
const DISPATCH_BACK_PAINT = 'Dispatch panel back from Gates';
/** The verify timelapse's length in seconds: the take's wait sped up to fit, a shorter one held on its last frame to the minimum. */
const TIMELAPSE = { min: 6, max: 8 };

/**
 * The script's twenty narration beats, in film order, each as the parts shown under it: a take from a beat mark
 * (clickLog.ts mark) or played whole, a slide, a recall (a failure's slide, or the terminals' last framing, for
 * RECALL_SECONDS) or a slide shown `again`. A beat's last part takes up whatever its clip needs beyond the parts before
 * it; `until` ends a part where its phrase starts a spoken part. The two screen takes keep their names: sections23
 * (Intent, State) and sections457 (Sling epic, Boundaries, Awareness, Steering, the close).
 */
const BEAT_PARTS = [
  // The title card for its silent hold and the time its entrance took out of it (bw-znuy: held for the whole clip it was a
  // 22 s freeze); the narration then plays over the quote slide, its first line there as the first sentence is spoken and
  // its second on "We don't agree" (bw-bhnp: the Now board shown here before illustrated none of the paragraph's claims).
  [{ slide: 'opening-title', seconds: ENTRANCE.seconds },{ slide: 'opening-quote', variant: true, captions: ['opening-quote-1', 'opening-quote-2'], firstAtStart: true }],
  // The long conversation: the scripted chat plays whole from the first word at 0.13 of its own volume (its keyboard), so
  // its punchline is never trimmed. The narration outlasts the recording, so its last frame (the punchline) is held to the
  // narration's end (`toClipEnd`). The camera opens zoomed to the chat's width, following it down as it grows; from 12.3 s
  // (0:34 in the film) it zooms out over five seconds to twice that width, the chat in the left half, and holds there:
  // the study's figures fade in on the right half as the narration says them, and stay (George, 2026-11-21).
  // bw-zdrm: the chat goes away where the first figure is spoken ("nineteen percent") and its slide takes over the whole screen, the figures
  // fading in centred on it as they are spoken; the slide holds to the narration's end.
  [
    { take: LONG_CONVERSATION, whole: true, skip: CHAT_SKIP, volume: 0.13, cutOn: 'nineteen percent', frames: CHAT_FRAMES },
    { slide: 'failure-long-conversation', captions: ['figure-slower', 'figure-faster'] },
  ],
  // Too many chat windows, shown: one terminal, four, eight, a zoom out over the eight-session take, its steps on "Four"
  // and "Eight" (zoomChain); then a blank slide, each quote fading in as it is spoken.
  [{ zoom: 'terminals-zoom' }],
  [{ slide: 'failure-many-windows', captions: ['failure-many-windows-1', 'failure-many-windows-2'], firstAtStart: true }],
  // The dice roll beside the not-quite Mona Lisa; a second after "roll again and hope" lands, the reroll (her face
  // sideways), held without narration (George, 2026-10-28).
  // From "What comes back" the camera pushes in slowly on her face, the quote fading out, until her face fills most of the
  // frame at the switch; the reroll at that same zoom on her sideways face (George, 2026-11-21). Face centres are shares
  // of the 1920x1080 slide.
  // A hard cut to the reroll right on "hope", both framed alike so her head's outline lines up across it; the reroll
  // held to the clip and four seconds.
  [
    { slide: 'failure-dice-roll', cutOn: 'hope', picture: { on: 'What comes back', ...MONA_FRAME, text: 'failure-dice-roll-text' } },
    { slide: 'failure-dice-roll-reroll', variant: true, afterClip: REROLL_HOLD, picture: MONA_FRAME },
  ],
  // Section 2: the three failures together while their common thread is drawn, then the five words, one more as each is
  // named, all five the slide itself.
  [
    // From "The Microsoft researchers" the three failures crossfade over five seconds into the five things' empty stage
    // (George, 2026-11-21: the five things came in late), which holds until the first word is named.
    { slide: 'failures-together', variant: true, until: 'The Microsoft researchers' },
    // Each word lights HIGHLIGHT_LEAD before it is spoken, on the clip's heard word times (bw-xnsz): one rule for all five.
    { slide: 'five-0', variant: true, crossFrom: { slide: 'failures-together', seconds: 5 }, cutOn: 'Intent', lead: HIGHLIGHT_LEAD },
    { slide: 'five-1', variant: true, cutOn: 'State', lead: HIGHLIGHT_LEAD },
    { slide: 'five-2', variant: true, cutOn: 'Boundaries', lead: HIGHLIGHT_LEAD },
    { slide: 'five-3', variant: true, cutOn: 'Awareness', lead: HIGHLIGHT_LEAD },
    { slide: 'five-4', variant: true, cutOn: 'Steering', lead: HIGHLIGHT_LEAD },
    { slide: 'five-things', seen: true }, // every word was shown, one by one, on the variants before it
  ],
  // Intent and State: straight into the IDE (no failure recalled), the request typed into the session, then its two
  // questions (two marks sharing the beat); the spec it writes; the user's own line; /plan-epic from the spec and yes;
  // then State -- the README piece's bead panel, then the plan drawn on the Dependencies tab, the strip lighting State
  // beside Intent -- and Sling epic, filmed in the other take (sections457) where the agents then run.
  //
  // Each screen take is framed by hand (`frames`, handFraming): a region of the screen per step, measured from take-1's
  // recordings (2026-11-21), so the viewer reads what the narration names. The follow camera only frames the decision
  // screen, whose page scrolls under the pointer.
  [
    // The request as it is typed (wrapped at 100 columns), and then the questions under it: the whole screen for both, so the top of
    // the Claude prompt and the bottom, where the questions are, are in view and nothing reframes between the two (bw-gtru).
    { take: 'sections23', mark: 'request', frames: [{ z: 1, x: 0.5, y: 0.5 }] },
    { take: 'sections23', mark: 'questions', frames: [{ z: 1, x: 0.5, y: 0.5 }] },
  ],
  // The whole screen while "Spec-driven development" is up (the spec just opened in the Markdown Editor, a tab in the Claude
  // window's group, bw-cajp); then down the page as the narration names its parts: what we're building and who it's for, then
  // what "done" means. The page is the whole width now (no preview beside it), so the camera centres on it (x 0.5).
  // The script has the camera reach "Standards the agent added" on "before anyone writes code" (bw-zdrm), a steady pan (`linear`):
  // just below "What done looks like", which "and what" frames. Its y is placed from the page's layout, to be judged in the film.
  [{ take: 'sections23', mark: 'spec', frames: [{ z: 1, x: 0.5, y: 0.5 }, { on: 'The agent writes down', z: 1.6, x: 0.5, y: 0.31 }, { on: 'and what', z: 1.6, x: 0.5, y: 0.5 }, { on: 'before anyone writes code', linear: true, z: 1.6, x: 0.5, y: 0.72 }] }],
  // The user's line typed into the page, in place, and saved.
  [{ take: 'sections23', mark: 'review', frames: [{ z: 1.6, x: 0.5, y: 0.55 }] }],
  // The user asking for the plan (/plan-epic typed at the prompt, and held there), the plan as it prints, the README piece
  // the user's line became, then the question and the yes (bw-zpxm). The prompt line (PLAN_PROMPT) is large and in frame
  // from the beat's start until the plan prints on "an epic, broken into eight pieces" (the take holds the command until
  // then); the question and the typed yes (PLAN_QUESTION) fill the frame from "Nothing starts until you say yes", and the
  // beat lasts as long as the question's viewer minimum needs (`holdAfter`).
  [{
    take: 'sections23',
    mark: 'plan',
    holdAfter: { on: PLAN_QUESTION_READ_FROM, screen: PLAN_QUESTION },
    frames: [
      { z: 1.5, x: 0.25, y: 0.35 }, // the Claude tab at the top left, where the user clicks back to it, and the prompt line typed at 0.65 down the window (bw-cajp)
      { on: 'an epic, broken into eight pieces', z: 1, x: 0.5, y: 0.5 }, // the whole width: every line from its first character (bw-gkpj)
      { on: 'the line you just added', z: 1.6, x: 0.45, y: 0.75 },
      { on: PLAN_QUESTION_ON, z: 1.9, x: 0.25, y: 0.75 }, // the question and the yes under it, at the window's bottom
    ],
  }],
  // The bead panel framed on its Description and Acceptance criteria alone, as the take measured them (`region` 'state',
  // regionFrame): Type, Priority, Value, Flywheel and Size sit above them, off frame (bw-vjme). The z, x, y are for a take
  // that measured none.
  [{ take: 'sections23', mark: 'state', strip: STRIP_STATE, frames: [
    { z: 1, x: 0.5, y: 0.5 },
    // Not before Open Bead has been picked from the card's menu (bw-puvc): the 1.4 s glide that ends on the paint set off 0.6 s
    // before the pick landed in take 25, the menu item already out of frame.
    { afterPaint: STATE_PAINT, afterAction: 'Open Bead', glide: 0.8, region: 'state', anchor: 'top', z: 2, x: 0.3, y: 0.35 },
    // The whole window again before the user closes the bead form by its tab's close button, at the window's top (bw-puvc).
    { beforeAction: 'Close the bead form', glide: 0.8, z: 1, x: 0.5, y: 0.5 },
  ] }],
  // The whole epic's graph while "The plan also defines" is said; the three root cards, framed to be read, from "which work
  // can start right away"; the camera pulling back to the whole plan on "wait on a dependency" (bw-vjme: held at one framing
  // before, the cards' text about 9 px). Regions as the take measured them ('roots', 'plan').
  [{
    take: 'sections23',
    mark: 'graph',
    strip: STRIP_STATE,
    frames: [
      { region: 'plan', z: 1.25, x: 0.57, y: 0.5 },
      { on: 'which work can start right away', region: 'roots', z: 2, x: 0.35, y: 0.4 },
      { on: 'wait on a dependency', region: 'plan', z: 1.25, x: 0.57, y: 0.5 },
    ],
  }],
  // The launch as the user does it (bw-ddse): the footage opens on the Dependencies graph, the user right-clicks the epic and
  // picks Start Epic… from the menu (region 'menu': the epic's header with the menu), the preview's list of pieces is read
  // (region 'list') until its page comes to its buttons (region 'buttons'), where Confirm lands; the board takes the frame as it
  // comes forward (sections457.js CUES.sling, bw-tuhx). Regions are as the take measured them; the z, x, y are for a take that
  // measured none. The beat does not open on the preview's paint any more: nothing before the right-click is cut.
  [{
    take: 'sections457',
    mark: 'sling',
    strip: STRIP_STATE,
    frames: [
      { region: 'menu', z: 1.6, x: 0.3, y: 0.3 },
      // The camera is still while Start Epic… lands (the click is 0.66 s before these words): a default 0.8 s glide set off before the
      // click, and with easeOutExpo's fast start the click was already out of frame (bw-pmmr). A shorter glide reaches the same frame on the same words.
      // Nor before Start Epic… has landed (`afterAction`, bw-puvc): with 'because we planned it that way' cut (bw-xnsz) these words come
      // 0.6 s after the pick in one take and 0.2 s after it in the next (4.12 s and 4.50 s into the footage; 'wait' is at 4.72 s).
      { on: 'wait on them', afterAction: 'Start Epic', glide: 0.4, region: 'list', z: 1.6, x: 0.42, y: 0.4 },
      { on: 'a cap on how many run at once', region: 'buttons', z: 1.6, x: 0.42, y: 0.7 },
      { on: 'and running agents come out', glide: 0, lead: 1, z: 1.2, x: 0.58, y: 0.4 }, // the take types into the palette just before this cue (about 0.5 s), so the camera is on the board's framing from a second ahead, not still on the buttons // y high enough that the palette's input (top centre, typing Open Dispatch) is whole in frame (bw-gjwg)
    ],
  }],
  // Boundaries: the agents Sling epic started, already working (framed by the follow camera from the take's own pointer:
  // a hand-set push-in aimed for one layout framed empty space in the next), until "and its own copy of the code" brings
  // up the gates diagram ("Each agent gets its own branch" comes too soon after the recall to show them running at all).
  // It stays for the trust lines, the Merge gate lit on "but it can't merge", then the Gates page.
  [
    { take: 'sections457', mark: 'parallel', until: 'and its own copy', frames: [{ z: 1.4, x: 0.56, y: 0.5 }] }, // the three running root cards lit on the Dependencies graph (x as before the sidebar closed)
    { slide: 'gates-flow' },
  ],
  [
    { slide: 'gates-flow', again: true, until: "but it can't merge" },
    { slide: 'gates-flow-merge', variant: true, until: 'You can set up your rules' },
    // The Gates page from its top, then scrolled to the Merge gate's policy and its lock (bw-rzpw): framed wide enough to keep
    // the page's left edge (x counts the sidebar's share, so it reaches the screen's left edge once clamped) and the gate's rows
    // (the take scrolls them to the upper part of the view) in it through the scroll.
    // From the Dispatch panel's return (the take's paint mark) the window's whole width (bw-ekvv): the Now board's Done column
    // was cut off and the camera panned at z 1.3 / 1.2 in take 19.
    { take: 'sections457', mark: 'trust', frames: [{ z: 1.3, x: 0.3, y: 0.35 }, { afterPaint: DISPATCH_BACK_PAINT, ...WHOLE_WIDTH }] },
  ],
  // Awareness: Working, done and waiting lit on the Now board, shown at the window's whole width with no camera move; the
  // asking card right-clicked, Show Session picked from its menu, the question in its terminal, then the answer typed there.
  // The whole width holds from the Dispatch panel's return until the question is opened; the camera then goes to the terminal.
  [{ take: 'sections457', mark: 'aware', frames: [WHOLE_WIDTH] }],
  [{ take: 'sections457', mark: 'ask', frames: [WHOLE_WIDTH, { on: 'You can answer', z: 1.4, x: 0.42, y: 0.68 }] }],
  // Steering: the piece under Ready to merge; on "Beadweaver rebuilds" the verify run, the board's wait while the piece is
  // Verifying, replayed as a timelapse of 6 to 8 seconds (`timelapse`, bw-uzuy); then its decision screen, from where the
  // take opened it (`afterCue`), its Checks, criteria and evidence. A small copy of the gates diagram sits in the corner
  // from here to the Merge click (`marker`): Verify lit through the timelapse, the Merge gate on the decision screen.
  [
    { take: 'sections457', mark: 'verify', marker: 'verify', until: 'Beadweaver rebuilds', frames: [VERIFY_BOARD] },
    { take: 'sections457', mark: 'verify', marker: 'verify', timelapse: true, frames: [VERIFY_BOARD] },
    { take: 'sections457', mark: 'verify', marker: 'merge', afterCue: { cue: 'rebuild', phrase: 'Beadweaver rebuilds' }, frames: [{ z: 1.6, x: 0.42, y: 0.3 }, { on: 'tick its own boxes', z: 1.4, x: 0.45, y: 0.65 }] },
  ],
  [{ take: 'sections457', mark: 'decide', marker: 'merge' }],
  // The close: no more UI -- a blank slide under the narration, the title card fading in on its last line and held after.
  // The three failures return one per phrase, the words answering them light beside them, and all five stay to the end
  // of the narration (bw-jptz); the title card follows.
  [
    {
      slide: 'title-blank',
      variant: true,
      until: "We'd like you",
      firstAtStart: true,
      captions: ['close-failure-1', 'close-failure-2', 'close-failure-3', 'close-answers'],
    },
    { slide: TITLE_SLIDE_ID, again: true },
  ],
];
/**
 * Where the sidebar's right edge was in a recording, as a share of the window's width: the takes recorded before bw-vjme
 * had it open (and the activity bar beside it), so their hand framings' `x` counted from there. The takes now record with both
 * closed and the editor area from the window's left edge; each hand-set x is moved by that share. A `region` frame is measured
 * from the take itself and needs none. This is an estimate: a re-recorded take's frames are checked in the film.
 */
const SIDEBAR_SHARE = 0.12;
const withoutSidebar = (f) => (f.region || f.x === undefined ? f : { ...f, x: Math.max(0, Math.min(1, (f.x - SIDEBAR_SHARE) / (1 - SIDEBAR_SHARE))) });
/** The beats' parts with each screen take's hand framings (not the long conversation's) moved for the closed sidebar. */
const BEAT_SOURCES = BEAT_PARTS.map((parts) => parts.map((p) => (p.take && p.frames && p.take !== LONG_CONVERSATION ? { ...p, frames: p.frames.map(withoutSidebar) } : p)));
const TITLE_SLIDE = TITLE_SLIDE_ID;
const SECTION_OF = {
  'cold-open': 0,
  'how-ai-work-goes': 1,
  'five-things-the-ide': 2,
  'intent-and-state-spec-driven': 3,
  'boundaries-parallel-without-trampling': 5,
  'awareness-they-come-to': 6,
  'steering-evidence-then-judgement': 7,
  close: 9,
};
/**
 * The strip each section from 3 to 9 shows along the top of the frame: its word lit (the five counted from 0 in film
 * order: Intent, State, Boundaries, Awareness, Steering), or all five for the close. Its footage is scaled down beneath
 * it (STRIP_HEIGHT, slides.js). Section 3's State beats (a part's `strip`) light State beside Intent.
 */
const STRIP_OF = { 3: 0, 5: 2, 6: 3, 7: 4 }; // the close (9) is a blank slide and the title card: no strip

/**
 * Seconds a beat lasts after its narration clip ends, by the kind of cut it ends on (bw-acee): inside a section the cut is
 * hard and lands almost as the sentence ends (HARD_TAIL); at a section boundary, where the top strip changes, the film
 * takes a breath (BREATH_TAIL) and crossfades. One fixed tail made every gap the same length, a metronome. The Dale
 * film's TAIL (scripts/demo/dale/assemble.js) is left alone: it paces that film too.
 */
const HARD_TAIL = 0.3;
const BREATH_TAIL = 1.5;
/** The tail after beat `i` (0-based) of `beats`: BREATH_TAIL when the next beat is in another section, or none follows. */
function tailAfter(beats, i) {
  const next = beats[i + 1];
  if (!next) return BREATH_TAIL;
  return SECTION_OF[next.slug] !== SECTION_OF[beats[i].slug] ? BREATH_TAIL : HARD_TAIL;
}

/** Seconds a part takes before its beat's last part: a fixed take span or a recall. */
const fixedSeconds = (p) => (p.recall ? RECALL_SECONDS : p.take && !p.mark ? p.to - p.from : 0);

/**
 * Seconds of beat `b` shown before its first marked take: the recalls and fixed spans before it, or, where a part ends
 * `until` a phrase, the time that phrase is spoken. A take's footage for the mark starts there, so it is filmed and cued
 * from there.
 */
function beforeMark(parts, b) {
  let t = 0;
  for (const p of parts) {
    if (p.mark) break;
    t = p.until ? phraseAt(b.text, b.duration, p.until) : t + fixedSeconds(p);
  }
  return t;
}

/**
 * A beat's marks, one part each: a mark shown in several parts (the verify beat's board, timelapse and decision screen) is
 * one stretch of the take, held once.
 */
const markedParts = (parts) => [...new Map(parts.filter((p) => p.mark && !p.reuse).map((p) => [`${p.take}/${p.mark}`, p])).values()];

/**
 * How long each take holds each beat mark, in seconds, per take: the beat's clip plus TAIL, less the parts shown before
 * the footage (a recall), shared equally where a beat shows two marks. sections23.js and sections457.js film to these,
 * so each beat's footage is as long as its narration needs. A mark shown twice is held for its later showing.
 */
function footageHolds(beats) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const holds = {};
  beats.forEach((b, i) => {
    const parts = BEAT_SOURCES[i];
    const marked = markedParts(parts);
    if (!marked.length) return;
    const before = beforeMark(parts, b);
    for (const part of marked) {
      const need = Math.max(b.duration + tailAfter(beats, i), part.holdAfter ? holdAfterEnd(part.holdAfter, b) : 0);
      (holds[part.take] ??= {})[part.mark] = Math.round(((need - before) / marked.length) * 1000) / 1000;
    }
  });
  return holds;
}

/**
 * Where in beat `b`, in seconds, a part's `holdAfter` ends: the screen it names (`screen`, a line of text on it) stays up for
 * its viewer minimum from the words `on` (bw-zpxm), so the beat lasts to there if its narration ends sooner.
 */
function holdAfterEnd({ on, screen }, b) {
  const { wordTimes, cueAt } = require('./cues');
  return cueAt(wordTimes(b.text, b.duration), on) + viewerMinimum({ words: countWords(screen), elements: 1 });
}

/**
 * Where each beat mark falls in its take when the take logged none, and each take's length: footageHolds laid end to
 * end, as the takes are filmed.
 */
function scriptedMarks(beats) {
  const spans = footageHolds(beats);
  const marks = {};
  const length = {};
  for (const [take, holds] of Object.entries(spans)) {
    length[take] = 0;
    marks[take] = {};
    for (const [mark, seconds] of Object.entries(holds)) {
      marks[take][mark] = length[take];
      length[take] += seconds;
    }
  }
  return { marks, spans, length };
}

/**
 * The waits to cut from a take, per mark, in seconds from the mark: `late` is the take's lateCues (beatCues.ts: a cue
 * reached `seconds` after its words were spoken, because the app was still finishing the step before), `spoken` each
 * cue's spoken time from its mark. Each late cue cuts the footage between its words and the app catching up, less the
 * wait already cut before it in the mark, so the step lands on its words and a cue late only by an earlier wait is not
 * cut twice. `{ mark: [[from, to], ...] }`.
 */
function waitCuts(late, spoken) {
  const cuts = {};
  const cut = {};
  for (const { mark, cue, seconds } of late) {
    const at = spoken[mark]?.[cue];
    if (at === undefined) continue;
    const done = cut[mark] ?? 0;
    if (seconds <= done) continue;
    (cuts[mark] ??= []).push([Math.round((at + done) * 1000) / 1000, Math.round((at + seconds) * 1000) / 1000]);
    cut[mark] = seconds;
  }
  return cuts;
}

/**
 * The paint marks the film waits for (bw-hqzk): per beat mark, the label of the paint mark (clickLog.ts `paint`, in
 * clicks.json's `paints`) logged once the page the beat opens on has its content. Footage before it shows the page still
 * empty, so the beat starts at it, the previous beat's last frame held until then.
 */
/** None now: the State beat opens on the Dispatch panel, where the user right-clicks the README card (bw-baqd), so no footage is cut before the bead panel paints; the paint only times the camera's frame (`afterPaint`). */
const PAINT_MARKS = {};

/** The beat marks whose footage ends where a page stops being the one the beat shows, by paint label: the Dispatch panel flashes after the Merge press. */
const END_PAINTS = { decide: 'Decision screen: Merge pressed' };
/** Seconds past an end paint the footage plays on: the press itself, landing on the page. */
const END_GRACE = 0.8;

/**
 * The cuts that skip a beat's footage until its page has painted: `paints` is clicks.json's `[{ label, t }]`, `marks`
 * the take's beat marks (seconds into the take). `{ mark: [[0, seconds from the mark to its paint]] }`, in waitCuts' form,
 * for each mark of `wanted` whose paint came after it.
 */
function paintCuts(paints, marks, wanted = PAINT_MARKS) {
  const cuts = {};
  for (const [mark, label] of Object.entries(wanted)) {
    const paint = paints.find((p) => p.label === label);
    if (!paint || marks[mark] === undefined || !(paint.t > marks[mark])) continue;
    cuts[mark] = [[0, Math.round((paint.t - marks[mark]) * 1000) / 1000]];
  }
  return cuts;
}

/** Where each of `wanted`'s marks' footage ends in the take (END_PAINTS): its end paint's time plus END_GRACE. `{ mark: seconds }`. */
function endCaps(paints, wanted = END_PAINTS) {
  const caps = {};
  for (const [mark, label] of Object.entries(wanted)) {
    const paint = paints.find((p) => p.label === label);
    if (paint) caps[mark] = Math.round((paint.t + END_GRACE) * 1000) / 1000;
  }
  return caps;
}

/**
 * The marks a take logs only for the cold open (bw-djga), which is cut from this film's own sections 4, 5, 7 recording: the
 * graph held still between two beats, and the slow walk down the decision page. No beat of the explainer starts at one.
 */
const COLD_OPEN_MARK = /^(running-hold|walk-)/;
/** The beats the cold open's footage follows, and the mark it starts at: the explainer's footage of that beat ends there. */
const COLD_OPEN_ENDS = { sling: 'running-hold', verify: 'walk-setup' };

/** A take's marks (readMarks) as the explainer uses them: `{ marks, ends }`, the cold open's taken out, and where they end a beat. */
function ownMarks(marks) {
  if (!marks) return { marks, ends: {} };
  return {
    marks: Object.fromEntries(Object.entries(marks).filter(([name]) => !COLD_OPEN_MARK.test(name))),
    ends: Object.fromEntries(Object.entries(COLD_OPEN_ENDS).filter(([beat, at]) => marks[beat] !== undefined && marks[at] !== undefined).map(([beat, at]) => [beat, marks[at]])),
  };
}

/**
 * The marks whose take counts its cues from the paint of the page the beat opens on, not from the mark (beatCues.ts
 * `rebase`, bw-tuhx): the film skips the footage up to that paint (paintCuts), so the beat's words start there and every
 * later cue is that much later in the recording. Per take. None now: Sling epic's beat opened on its preview's paint until it
 * began at the user's right-click on the epic (bw-ddse), on a page already drawn.
 */
const REBASED_ON_PAINT = {};

/**
 * `waits` (waitCuts' form, from the mark's own clock) moved to where they fall in the recording for the `rebased` marks:
 * each cut `paints`' offset later, the mark's paintCuts (`{ mark: [[0, seconds]] }`). A mark with no paint logged is left.
 */
function rebaseCuts(waits, paints, rebased) {
  const out = {};
  for (const [mark, cuts] of Object.entries(waits)) {
    const by = rebased.includes(mark) ? (paints[mark]?.[0]?.[1] ?? 0) : 0;
    out[mark] = cuts.map(([from, to]) => [Math.round((from + by) * 1000) / 1000, Math.round((to + by) * 1000) / 1000]);
  }
  return out;
}

/** Two sets of cuts (waitCuts' form) as one: each mark keeps the cuts of both. */
function mergeCuts(a, b) {
  const out = { ...a };
  for (const [mark, cuts] of Object.entries(b)) out[mark] = [...(out[mark] ?? []), ...cuts];
  return out;
}

/**
 * A hand frame's `z` and `cx` (canvas pixels) with its view starting at the take's own left edge, never right of it (it
 * would cut the start of every line, George 2026-11-23) and never left of it (the canvas's black padding, the long
 * conversation's strip, bw-gkpj). The view is `s` of the take's width across, so the frame is pinned left and is no tighter
 * than keeps its centre `x` in view with room to spare (`s` at least 1.3 x, or the whole width): content to the right
 * pulls the camera back rather than off the left edge. A frame with a `reach` (a measured region's right edge, regionFrame) is
 * never narrower than reaches it: a menu opened beside its element is not cut off at the right (bw-ddse). `z` is relative to
 * the canvas, which may be padded wider than the take.
 */
function leftEdgeView(f, canvas) {
  const left = canvas.left ?? 0;
  const takeW = canvas.width - 2 * left;
  const z0 = canvas.width / takeW; // the zoom whose view is the take's width
  const s = Math.min(1, Math.max(z0 / f.z, Math.min(1, 1.3 * f.x), Math.min(1, f.reach ?? 0)));
  return { z: z0 / s, cx: left + (s * takeW) / 2 };
}

/**
 * A frame reached `afterPaint` a take's paint mark (clicks.json's `paints`, label) is reached when the take logged it: `at` is
 * seconds into the segment (`seg.from` is where the segment starts in the take, `seg.speed` how fast it plays). A frame whose
 * paint was not logged, or lies outside the segment, is left out, so the camera keeps its last framing.
 */
function afterPaints(frames, paints, seg) {
  return frames.flatMap((f) => {
    if (f.afterPaint === undefined) return [f];
    const paint = paints?.find((p) => p.label === f.afterPaint);
    if (!paint || !(paint.t >= seg.from && paint.t <= seg.to)) return [];
    return [{ ...f, at: (paint.t - seg.from) / (seg.speed > 1 ? seg.speed : 1) }];
  });
}

/** Seconds after a logged action lands before a frame timed `afterAction` it starts to move: the press is seen where it lands. */
const ACTION_SETTLE = 0.3;
/** Seconds before a logged action a frame timed `beforeAction` it is reached: the film's pointer glides to its target (overlay.js). */
const ACTION_LEAD = 0.6;

/**
 * A hand frame timed on what the user does in the take (bw-puvc), as `afterPaint` is on what the page does: the narration's
 * words say when a frame is wanted, but the take's actions drift against them from one take to the next (Start Epic… landed
 * 4.12 s in one take and 4.50 s in the next), and a camera that leaves a control before it is pressed stops the film
 * (assertActionsInView). `targets` is the take's pointer log (`[{ t, label }]`); an action is named by how its label starts.
 *  - `afterAction`: the frame's glide starts no sooner than ACTION_SETTLE after the action lands, so the frame is reached
 *    `notBefore` then, or on its words or its paint if those are later. An action before the segment has already landed.
 *  - `beforeAction`: the frame is reached ACTION_LEAD before the action, `at` that time.
 * A frame whose action the take did not log (an older take), or logged after the segment ends, is left as it was
 * (`afterAction`) or left out (`beforeAction`: nothing to pull back for).
 */
function onActions(frames, targets, seg) {
  const k = seg.speed > 1 ? seg.speed : 1;
  const landed = (label) => targets?.find((c) => c.label?.startsWith(label) && c.t <= seg.to);
  return frames.flatMap((f) => {
    if (f.afterAction !== undefined) {
      const c = landed(f.afterAction);
      return [c ? { ...f, notBefore: (c.t - seg.from + ACTION_SETTLE + (f.glide ?? GLIDE)) / k } : f];
    }
    if (f.beforeAction !== undefined) {
      const c = landed(f.beforeAction);
      return c ? [{ ...f, at: (c.t - seg.from - ACTION_LEAD) / k }] : [];
    }
    return [f];
  });
}

/** Seconds a hand framing takes to glide to its next region. */
const GLIDE = 1.4;

/**
 * Seconds a shot takes to glide from where the shot before it left the camera to its own first framing, when its footage
 * carries straight on from that shot (bw-pekz). Short, so the beat's first words are framed almost at once.
 */
const CUT_GLIDE = 0.5;

/**
 * A hard cut (no crossfade) into footage that carries straight on from the shot before in the same beat, with a different
 * framing, showed the same scene snapping to another zoom in one frame (bw-pekz: the request and its questions, 173.8 s). Those
 * shots open instead on the framing the previous shot ended on and glide to their own in `CUT_GLIDE` seconds. Footage time, as every camera path is (a wait played faster
 * reaches it that much sooner). A cut to other footage, or one that dissolves, is left as it was. Changes `segments` in place.
 */
function glideIntoCuts(segments) {
  segments.forEach((s, i) => {
    const prev = segments[i - 1];
    // Only inside a beat: a beat opens already framed on what the user does there (bw-zpxm), and its cut is the topic's change.
    if (!prev || s.beat !== prev.beat || !s.take || s.take !== prev.take || s.crossfade || !s.camera?.length || !prev.camera?.length) return;
    if (Math.abs(s.from - prev.to) > 0.5) return;
    const end = prev.camera.at(-1);
    const own = s.camera[0];
    const differs = Math.abs(end.z - own.z) / Math.max(end.z, own.z) > 0.03 || Math.hypot(end.cx - own.cx, end.cy - own.cy) > 40;
    if (!differs) return;
    const open = CUT_GLIDE * (s.speed > 1 ? s.speed : 1);
    s.camera = [
      { t: -1, z: end.z, cx: end.cx, cy: end.cy },
      { t: 0, z: end.z, cx: end.cx, cy: end.cy },
      { t: open, z: own.z, cx: own.cx, cy: own.cy },
      ...s.camera.slice(1).filter((k) => k.t > open),
    ];
  });
}

/**
 * A camera path (camera.js keyframes, in the segment's footage time) from a part's hand framing: `frames` is
 * `[{ on?, z, x, y }]`, each a region of the screen -- `x`, `y` its centre as a share of the recorded screen, `z` how far
 * in -- the first from the segment's start, each later one reached `on` the words that start it (gliding GLIDE seconds
 * before them). `elapsed` is how far into beat `b` the segment starts; `speed` a wait played faster.
 */
function handFraming(frames, { b, elapsed, canvas, height, speed }) {
  const { wordTimes, cueAt } = require('./cues');
  const times = wordTimes(b.text, b.duration);
  const k = speed > 1 ? speed : 1;
  // No per-frame crop (bw-gtru retired bw-myte's): a frame is its own `z`, `x`, `y`, so the view never tightens to a box.
  const region = (f) => ({ ...leftEdgeView(f, canvas), cy: canvas.top + f.y * height });
  // `lead`: seconds before its words the frame is reached, for a step the take starts just ahead of its cue (bw-gjwg).
  // `notBefore`: the soonest the frame may be reached, whatever its words or paint say (onActions' `afterAction`).
  const reached = (f) => Math.max(f.at !== undefined ? f.at : cueAt(times, f.on) - (f.lead ?? 0) - elapsed, f.notBefore ?? -Infinity) * k;
  // A segment that starts after some frames' words (a later piece of a cut mark) opens on the last of them, not gliding through
  // each from the first: the take acts at the segment's start, so the camera must already be where it frames that.
  const passed = frames.reduce((last, f, i) => (i > 0 && reached(f) <= 0 ? i : last), 0);
  const path = [{ t: -1, ...region(frames[passed]) }];
  for (const f of frames.slice(passed + 1)) {
    // Reached on its words (`on`), or `at` seconds into the segment; `glide` seconds getting there (GLIDE by default).
    const glide = f.glide ?? GLIDE;
    const at = Math.max(glide, reached(f));
    // A pan meant to be steady says so (`linear: true`, bw-zdrm); every other move eases out exponentially.
    path.push({ ...path.at(-1), ease: undefined, t: at - glide }, { t: at, ...region(f), ...(f.linear ? { ease: 'linear' } : {}) });
  }
  path.push({ ...path.at(-1), ease: undefined, t: 1e6 });
  return path.map(({ t, z, cx, cy, ease }) => ({ t, z, cx, cy, ...(ease ? { ease } : {}) }));
}

/**
 * A beat's parts with each wait-cut mark split into pieces (takes[take].cuts, waitCuts): a fixed span for each stretch
 * before a cut, then the mark itself from after the last cut (`after`), so the last piece keeps a mark's pacing.
 */
function withCuts(parts, takes, markOf) {
  return parts.flatMap((p) => {
    const cuts = p.mark ? takes[p.take]?.cuts?.[p.mark] : undefined;
    // The verify timelapse plays the wait itself, and the decision screen after it starts where the take opened it.
    if (!cuts?.length || p.timelapse || p.afterCue) return [p];
    const m = markOf(p.take, p.mark);
    const pieces = [];
    let after = 0;
    for (const [from, to] of [...cuts].sort((x, y) => x[0] - y[0])) {
      // Only the last piece ends `until` its phrase.
      if (from > after) pieces.push({ ...p, until: undefined, mark: undefined, from: m + after, to: m + from });
      after = Math.max(after, to);
    }
    return [...pieces, { ...p, after }];
  });
}

/** The silent hold before the opening beat's narration: the first slide's viewer minimum (pacing.js), so its words are read first. */
function leadIn(parts, slideOf) {
  const first = parts[0];
  if (!first?.slide) return 0;
  return viewerMinimum(slideCounts(slideOf[first.slide]));
}

/**
 * The film's timeline. `beats`: voicedBeats' seventeen, each with its clip's `file` and `duration`. `takes`: per take
 * name, `{ duration, cursor, marks? }` -- `marks` (beat mark -> seconds into the take) from its beats.json. `slides`:
 * slides.json's slides.
 *
 * Returns `{ segments, clips, title, duration }`: segments `{ section, beat, take?, from?, to?, slide?, over?, hold,
 * start, duration }` in film order (from/to in the take, start/duration in the film; a segment with both a take and a
 * slide has the slide `over` the take), one clip per beat starting with its first segment, and the title card after.
 */
function planFilm({ beats, takes, slides, sources = BEAT_SOURCES }) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const { marks: scripted, spans } = scriptedMarks(beats);
  const markOf = (take, mark) => takes[take].marks?.[mark] ?? scripted[take][mark];
  const slideOf = Object.fromEntries(slides.map((s) => [s.id, s]));
  const known = (id) => {
    if (!slideOf[id]) throw new Error(`no slide ${id} in slides.json (npm run demo:explainer-slides)`);
    return id;
  };
  const placed = (id, section) => {
    const s = slideOf[known(id)];
    if (s.section !== section) throw new Error(`slide ${id} is directed in section ${s.section} but shown in section ${section}`);
    return id;
  };
  const segments = [];
  const clips = [];
  /** The slide families already shown: a slide enters once (ENTRANCE). */
  const entered = new Set();
  let start = 0;
  beats.forEach((b, i) => {
    const section = SECTION_OF[b.slug];
    if (section === undefined) throw new Error(`beat ${b.index}: no section for ${b.slug}`);
    const parts = withCuts(sources[i], takes, markOf);
    const need = b.duration + tailAfter(beats, i);
    let elapsed = 0;
    // The opening title card is held silent for its viewer minimum before the first narration word (bw-uxha): a rule of
    // the plan, not silence in the narration clip. Every later beat shifts by it, since each starts where the last ended.
    const lead = i === 0 ? leadIn(parts, slideOf) : 0;
    clips.push({ beat: b.index, file: b.file, start: start + lead, duration: b.duration, text: b.text });
    parts.forEach((p, k) => {
      const last = k === parts.length - 1;
      const seg = { section, beat: b.index };
      let footage = 0;
      let span; // how long a take cut on a word lasts in the film, though its recording may end before (cutOn)
      let viewer = 0;
      let retimed = null;
      if (p.take) {
        const source = takes[p.take];
        if (!source) throw new Error(`no take ${p.take} for beat ${b.index}`);
        let { from, to } = p;
        if (p.whole) [from, to] = [p.skip ?? 0, source.duration];
        if (p.mark) {
          from = markOf(p.take, p.mark) + (p.after ?? 0);
          // The decision screen after the timelapse starts where the take opened it: the cue's time in the take (`cueAt`, the
          // spoken time plus how late the app was), else where its words are spoken.
          if (p.afterCue) from += source.cueAt?.[p.mark]?.[p.afterCue.cue] ?? phraseAt(b.text, b.duration, p.afterCue.phrase);
          // A mark runs to the next one filmed after it, which need not be the next one shown. The take's last stops
          // where its hold does: past it the window closes and the capture shows the desktop.
          const later = Object.keys(takes[p.take].marks ?? scripted[p.take]).map((m) => markOf(p.take, m)).filter((t) => t > from);
          to = later.length ? Math.min(...later) : Math.min(source.duration, from + (spans[p.take][p.mark] ?? Infinity));
          // A cut that ends near the next mark leaves almost nothing: run on into the footage after it rather than freeze,
          // but never past that footage into the scene after it (the beat then holds its last frame).
          if (p.after !== undefined && to - from < need - elapsed) {
            const sorted = later.sort((x, y) => x - y);
            to = Math.min(source.duration, from + (need - elapsed), sorted[1] ?? Infinity);
          }
          // The verify timelapse (bw-uzuy): the wait the app made the narration sit through (the cuts of this mark, from the
          // first to the last), else the mark's first TIMELAPSE.max seconds -- never past the next mark's footage.
          if (p.timelapse) {
            const m = markOf(p.take, p.mark);
            const cuts = takes[p.take].cuts?.[p.mark];
            from = m + (cuts?.length ? Math.min(...cuts.map((c) => c[0])) : 0);
            const next = Object.keys(takes[p.take].marks ?? scripted[p.take]).map((k) => markOf(p.take, k)).filter((t) => t > from);
            to = Math.min(m + (cuts?.length ? Math.max(...cuts.map((c) => c[1])) : TIMELAPSE.max), source.duration, ...next);
          }
          // A page that gives way to another right after the beat's last step (END_PAINTS) is not played past it.
          const cap = source.ends?.[p.mark];
          if (cap !== undefined && cap > from && cap < to) to = cap;
        }
        if (!(to > from)) throw new Error(`${p.take}: beat ${p.mark ?? b.index} has no footage (${from}s to ${to}s)`);
        viewer = viewerMinimum(takeCounts(source.targets, from, to));
        // A screen held for its viewer minimum from its words (`holdAfter`, bw-zpxm): the part lasts at least until then.
        if (p.holdAfter) viewer = Math.max(viewer, holdAfterEnd(p.holdAfter, b) - elapsed);
        footage = to - from;
        // The timelapse fits TIMELAPSE.min to .max seconds: a longer wait played faster, a shorter one held on its last frame.
        if (p.timelapse) {
          // It leaves the screen after it a glance's worth of the beat (the decision screen's viewer minimum), so the beat
          // ends on its short tail rather than overrunning it (bw-acee): shorter than TIMELAPSE.max, never than .min.
          const room = need - elapsed - viewerMinimum({ words: 0, elements: 1 });
          const shown = Math.min(TIMELAPSE.max, Math.max(TIMELAPSE.min, Math.min(footage, room)));
          const round = (x) => Math.round(x * 1000) / 1000;
          retimed = { duration: shown, speed: footage > shown ? round(footage / shown) : 1, source: footage, hold: Math.max(0, round(shown - footage)) };
          if (retimed.speed !== 1) seg.speed = retimed.speed;
          seg.timelapse = true;
          seg.sourceSeconds = footage;
        }
        // Pacing by the viewer (bw-jtrb): a marked take's last stretch is held, played faster or trimmed to fit
        // max(the narration's need, the viewer's minimum) -- retime's rule, README "Pacing by the viewer".
        // The timelapse's room assumed a glance at the screen after it (viewerMinimum of one element); when that screen needs
        // longer (its own pointer entries), the beat would run past its narration, a silence gaps.js refuses. Take the excess
        // back from the timelapse, never below TIMELAPSE.min (bw-txry).
        const over = last ? elapsed + viewer - need : 0;
        const timelapse = over > 0.05 ? segments.findLast((s) => s.beat === b.index && s.timelapse) : undefined;
        if (timelapse) {
          const cut = Math.min(over, timelapse.duration - TIMELAPSE.min);
          if (cut > 0) {
            const speed = Math.round((timelapse.sourceSeconds / (timelapse.duration - cut)) * 1000) / 1000;
            Object.assign(timelapse, { duration: timelapse.duration - cut, speed: speed > 1 ? speed : undefined });
            start -= cut;
            elapsed -= cut;
          }
        }
        if (last && p.mark && !p.pushIn) {
          const r = retime({ footage, need: need - elapsed, viewer });
          to = from + r.source;
          footage = r.source;
          retimed = r;
          if (r.speed !== 1) seg.speed = r.speed;
        }
        Object.assign(seg, { take: p.take, from, to }, p.volume !== undefined ? { volume: p.volume } : {});
        // A push-in's start is given in the take's own time; the segment keeps it from its own start.
        if (p.pushIn) seg.pushIn = { z: p.pushIn.z, cx: p.pushIn.cx, cy: p.pushIn.cy, at: Math.max(0, p.pushIn.from - from) };
        // Otherwise the follow camera, where the take logged its pointer (bw-edyw): the stretch of its path this segment shows.
        else if (source.camera) seg.camera = slicePath(source.camera, from, to);
      }
      // Captions laid over the picture (footage or a slide), each fading in where its words are spoken (slides.json's
      // `on`) and staying to the part's end.
      if (p.captions) {
        const { wordTimes, cueAt } = require('./cues');
        const times = wordTimes(b.text, b.duration);
        seg.captions = p.captions.map((id, k) => {
          const c = slideOf[id];
          if (!c?.on) throw new Error(`no caption ${id} with the words it lands on in slides.json (npm run demo:explainer-slides)`);
          // A slide that opens blank shows its first caption at once (`firstAtStart`, bw-znuy), not on its words: up to
          // 6.7 s of blank screen in take-1 before the first quote or failure name was spoken.
          return { slide: id, at: k === 0 && p.firstAtStart ? 0 : Math.max(0, cueAt(times, c.on) - elapsed) };
        });
      }
      // A slide shown `again` is outside the shown-once order, like a variant.
      if (p.slide) Object.assign(seg, { slide: p.again ? p.slide : p.variant ? known(p.slide) : placed(p.slide, section) }, p.take ? { over: true } : {}, p.variant || p.again ? { variant: true } : {});
      // The paper a slide shot sits on (slides.json `background`), for its entrance, under its picture and beside it under the strip.
      if (p.slide && !p.take && slideOf[p.slide]?.background) seg.background = slideOf[p.slide].background;
      // The corner marker of the gates diagram (slides.js gates-marker-*), its lit dot where the piece is on its way to main.
      if (p.marker) seg.marker = known(`gates-marker-${p.marker}`);
      if (p.fadeIn) seg.fadeIn = p.fadeIn;
      if (p.crossFrom) seg.crossFrom = { slide: known(p.crossFrom.slide), seconds: p.crossFrom.seconds };
      // What a slide shows needs its words read and its lines found; a recall is a glance at what the viewer has seen.
      // A variant or a slide shown again is the same text the viewer has already read; a slide the narration has `read`
      // aloud needs no reading time of its own.
      if (p.slide && !p.take) viewer = p.read ? 0 : p.recall || p.variant || p.again || p.seen ? viewerMinimum({ words: 0, elements: 1 }) : viewerMinimum(slideCounts(slideOf[p.slide]));
      // A slide's entrance (bw-mcqv): once per slide family, on its first showing, for a slide with text drawn as one piece
      // (a picture slide pushes in, a zoom and a recall have their own motion). The text is at rest only after it.
      if (p.slide && !p.take) {
        const family = slideOf[p.slide]?.variantOf ?? p.slide;
        // A blank slide (no text, no diagram) shows nothing to enter, so it does not use up its family's entrance: the title
        // card's blank variant sits under the close before the card itself arrives.
        const drawn = (slideOf[p.slide]?.text ?? '').trim() || slideOf[p.slide]?.kind === 'svg';
        if (drawn && !entered.has(family) && !p.zoom && !p.picture && !p.recall && !p.seen && !p.crossFrom) {
          seg.entrance = slideOf[p.slide].entrance ?? 'rise';
          if (!p.read) viewer += ENTRANCE.seconds;
        }
        if (drawn) entered.add(family);
      }
      if (p.zoom) viewer = viewerMinimum({ words: 0, elements: 1 });
      if (p.until) {
        footage = phraseAt(b.text, b.duration, p.until) - elapsed;
        // A take cut short by the next part: it stops where that part comes up, not at its next mark.
        if (p.take) {
          seg.to = seg.from + footage;
          if (seg.camera) seg.camera = slicePath(takes[p.take].camera, seg.from, seg.to);
        }
      }
      // `afterClip`: until that many seconds after the clip ends, wherever in the beat the part starts.
      if (p.afterClip !== undefined) footage = b.duration + p.afterClip - elapsed;
      // `cutOn`: a hard cut right on that word, as the clip's transcription times it (b.words) where there is one.
      if (p.cutOn) {
        const { wordTimes, cueAt } = require('./cues');
        footage = cueAt(wordTimes(b.text, b.duration, b.words), p.cutOn) - (p.lead ?? 0) - elapsed;
        // A take cut on a word stops there, as one cut by `until` does, so its camera path ends there too; a recording that ends
        // before the word holds its last frame to it.
        if (p.take) {
          span = footage;
          footage = Math.min(footage, seg.to - seg.from);
          seg.to = seg.from + footage;
          if (seg.camera) seg.camera = slicePath(takes[p.take].camera, seg.from, seg.to);
        }
      }
      if (p.seconds !== undefined) footage = p.seconds;
      if (p.zoom) Object.assign(seg, { slide: placed(p.zoom, section), zoom: zoomSteps(b.text, b.duration) });
      if (p.recall) {
        if (!slideOf[p.recall]) throw new Error(`no slide ${p.recall} in slides.json to recall`);
        Object.assign(seg, { slide: p.recall, recall: true });
        // The terminals recalled as section 1's zoom left them: all eight, the zoom's steps already behind it.
        if (p.zoomed) seg.zoom = { four: -2 * ZOOM.ease, eight: -ZOOM.ease };
        footage = RECALL_SECONDS;
      }
      const lit = p.strip ?? STRIP_OF[section];
      if (lit !== undefined) {
        seg.strip = stripId(lit);
        if (!slideOf[seg.strip]) throw new Error(`no slide ${seg.strip} in slides.json (npm run demo:explainer-slides)`);
      }
      // A hand framing (`frames`) replaces the follow camera for this part: each region held, gliding to the next on its words.
      if (p.frames && p.take) {
        const source = takes[p.take];
        const take = { width: source.width ?? 3840, height: source.height ?? (lit !== undefined ? 2016 : 2100) };
        const view = viewOf(lit !== undefined);
        const canvas = canvasOf(take.width, take.height, view.width / view.height);
        // A frame naming a `region` is on that stretch of the screen as the take measured it (regionFrame); a take that
        // measured none (an older one) keeps the frame's own z, x and y.
        const frames = p.frames.map((f) => {
          const r = f.region ? source.regions?.[f.region] : undefined;
          return r ? { ...f, ...regionFrame(r, { canvas, take, ...(f.margin !== undefined ? { margin: f.margin } : {}), ...(f.max !== undefined ? { max: f.max } : {}), ...(f.anchor ? { anchor: f.anchor } : {}) }) } : f;
        });
        seg.camera = handFraming(onActions(afterPaints(frames, source.paints, seg), source.targets, seg), { b, elapsed, canvas, height: take.height, speed: seg.speed });
      }
      const own = retimed ? retimed.duration : last ? Math.max(footage, need - elapsed, viewer, p.take ? 0 : 1) : span !== undefined ? span : p.toClipEnd ? Math.max(footage, need - elapsed) : footage;
      // A piece left with less than a frame (a wait cut whose next part's phrase is already spoken) is no piece: opened
      // with `-t 0`, ffmpeg would play the rest of the take there (take-2, 2026-11-21).
      if (p.take && !last && own < 1 / OUTPUT.fps) return;
      const silent = k === 0 ? lead : 0;
      const duration = own + silent;
      // A picture slide pushed in on (`picture`): drawn from its picture on a 4K canvas, the camera in the canvas's pixels.
      // With `on`, the whole slide until those words, then a slow push to the region by the part's end, its text slide
      // fading out from there; without, held at the region.
      if (p.picture) {
        const image = slideOf[p.slide]?.image;
        if (!image) throw new Error(`slide ${p.slide} has no picture in slides.json to push in on (npm run demo:explainer-slides)`);
        const k = PICTURE_CANVAS.width / OUTPUT.width;
        const goal = { z: p.picture.z, cx: p.picture.x * PICTURE_CANVAS.width, cy: p.picture.y * PICTURE_CANVAS.height };
        let camera = [{ t: -1, ...goal }];
        let fadeAt;
        if (p.picture.on) {
          const { wordTimes, cueAt } = require('./cues');
          fadeAt = Math.max(0, cueAt(wordTimes(b.text, b.duration), p.picture.on) - elapsed);
          const whole = { z: 1, cx: PICTURE_CANVAS.width / 2, cy: PICTURE_CANVAS.height / 2 };
          camera = [{ t: -1, ...whole }, { t: fadeAt, ...whole }, { t: duration, ...goal }];
        }
        seg.picture = { file: image.file, box: { x: image.x * k, y: image.y * k, h: image.h * k }, camera, ...(p.picture.text ? { text: known(p.picture.text), fadeAt } : {}) };
      }
      segments.push({ ...seg, ...(silent ? { lead: silent } : {}), hold: retimed ? retimed.hold : p.take ? duration - footage - silent : 0, viewer, start, duration });
      start += duration;
      // Times in a beat (`until`, a caption's words, `need`) count from the clip's start, which the silent lead-in precedes.
      elapsed += duration - silent;
    });
  });
  // Every cut a short crossfade (George, 2026-11-21), but into the reroll (a hard cut on "hope"), into a segment that
  // already fades, and where footage carries straight on.
  // The strip's lit word moves by a crossfade, not a cut: a segment whose strip differs from the one before names it.
  segments.forEach((s, i) => {
    const prev = segments[i - 1];
    if (prev?.strip && s.strip && prev.strip !== s.strip) s.stripFrom = prev.strip;
    // The marker fades in where it first appears; a change of lit dot is the cut's crossfade.
    if (s.marker && !prev?.marker) s.markerFade = true;
  });
  segments.forEach((s, i) => {
    const prev = segments[i - 1];
    if (!prev || s.slide === 'failure-dice-roll-reroll' || s.crossFrom || s.fadeIn) return;
    if (s.take && s.take === prev.take && Math.abs(s.from - prev.to) < 1e-3) return;
    // Between beats of one section the cut is hard (bw-acee); the dissolve is for a section boundary.
    if (s.beat !== prev.beat && s.section === prev.section) return;
    // Two slides' text laid over each other for the whole 0.7 s read as a smear (the close, 379 s: the failures, the five words
    // and the title at once), so a slide into a slide dissolves faster (bw-pekz).
    if (prev.slide && s.slide) s.crossfade = SLIDE_CROSSFADE;
    else {
      // A slide on either side leaves and arrives through the slides' own paper; footage into footage keeps the dark plate.
      const slideShot = (x) => Boolean(x.slide) && !x.take;
      Object.assign(s, { crossfade: THROUGH.seconds, through: true, ...(slideShot(prev) || slideShot(s) ? { plate: 'paper' } : {}) });
    }
  });
  glideIntoCuts(segments);
  const title = { slide: placed(TITLE_SLIDE, segments.at(-1).section), start, duration: TITLE_SECONDS };
  // Recalls and variants show a slide again or another way: the order checked is each directed slide's first showing.
  const shown = [...segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => s.slide), title.slide];
  // A caption slide (the long conversation's figures) is laid over footage, never shown on its own.
  const directed = slides.filter((s) => !s.variantOf && s.kind !== 'strip' && s.kind !== 'caption').map((s) => s.id);
  if (shown.join() !== directed.join()) throw new Error(`the film shows slides [${shown.join(', ')}]; slides.json directs [${directed.join(', ')}]`);
  return { segments, clips, title, duration: start + TITLE_SECONDS };
}

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;
const slash = (p) => p.replace(/\\/g, '/');

/**
 * ffmpeg's arguments for film.mp4. `inputs`: per take name, `{ file, width, height, overlay? }` -- `overlay` the take's
 * cursor (a VP9-with-alpha WebM at the take's fitted size, overlay.js), given only where the take has a clicks.json.
 * Each take is fitted to the frame, gets its cursor and is cut into its segments; each slide (a PNG in `slidesDir`, by
 * slides.json's file name) is looped for its segment, PILOT faded in over its footage; the segments and the title card
 * are joined (no captions: they are a soft subtitle track, added by joinArgs), and the clips in `narrationDir` delayed to their beats and mixed.
 */
function filmArgs({ plan, inputs, slidesDir, slideFiles, narrationDir, srt, out }) {
  const fileOf = (id) => slash(path.join(slidesDir, slideFiles?.[id] ?? `${id}.png`));
  const args = ['-y', '-loglevel', 'error'];
  const chains = [];
  let n = 0;
  const takes = [...new Set(plan.segments.filter((s) => s.take).map((s) => s.take))];
  const uses = {};
  const inputAt = {};
  const soundAt = {}; // segment index -> { input, offset }: a framed segment's own input, for its sound
  for (const take of takes) {
    const input = inputs[take];
    if (!input) throw new Error(`no input for take ${take}`);
    const size = fitPicture(input.width, input.height);
    // A push-in or a follow-camera segment is cut from the take at full size (below), not from this fitted copy.
    const segs = plan.segments.map((s, i) => [s, i]).filter(([s]) => s.take === take && !s.pushIn && !s.camera);
    uses[take] = segs.map(([, i]) => `${take}_${i}`);
    inputAt[take] = n;
    if (!segs.length) continue; // its input is added where the segments need it, with `-i` below
    args.push('-i', input.file);
    let chain = `[${n++}:v]fps=${OUTPUT.fps},scale=${size.width}:${size.height},setsar=1`;
    if (input.overlay) {
      args.push('-c:v', 'libvpx-vp9', '-i', input.overlay);
      chains.push(`${chain}[${take}_fit]`);
      chain = `[${take}_fit][${n++}:v]overlay=0:0:format=auto:eof_action=pass`;
    }
    // Fitted into the picture above the caption band; each use below is placed in the frame (strip above, band below).
    chains.push(`${chain},pad=${OUTPUT.width}:${PICTURE_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=${FOOTAGE_BACKGROUND},format=yuv420p,split=${segs.length}${uses[take].map((l) => `[${l}]`).join('')}`);
  }
  const still = (id, duration) => {
    args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', duration.toFixed(3), '-i', fileOf(id));
    return `[${n++}:v]fps=${OUTPUT.fps},scale=${OUTPUT.width}:${OUTPUT.height},setsar=1`;
  };
  const segment = (s, i) => {
    // A segment under the BASIS strip is drawn as q<i>, then scaled down beneath the strip into s<i> (below).
    const o = s.strip ? `q${i}` : `s${i}`;
    if (s.zoom) {
      const t = inputs.terminals;
      if (!t) throw new Error('no input for the terminals take the zoom is made from');
      args.push('-ss', String(t.skip ?? ZOOM.skip), '-t', s.duration.toFixed(3), '-i', t.file);
      chains.push(zoomChain({ input: `${n++}:v`, views: t.views, steps: s.zoom, duration: s.duration, out: o }));
      return;
    }
    // Each caption (a transparent still) fades in over the picture where its words are spoken and stays, the later ones
    // over the earlier.
    const captioned = (cut) => {
      chains.push(`${cut}[cap${i}_base]`);
      let under = `cap${i}_base`;
      s.captions.forEach((c, k) => {
        const next = k + 1 < s.captions.length ? `cap${i}_${k}` : o;
        chains.push(`${still(c.slide, s.duration)},format=rgba,fade=t=in:st=${c.at.toFixed(3)}:d=${CAPTION_FADE}:alpha=1[capimg${i}_${k}]`);
        // The caption rises into place as it fades in (the template's "lines rise in"), on outExpo, from CAPTION_RISE.px below.
        const rise = `${CAPTION_RISE.px}*(1-${outExpo(`clip((t-${c.at.toFixed(3)})/${CAPTION_RISE.seconds},0,1)`)})`;
        chains.push(`[${under}][capimg${i}_${k}]overlay=x=0:y='${rise}',format=yuv420p[${next}]`);
        under = next;
      });
    };
    if (!s.take && s.picture) {
      // The slide's picture on the slides' background at twice the film's size, the camera playing over it; then its
      // text slide (transparent) over that, fading out as the push starts.
      const { width, height } = PICTURE_CANVAS;
      const { box } = s.picture;
      args.push('-f', 'lavfi', '-t', s.duration.toFixed(3), '-i', `color=c=${s.background ?? SLIDE_BACKGROUND}:s=${width}x${height}:r=${OUTPUT.fps}`);
      const bg = n++;
      args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', s.duration.toFixed(3), '-i', path.join(REPO, s.picture.file));
      const pic = n++;
      const cut = `[${pic}:v]scale=-2:${Math.round(box.h)},setsar=1[pic${i}];[${bg}:v][pic${i}]overlay=${Math.round(box.x)}:${Math.round(box.y)}:shortest=1,` +
        `${cameraFilter(s.picture.camera, { canvas: PICTURE_CANVAS, duration: s.duration, supersample: PICTURE_SUPERSAMPLE })},format=yuv420p,trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS`;
      if (!s.picture.text) {
        chains.push(`${cut}[${o}]`);
        return;
      }
      chains.push(`${cut}[pict${i}]`);
      chains.push(`${still(s.picture.text, s.duration)},format=rgba,fade=t=out:st=${s.picture.fadeAt.toFixed(3)}:d=${PICTURE_TEXT_FADE}:alpha=1[pictext${i}]`);
      chains.push(`[pict${i}][pictext${i}]overlay=0:0,format=yuv420p[${o}]`);
      return;
    }
    if (!s.take && s.crossFrom) {
      // A slide crossfading in over the one before it (`crossFrom`), across its first `seconds`.
      const trim = `trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS`;
      chains.push(`${still(s.crossFrom.slide, s.duration)},format=yuv420p,${trim}[xout${i}]`);
      chains.push(`${still(s.slide, s.duration)},format=rgba,${trim},fade=t=in:st=0:d=${s.crossFrom.seconds}:alpha=1[xin${i}]`);
      chains.push(`[xout${i}][xin${i}]overlay=0:0,format=yuv420p[${o}]`);
      return;
    }
    if (!s.take) {
      // A slide that fades in comes up from black over its first `fadeIn` seconds.
      const fade = s.fadeIn ? `,fade=t=in:st=0:d=${s.fadeIn}` : '';
      let cut;
      if (!s.entrance) cut = `${still(s.slide, s.duration)},format=yuv420p,trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS${fade}`;
      else {
        // The slide's entrance (ENTRANCE): its rgba still, faded in and moved by its preset, over the slides' background.
        const { pre, overlay } = entranceFilter(s.entrance);
        args.push('-f', 'lavfi', '-t', s.duration.toFixed(3), '-i', `color=c=${s.background ?? SLIDE_BACKGROUND}:s=${OUTPUT.width}x${OUTPUT.height}:r=${OUTPUT.fps}`);
        const bg = n++;
        chains.push(`${still(s.slide, s.duration)},format=rgba,${pre}[ent${i}]`);
        cut = `[${bg}:v]setsar=1[bg${i}];[bg${i}][ent${i}]overlay=${overlay}:shortest=1,format=yuv420p,trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS`;
      }
      if (s.captions?.length) captioned(cut);
      else chains.push(`${cut}[${o}]`);
      return;
    }
    const hold = s.hold > 0 ? `,tpad=stop_mode=clone:stop_duration=${s.hold.toFixed(3)}` : '';
    // A wait played faster (pacing.js retime): the frames' timestamps compressed after the cut.
    const faster = s.speed > 1 ? `,setpts=PTS/${s.speed}` : '';
    // The picture's place in the frame (bw-vjme): under the strip when there is one, above the caption band always.
    const view = viewOf(Boolean(s.strip));
    let cut = `[${s.take}_${i}]trim=start=${s.from}:end=${s.to},setpts=PTS-STARTPTS${hold}${faster}${s.strip ? `,scale=-2:${view.height},setsar=1` : ''},${intoFrame(view)}`;
    if (s.pushIn || s.camera) {
      // The take again at its recorded size, its cursor scaled up to match, on its 16:9 canvas, then pushed in (by hand,
      // pushIn) or followed (camera). The cursor is composited here, before the crop, so it zooms with the interface.
      const input = inputs[s.take];
      const canvas = canvasOf(input.width, input.height, view.width / view.height);
      // A follow-camera segment opens only its own stretch of the take and of the cursor (-ss/-t on the input): many
      // segments each reading a whole 4K take stalled ffmpeg's graph (a render sat idle for 40 minutes).
      const stretch = s.camera && !s.pushIn ? ['-ss', String(s.from), '-t', (s.to - s.from).toFixed(3)] : [];
      args.push(...stretch, '-i', input.file);
      // Its own sound, if it plays with any, comes from this input (opened from s.from when a stretch).
      soundAt[i] = { input: n, offset: stretch.length ? s.from : 0 };
      let raw = `[${n++}:v]fps=${OUTPUT.fps},setsar=1`;
      if (input.overlay) {
        args.push(...stretch, '-c:v', 'libvpx-vp9', '-i', input.overlay);
        chains.push(`${raw}[raw${i}]`, `[${n++}:v]scale=${input.width}:${input.height}[cur${i}]`);
        raw = `[raw${i}][cur${i}]overlay=0:0:format=auto:eof_action=pass`;
      }
      const window = stretch.length ? '' : `,trim=start=${s.from}:end=${s.to}`;
      // A wait played faster is retimed to the film's frames before the camera is drawn (bw-tfpx), and the camera's path
      // (footage time in the plan) is compressed with it: drawn over the footage's frames and retimed afterwards, only one
      // blurred frame in `speed` survived, each holding the blur of a move `speed` times slower than the one on screen.
      const k = s.speed > 1 ? s.speed : 1;
      const retimed = k > 1 ? `${faster},fps=${OUTPUT.fps}` : '';
      const camera = s.camera && k > 1 ? s.camera.map((key) => ({ ...key, t: key.t / k })) : s.camera;
      cut = `${raw}${window},setpts=PTS-STARTPTS${hold}${retimed},pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black,` +
        `${s.pushIn ? pushIn({ ...s.pushIn, duration: s.duration, scale: canvas.width / OUTPUT.width, size: view }) : cameraFilter(camera, { canvas, duration: s.duration, size: view })},format=yuv420p,${intoFrame(view)}`;
    }
    if (s.captions?.length) {
      captioned(cut);
      return;
    }
    if (!s.over) {
      chains.push(`${cut}[${o}]`);
      return;
    }
    chains.push(`${cut}[base${i}]`);
    chains.push(`${still(s.slide, s.duration)},format=rgba,colorchannelmixer=aa=${PILOT_OPACITY},fade=t=in:st=0:d=${PILOT_FADE}:alpha=1[over${i}]`);
    chains.push(`[base${i}][over${i}]overlay=0:0:shortest=1,format=yuv420p[${o}]`);
  };
  // The corner marker (bw-uzuy): its transparent still over the finished segment, fading in where it first appears.
  const marked = (s, i) => {
    if (!s.marker) return;
    const fade = s.markerFade ? `,fade=t=in:st=0:d=${CAPTION_FADE}:alpha=1` : '';
    chains.push(`${still(s.marker, s.duration)},format=rgba${fade}[mk${i}]`);
    chains.push(`[s${i}][mk${i}]overlay=0:0:shortest=1,format=yuv420p[sm${i}]`);
  };
  plan.segments.forEach((s, i) => {
    segment(s, i);
    if (!s.strip) {
      marked(s, i);
      return;
    }
    // The picture shrinks to the height left under the strip, centred across, and the strip sits along the top.
    args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', s.duration.toFixed(3), '-i', fileOf(s.strip));
    if (s.stripFrom) {
      // The lit word moves: the new strip brightens over the old one across STRIP_FADE seconds.
      args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', s.duration.toFixed(3), '-i', fileOf(s.stripFrom));
      chains.push(
        `[${n++}:v]fps=${OUTPUT.fps},setsar=1,format=rgba,fade=t=in:st=0:d=${STRIP_FADE}:alpha=1[stripnew${i}]`,
        `[${n++}:v]fps=${OUTPUT.fps},setsar=1,format=yuv420p[stripold${i}]`,
        `[stripold${i}][stripnew${i}]overlay=0:0:shortest=1,format=yuv420p[strip${i}]`,
      );
    } else chains.push(`[${n++}:v]fps=${OUTPUT.fps},setsar=1,format=yuv420p[strip${i}]`);
    // A take's picture is already drawn under the strip and above the caption band (intoFrame); a slide is scaled down beneath it.
    if (s.take) chains.push(`[q${i}][strip${i}]overlay=0:0:shortest=1,format=yuv420p[s${i}]`);
    else {
      chains.push(
        `[q${i}]scale=-2:${OUTPUT.height - STRIP_HEIGHT},setsar=1,pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:${STRIP_HEIGHT}:color=${s.background ?? SLIDE_BACKGROUND}[r${i}]`,
        `[r${i}][strip${i}]overlay=0:0:shortest=1,format=yuv420p[s${i}]`,
      );
    }
    marked(s, i);
  });
  // Crossfades: the segment before a cut lends its last frame, held and dissolving out over the first CROSSFADE seconds
  // of the segment after. Nothing is lengthened, so the picture stays in step with the narration.
  const label = plan.segments.map((s, i) => (s.marker ? `sm${i}` : `s${i}`));
  plan.segments.forEach((s, i) => {
    if (!s.crossfade) return;
    const prev = plan.segments[i - 1];
    // Held two frames past the fade, so its last frame -- which overlay repeats for the rest of the shot -- is fully
    // transparent (trimmed to the fade, it stayed ~5% opaque: a ghost of the shot before).
    const frames = Math.ceil(s.crossfade * OUTPUT.fps) + 2;
    const held = (frames / OUTPUT.fps).toFixed(3);
    chains.push(`[${label[i - 1]}]split=2[k${i - 1}][tail${i}]`);
    label[i - 1] = `k${i - 1}`;
    // A scene change fades through a themed in-between frame (`through`, bw-zdrm), not a crossfade: the last frame fades out to the
    // plate over the first half, and the plate gives way to the new shot over the second. Still no lengthening.
    const half = s.through ? s.crossfade / 2 : s.crossfade;
    chains.push(
      `[tail${i}]trim=start=${Math.max(0, prev.duration - 2 / OUTPUT.fps).toFixed(3)},setpts=PTS-STARTPTS,trim=end_frame=1,format=rgba,` +
        `loop=loop=${frames}:size=1:start=0,setpts=N/${OUTPUT.fps}/TB,trim=duration=${held},fade=t=out:st=0:d=${half.toFixed(3)}:alpha=1[xf${i}]`,
    );
    let under = `[${label[i]}]`;
    if (s.through) {
      args.push('-f', 'lavfi', '-t', held, '-i', throughPlate(s.plate === 'paper'));
      chains.push(`[${n++}:v]format=rgba,fade=t=out:st=${half.toFixed(3)}:d=${half.toFixed(3)}:alpha=1,setsar=1[plate${i}]`);
      chains.push(`${under}[plate${i}]overlay=0:0,format=yuv420p[th${i}]`);
      under = `[th${i}]`;
    }
    // The dissolve ends fully transparent, so overlay's default (its last frame repeated) shows nothing after it.
    chains.push(`${under}[xf${i}]overlay=0:0,format=yuv420p[c${i}]`);
    label[i] = `c${i}`;
  });
  chains.push(`${still(plan.title.slide, plan.title.duration)},format=yuv420p,trim=duration=${plan.title.duration.toFixed(3)},setpts=PTS-STARTPTS[title]`);
  const joined = [...label.map((l) => `[${l}]`), '[title]'].join('');
  // The captions are not burned into the picture (bw-fjvz): the join carries them as one soft subtitle track.
  chains.push(`${joined}concat=n=${plan.segments.length + 1}:v=1:a=0[v]`);
  plan.clips.forEach((c, i) => {
    args.push('-i', slash(path.join(narrationDir, c.file)));
    chains.push(`[${n++}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=end=${c.duration.toFixed(3)},adelay=${Math.round(c.start * 1000)}:all=1[a${i}]`);
  });
  // Footage played with its own sound (a segment with a volume): that stretch of its audio, scaled, under the narration.
  const sounds = plan.segments.map((s, i) => [s, i]).filter(([s]) => s.volume !== undefined);
  for (const [s, i] of sounds) {
    const { input, offset } = soundAt[i] ?? { input: inputAt[s.take], offset: 0 };
    chains.push(
      `[${input}:a]atrim=start=${s.from - offset}:end=${s.to - offset},asetpts=PTS-STARTPTS,volume=${s.volume},aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(s.start * 1000)}:all=1[fx${i}]`,
    );
  }
  const mixed = [...plan.clips.map((_, i) => `[a${i}]`), ...sounds.map(([, i]) => `[fx${i}]`)];
  // The mix is left at its own level: the film is levelled once, over the whole of it with the cold open in front, by the
  // join (joinArgs, two passes, bw-fjvz). A loudnorm here was one dynamic pass over the explainer alone, which started low
  // and took the first minute to settle: the first narration sat at -24 LUFS, 10 below the rest.
  chains.push(`${mixed.join('')}amix=inputs=${mixed.length}:dropout_transition=0:normalize=0,aresample=48000[a]`);
  args.push(
    '-filter_complex', chains.join(';'),
    '-map', '[v]', '-map', '[a]', '-sn',
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(OUTPUT.fps),
    '-c:a', 'aac', '-b:a', '192k',
    '-t', String(plan.duration), out,
  );
  return args;
}

// --- The cold open in front (bw-fjvz) -----------------------------------------------------------------------------

/**
 * The cold open (docs/demos/cold-open, bw-ysqd: product footage under one line of narration in the explainer's own voice) opens
 * every explainer film, before the title card. Its film is 60 fps for its camera pan (a 30 fps crop shimmered on text), and the
 * explainer itself is drawn at 60 too (frame.js OUTPUT), so the join changes no frame rate; joinArgs still names it, so a body
 * at another rate is brought to the cold open's.
 */
const COLD_OPEN = { file: path.join(ROOT, 'docs', 'demos', 'cold-open', 'film.mp4'), srt: path.join(ROOT, 'docs', 'demos', 'cold-open', 'film.srt') };
/** The cold open a take's film opens with: the one built from the take's own footage (bw-djga), else the standalone film, for a take filmed before that. */
function coldOpenOf(takeDir, standalone = COLD_OPEN) {
  const own = { file: path.join(takeDir, 'cold-open', 'film.mp4'), srt: path.join(takeDir, 'cold-open', 'film.srt') };
  const found = [own, standalone].find((c) => fs.existsSync(c.file) && fs.existsSync(c.srt));
  if (!found) throw new Error(`no cold open at ${own.file} or ${standalone.file} (npm run demo:cold-open-take films and builds one)`);
  return found;
}
/** Seconds of fade at each side of the seam in the sound: the cold open's end and the explainer's start, so neither pops. */
const SEAM_FADE = 0.1;

/**
 * The plan of the explainer alone (planFilm) as the plan of the joined film: every time moves by the cold open's length, which
 * `coldOpen` ({ duration }) adds as the first thing in the film. The title card's silent hold (leadIn, bw-uxha) is unchanged,
 * so it still sits that long before the first word. gaps.js, loudness.js and the review film read film-plan.json in film time.
 */
function withColdOpen(plan, coldOpen) {
  const d = coldOpen.duration;
  const later = (x) => ({ ...x, start: x.start + d });
  return {
    ...plan,
    coldOpen: { duration: d },
    segments: plan.segments.map(later),
    clips: plan.clips.map(later),
    title: later(plan.title),
    duration: plan.duration + d,
  };
}

/**
 * The film's one soft subtitle track as .srt text: the cold open's cues (`coldSrt`, its own film.srt) where they are, then the
 * explainer's `cues` ([{ start, end, text }], captionCues, in the explainer's own time) moved `offset` seconds later, the
 * cold open's length.
 */
function joinedCaptions(coldSrt, cues, offset) {
  const { parseSrt } = require('../recorder');
  return toSrt([...parseSrt(coldSrt), ...cues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset }))]);
}

/** The loudness the whole film is levelled to: YouTube's reference (-14 LUFS integrated); the peak target is -1.5 dBTP, not -1, since the AAC encode after it can overshoot by a few tenths and loudness.js holds the film to -1. */
const LOUDNESS = { I: -14, TP: -1.5, LRA: 11 };

/**
 * The film's sound as filter chains from the cold open (input 0) and the body (input 1), the last labelled `out`: the cold open's
 * exactly its picture's length with a short fade out, the explainer's with a short fade in, concatenated (no gap, overlap or
 * pop), then levelled over the whole of it by loudnorm. Without `measured` the levelling is the measuring pass (loudnorm prints
 * the film's loudness as JSON, parseLoudnorm); with it, the second pass applies one straight gain (`linear`), so every part of
 * the film moves by the same amount and none is left at the level a dynamic pass was still settling to (bw-fjvz).
 */
function joinedSound(coldOpen, measured, out) {
  const { duration: d } = coldOpen;
  const f = SEAM_FADE;
  const { I, TP, LRA } = LOUDNESS;
  const level = measured
    ? `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=summary,aresample=48000`
    : `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:print_format=json`;
  return [
    `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${d},atrim=end=${d},afade=t=out:st=${(d - f).toFixed(3)}:d=${f}[ca]`,
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:st=0:d=${f}[ba]`,
    `[ca][ba]concat=n=2:v=0:a=1,${level}${out}`,
  ];
}

/** ffmpeg's arguments for the measuring pass over the joined sound: the film's loudness printed as JSON, nothing written. */
function measureArgs({ coldOpen, body }) {
  return ['-nostats', '-hide_banner', '-i', slash(coldOpen.file), '-i', slash(body), '-filter_complex', joinedSound(coldOpen, undefined, '[a]').join(';'), '-map', '[a]', '-f', 'null', '-'];
}

/** The measuring pass's numbers from ffmpeg's log: the last JSON object loudnorm printed. */
function parseLoudnorm(log) {
  const at = log.lastIndexOf('{');
  const end = log.indexOf('}', at);
  if (at < 0 || end < 0) throw new Error(`loudnorm printed no measurement: ${log.slice(-400)}`);
  const m = JSON.parse(log.slice(at, end + 1));
  for (const k of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset']) if (!Number.isFinite(Number(m[k]))) throw new Error(`loudnorm's measurement has no ${k}: ${JSON.stringify(m)}`);
  return m;
}

/**
 * ffmpeg's arguments for film.mp4 from `body`, the explainer rendered alone (filmArgs), with `coldOpen` ({ file, srt, duration,
 * fps }) joined in front: both pictures at the cold open's frame rate, the sound concatenated (the cold open's exactly its
 * picture's length, levelled over the whole film, a short fade each side of the seam) and the film's captions as one soft English
 * track (`srt`, joinedCaptions: the cold open's cues and the explainer's, moved later); the cold open's own when none is given.
 */
function joinArgs({ coldOpen, body, out, measured, srt = coldOpen.srt }) {
  const { duration: d, fps } = coldOpen;
  const chains = [
    `[0:v]fps=${fps},scale=${OUTPUT.width}:${OUTPUT.height},setsar=1,format=yuv420p[cv]`,
    `[1:v]fps=${fps},setsar=1,format=yuv420p[bv]`,
    '[cv][bv]concat=n=2:v=1:a=0[v]',
    ...joinedSound(coldOpen, measured, '[a]'),
  ];
  return [
    '-y', '-loglevel', 'error', '-i', slash(coldOpen.file), '-i', slash(body), '-i', slash(srt),
    '-filter_complex', chains.join(';'),
    '-map', '[v]', '-map', '[a]', '-map', '2:0',
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '192k', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English', '-disposition:s:0', 'default',
    '-movflags', '+faststart', out,
  ];
}

// --- Running it --------------------------------------------------------------------------------------------------

/** slides.json's slides (slides.js writes it beside the PNGs). */
function readSlides(dir = SLIDES_DIR) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'slides.json'), 'utf8')).slides;
}

/**
 * film.mp4 (with film-plan.json; the captions a soft English subtitle track, not burned in, bw-fjvz) in `takeDir` from its sections23/, sections457/ and terminals/ takes
 * and the slides. Draws each screen take's cursor from its clicks.json at the film's size, then runs filmArgs.
 */
async function assemble(takeDir, { log = console.log } = {}) {
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error(`${NO_FFMPEG_NOTICE} (or ffprobe missing): cannot assemble the film`);
  const { renderOverlay } = require('../shared/cursor/overlay');
  const work = path.join(takeDir, 'film-work');
  fs.mkdirSync(work, { recursive: true });

  const voiced = voicedBeats(undefined, { trimmed: true });
  const { narrationDir } = voiced;
  // Each clip's words as transcribed (narration/words.json), so a hard cut lands on its word (`cutOn`).
  const { clipWords } = require('./cues');
  const beats = voiced.beats.map((b) => ({ ...b, words: clipWords(narrationDir, b.file) }));
  const slides = readSlides();
  const takes = {};
  const inputs = {};
  // The cold open's zoom: the eight-session take (terminals.js) and the grid cells it logged.
  const termDir = path.join(takeDir, 'terminals');
  const termFile = path.join(termDir, 'recording.mp4');
  if (!fs.existsSync(termFile)) throw new Error(`no terminals take at ${termFile} (npm run demo:explainer -- --section 0 --out ${termDir})`);
  const term = probeMedia(ffprobe, termFile);
  const { cells } = JSON.parse(fs.readFileSync(path.join(termDir, 'panes.json'), 'utf8'));
  const { busyPerSecond = [] } = JSON.parse(fs.readFileSync(path.join(termDir, 'terminals.json'), 'utf8'));
  inputs.terminals = { file: termFile, width: term.video.width, height: term.video.height, views: zoomViews(cells, term.video), skip: zoomStart(busyPerSecond) };
  // Section 1's long conversation: the scripted chat (make-tests-pass), played whole with its own sound.
  const longFile = path.join(FOOTAGE_DIR, `${LONG_CONVERSATION}.mp4`);
  const long = probeMedia(ffprobe, longFile);
  takes[LONG_CONVERSATION] = { duration: long.duration || long.video.duration, cursor: false, width: long.video.width, height: long.video.height };
  inputs[LONG_CONVERSATION] = { file: longFile, width: long.video.width, height: long.video.height };
  for (const take of ['sections23', 'sections457']) {
    const dir = path.join(takeDir, take);
    const file = path.join(dir, 'recording.mp4');
    if (!fs.existsSync(file)) throw new Error(`no ${take} take at ${file} (npm run demo:explainer -- --record)`);
    require('./menu-strip').assertNoMenuStrip(file, { ffmpeg, ffprobe }); // bw-eudp: the page cannot see the native menu bar, the recording can
    const { video, duration } = probeMedia(ffprobe, file);
    const clicksFile = path.join(dir, 'clicks.json');
    const { marks, ends } = ownMarks(readMarks(dir));
    takes[take] = { duration: duration || video.duration, cursor: fs.existsSync(clicksFile), marks, ends, width: video.width, height: video.height };
    inputs[take] = { file, width: video.width, height: video.height };
    // The waits the app made the narration sit through, cut from the footage (waitCuts): the take's lateCues against
    // each cue's spoken time in its mark.
    const evidenceFile = path.join(dir, `${take}.json`);
    if (fs.existsSync(evidenceFile)) {
      const { lateCues = [], regions } = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
      // Where the take measured the screen's regions the film frames (explainerRegions.ts, regionFrame).
      if (regions) takes[take].regions = regions;
      const { cueAt, takeCues } = require('./cues');
      const times = takeCues(take);
      const spoken = Object.fromEntries(Object.entries(require(`./${take}`).CUES).map(([mark, phrases]) => [mark, Object.fromEntries(Object.entries(phrases).map(([cue, phrase]) => [cue, cueAt(times[mark], phrase)]))]));
      takes[take].cuts = waitCuts(lateCues, spoken);
      // When each cue happened in the take, from its mark: its spoken time plus how late the app was (planFilm's `afterCue`).
      const lateBy = (mark, cue) => lateCues.find((l) => l.mark === mark && l.cue === cue)?.seconds ?? 0;
      takes[take].cueAt = Object.fromEntries(Object.entries(spoken).map(([mark, cues]) => [mark, Object.fromEntries(Object.entries(cues).map(([cue, at]) => [cue, at + lateBy(mark, cue)]))]));
      for (const [mark, cuts] of Object.entries(takes[take].cuts)) log(`film: ${take} ${mark}: cut the app's wait at ${cuts.map(([f, t]) => `${f.toFixed(1)}-${t.toFixed(1)}s`).join(', ')}`);
    }
    if (takes[take].cursor) {
      // The pages the take opened, as the take saw them painted (paintCuts, endCaps): the beats start on them filled.
      const { paints = [] } = JSON.parse(fs.readFileSync(clicksFile, 'utf8'));
      const painted = paintCuts(paints, takes[take].marks ?? {});
      // A mark whose take counted its cues from the paint has its waits that much later in the recording (REBASED_ON_PAINT).
      const rebased = REBASED_ON_PAINT[take] ?? [];
      takes[take].cuts = mergeCuts(rebaseCuts(takes[take].cuts ?? {}, painted, rebased), painted);
      if (takes[take].cueAt) {
        for (const mark of rebased) {
          const by = painted[mark]?.[0]?.[1] ?? 0;
          if (takes[take].cueAt[mark]) takes[take].cueAt[mark] = Object.fromEntries(Object.entries(takes[take].cueAt[mark]).map(([cue, at]) => [cue, at + by]));
        }
      }
      takes[take].ends = { ...ends, ...endCaps(paints) };
      takes[take].paints = paints; // a hand frame can be reached at one (`afterPaint`, handFraming)
      for (const [mark, [[, to]]] of Object.entries(paintCuts(paints, takes[take].marks ?? {}))) log(`film: ${take} ${mark}: opens ${to.toFixed(1)}s in, once its page has painted`);
    }
    if (takes[take].cursor) {
      const doc = JSON.parse(fs.readFileSync(clicksFile, 'utf8'));
      const size = fitPicture(video.width, video.height);
      const k = size.width / doc.width;
      const scaled = { ...doc, ...size, clicks: pointerClicks(take, doc.clicks).map((c) => ({ ...c, rect: { x: c.rect.x * k, y: c.rect.y * k, width: c.rect.width * k, height: c.rect.height * k } })) };
      inputs[take].overlay = path.join(work, `${take}-cursor.webm`);
      log(`film: drawing ${take}'s cursor (${doc.clicks.length} clicks)`);
      await renderOverlay({ clicks: scaled, fps: OUTPUT.fps, duration: takes[take].duration, out: inputs[take].overlay, ffmpeg });
      // The follow camera: the pointer log in the take's recorded pixels (bw-edyw).
      const r = video.width / doc.width;
      const targets = doc.clicks.map((c) => ({ t: c.t, label: c.label, typed: c.typed, rect: { x: c.rect.x * r, y: c.rect.y * r, width: c.rect.width * r, height: c.rect.height * r } }));
      takes[take].targets = targets;
      takes[take].camera = followPath({ clicks: targets, canvas: canvasOf(video.width, video.height, FRAME.width / TAKE_PICTURE.height) });
    }
  }
  const plan = planFilm({ beats, takes, slides });
  // Every logged user action is in the camera's view while it happens (bw-baqd); one that is not stops the film, by name.
  const { unfilmed } = assertActionsInView({ plan, takes, sizes: Object.fromEntries(Object.keys(takes).filter((k) => takes[k].targets).map((k) => [k, { width: inputs[k].width, height: inputs[k].height }])) });
  for (const u of unfilmed) log(`film: ${u.take} "${u.label}" at ${u.t.toFixed(1)}s is in footage the film cuts (setup, not filmed)`);

  // The captions are a soft subtitle track (bw-fjvz), written below once the cold open's length is known.
  const srt = path.join(work, 'captions.srt');
  // The explainer alone is rendered first (film-work/film-body.mp4); the cold open is joined in front of it into film.mp4 below
  // (bw-fjvz), so every take gets it without a step of its own.
  const out = path.join(work, 'film-body.mp4');
  const final = path.join(takeDir, 'film.mp4');
  const opening = coldOpenOf(takeDir);
  log(`film: opens with ${opening.file}`);
  const cold = probeMedia(ffprobe, opening.file);
  const coldOpen = { file: opening.file, srt: opening.srt, duration: cold.duration || cold.video.duration, fps: Math.round(cold.video.frameRate) };
  const joined = withColdOpen(plan, coldOpen);
  fs.writeFileSync(srt, joinedCaptions(fs.readFileSync(coldOpen.srt, 'utf8'), captionCues(plan.clips), coldOpen.duration));
  fs.writeFileSync(path.join(takeDir, 'film-plan.json'), `${JSON.stringify({ ...joined, inputs }, null, 2)}\n`);
  // The pacing report (bw-jtrb): per beat the app's, the narration's and the viewer's time, a short beat flagged.
  const pacing = pacingReport(plan);
  fs.writeFileSync(path.join(takeDir, 'film-pacing.json'), `${JSON.stringify(pacing, null, 2)}\n`);
  for (const line of formatReport(pacing)) log(`pacing: ${line}`);
  log(`film: the cold open (${coldOpen.duration.toFixed(1)}s), then ${plan.segments.length} segments over ${plan.clips.length} beats and the title card, ${joined.duration.toFixed(1)}s`);
  const slideFiles = Object.fromEntries(slides.map((s) => [s.id, s.file]));
  const args = filmArgs({ plan, inputs, slidesDir: SLIDES_DIR, slideFiles, narrationDir, srt, out });
  // The follow camera's expressions make the filter graph long; Windows caps a command line at 32,767 characters.
  const at = args.indexOf('-filter_complex');
  if (args[at + 1].length > 12000) {
    const script = path.join(work, 'filter.txt');
    fs.writeFileSync(script, args[at + 1]);
    // `-/filter_complex <file>` reads the graph from a file (ffmpeg 7 and later; -filter_complex_script was removed).
    args.splice(at, 2, '-/filter_complex', script);
  }
  execFileSync(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  const checked = verifyFollowCamera({ ffmpeg, plan, takes, inputs, film: out });
  log(`film: follow camera checked at ${checked.map((c) => `${c.film.toFixed(1)}s (${c.z.toFixed(2)}x)`).join(', ')}`);
  // The film's sound is levelled once, over the cold open and the explainer together: measured, then one straight gain.
  const logged = spawnSync(ffmpeg, measureArgs({ coldOpen, body: out }), { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
  if (logged.status !== 0) throw new Error(`measuring the film's loudness failed (exit ${logged.status}): ${(logged.stderr || '').slice(-1500)}`);
  const measured = parseLoudnorm(logged.stderr);
  log(`film: loudness before levelling ${measured.input_i} LUFS (range ${measured.input_lra} LU, peak ${measured.input_tp} dBTP), levelled to ${LOUDNESS.I}`);
  execFileSync(ffmpeg, joinArgs({ coldOpen, body: out, out: final, measured, srt }), { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  log(`film: joined the cold open in front: ${final}`);
  return { out: final, plan: joined, checked };
}

/** How far into a field, in recorded pixels, typed text is taken to start (bw-gjwg). */
const TYPED_INSET = 120;

/** Where a pointer target falls in the film: the follow-camera segment showing its take at that time, else null. */
function targetInFilm(plan, take, t) {
  const seg = plan.segments.find((s) => s.take === take && s.camera && !s.over && t >= s.from && t < s.to);
  // A wait played faster (seg.speed) compresses the film's time after the camera is drawn over the footage's time:
  // `local` is footage time (the camera's), `film` is where that frame lands.
  return seg ? { seg, film: seg.start + (t - seg.from) / (seg.speed > 1 ? seg.speed : 1), local: t - seg.from } : null;
}

/**
 * Every logged user action must be in frame while it happens (bw-baqd): at each pointer target's time the follow camera's view
 * (the canvas cropped to `canvas / z` around `cx`,`cy`) must contain the target's centre. `sizes` is `{ take: { width, height } }`
 * (the recordings'). Returns `{ out, unfilmed }`, each `[{ take, label, t }]`: `out` the actions a camera segment shows with the
 * target outside its view (reported by name); `unfilmed` the actions at a time no segment of the take plays (setup cut from the
 * film, listed as such in docs/demos/explainer/README.md, not filmed).
 */
function actionsOutOfView({ plan, takes, sizes }) {
  const out = [];
  const unfilmed = [];
  for (const [take, source] of Object.entries(takes)) {
    for (const c of source.targets ?? []) {
      const entry = { take, label: c.label, t: c.t };
      const seg = plan.segments.find((s) => s.take === take && !s.over && c.t >= s.from && c.t < s.to);
      if (!seg) {
        unfilmed.push(entry);
        continue;
      }
      if (!seg.camera) continue; // a segment with no follow camera shows the whole recording
      const view = viewOf(Boolean(seg.strip));
      const canvas = canvasOf(sizes[take].width, sizes[take].height, view.width / view.height);
      const s = stateAt(seg.camera, c.t - seg.from);
      const [w, h] = [canvas.width / s.z, canvas.height / s.z];
      // A click lands at its target's centre; typed text lands where the field's text starts, at its left, not at the centre of
      // a field that spans the window (bw-gjwg: a terminal's centre sat just past a view that showed the whole typed line).
      const at = c.typed !== undefined ? Math.min(c.rect.width / 2, TYPED_INSET) : c.rect.width / 2;
      const [x, y] = [canvas.left + c.rect.x + at, canvas.top + c.rect.y + c.rect.height / 2];
      const inside = x >= s.cx - w / 2 && x <= s.cx + w / 2 && y >= s.cy - h / 2 && y <= s.cy + h / 2;
      if (!inside) out.push({ ...entry, at: [x, y].map(Math.round), view: [s.cx - w / 2, s.cy - h / 2, s.cx + w / 2, s.cy + h / 2].map(Math.round) });
    }
  }
  return { out, unfilmed };
}

/** Throws, naming each, when `actionsOutOfView` finds a logged action the film does not show in frame. */
function assertActionsInView(args) {
  const { out, unfilmed } = actionsOutOfView(args);
  if (out.length) throw new Error(`user actions out of the camera's view while they happen: ${out.map((a) => `${a.take} "${a.label}" at ${a.t.toFixed(1)}s (lands at ${a.at}, camera shows ${a.view} as left,top,right,bottom)`).join(', ')}`);
  return { unfilmed };
}

/** ffmpeg filter for a source frame as the film shows it with the camera on `state` (null: the whole screen). */
function referenceFilter(canvas, state, strip) {
  const crop = state ? (() => {
    const [w, h] = [canvas.width / state.z, canvas.height / state.z];
    return `,crop=${w.toFixed(2)}:${h.toFixed(2)}:${(state.cx - w / 2).toFixed(2)}:${(state.cy - h / 2).toFixed(2)}`;
  })() : '';
  // The picture as the film draws it: scaled to its view, then placed under the strip and above the caption band.
  const view = viewOf(Boolean(strip));
  return `pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black${crop},scale=${view.width}:${view.height},${intoFrame(view)},scale=96:54,format=gray`;
}

/**
 * The assertion that film.mp4 has the follow camera (bw-edyw): at three logged pointer-target times its frame is cropped
 * tighter than the full screen, i.e. closer to the take cropped as the camera frames it than to the take whole. Throws
 * when fewer than three targets fall in a follow-camera segment or any frame is not cropped; returns the three checked.
 */
function verifyFollowCamera({ ffmpeg, plan, takes, inputs, film }) {
  const found = [];
  for (const [take, source] of Object.entries(takes)) {
    for (const c of source.targets ?? []) {
      const hit = targetInFilm(plan, take, c.t);
      if (!hit) continue;
      const view = viewOf(Boolean(hit.seg.strip));
      const canvas = canvasOf(inputs[take].width, inputs[take].height, view.width / view.height);
      const state = stateAt(hit.seg.camera, hit.local);
      if (state.z >= 1.3) found.push({ take, film: hit.film, t: c.t, z: state.z, state, strip: Boolean(hit.seg.strip), canvas });
    }
  }
  found.sort((a, b) => a.film - b.film);
  if (found.length < 3) throw new Error(`the follow camera: only ${found.length} logged pointer targets are shown with the camera zoomed in; need three to check`);
  const grab = (args) => Uint8Array.from(execFileSync(ffmpeg, ['-loglevel', 'error', ...args, '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 20 }));
  const cropped = (f) => {
    const shown = grab(['-ss', f.film.toFixed(3), '-i', film, '-vf', 'scale=96:54,format=gray']);
    const reference = (state) => grab(['-ss', f.t.toFixed(3), '-i', inputs[f.take].file, '-vf', referenceFilter(f.canvas, state, f.strip)]);
    return closerTo(shown, reference(f.state), reference(null));
  };
  // Three targets spread across the film (first, middle, last), each swapped for its nearest neighbour when the frame is too
  // uniform to tell cropped from whole (a mostly blank page, as the Gates page's top): the check wants three that show it,
  // and fails when fewer than three of all the targets do (bw-yhez).
  const spread = [0, Math.floor(found.length / 2), found.length - 1];
  const picked = [];
  const tried = new Set();
  for (const start of spread) {
    const nearest = found.map((_, k) => k).filter((k) => !tried.has(k)).sort((a, b) => Math.abs(a - start) - Math.abs(b - start));
    for (const i of nearest) {
      tried.add(i);
      if (cropped(found[i])) {
        picked.push(found[i]);
        break;
      }
    }
  }
  if (picked.length < 3) {
    throw new Error(`the follow camera: only ${picked.length} of ${found.length} zoomed-in pointer targets show the film cropped tighter than the full screen; need three (the film is not cropped tighter than the full screen)`);
  }
  return picked.map(({ film: t, z }) => ({ film: t, z }));
}

module.exports = { HIGHLIGHT_LEAD, THROUGH, throughPlate, PICTURE_SUPERSAMPLE, expoStep, glideIntoCuts, CUT_GLIDE, COLD_OPEN, coldOpenOf, ownMarks, SEAM_FADE, LOUDNESS, joinedCaptions, withColdOpen, joinArgs, measureArgs, parseLoudnorm, viewOf, fitPicture, regionFrame, intoFrame, SIDEBAR_SHARE, STRIP_FADE, CAPTION_FADE, ENTRANCE, entranceFilter, CHAT_WIDTH, CHAT_SKIP, handFraming, GLIDE, onActions, ACTION_SETTLE, ACTION_LEAD, pointerClicks, BEAT_SOURCES, fixedSeconds, beforeMark, markedParts, waitCuts, paintCuts, endCaps, mergeCuts, rebaseCuts, REBASED_ON_PAINT, PAINT_MARKS, STATE_PAINT, END_PAINTS, END_GRACE, SECTION_OF, STRIP_OF, STRIP_STATE, pushIn, canvasOf, ZOOM, LONG_CONVERSATION, phraseTimes, phraseAt, zoomSteps, zoomViews, zoomStart, zoomChain, RECALL_SECONDS, TITLE_SECONDS, HARD_TAIL, BREATH_TAIL, REROLL_HOLD, tailAfter, CAPTION_STYLE, captionTop, footageHolds, holdAfterEnd, scriptedMarks, planFilm, filmArgs, readSlides, assemble, actionsOutOfView, assertActionsInView, targetInFilm, referenceFilter, verifyFollowCamera };
