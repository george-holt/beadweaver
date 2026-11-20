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
 * in, and every slide is shown once, in slides.json's order. PILOT is drawn over the Dispatch panel (the script's "over
 * the Dispatch panel"), the title card both first and after the close (draft 1.2 opens on it), the terminals' zoom
 * out (ZOOM) in its poster slide's place.
 * Each fix opens on a two-second recall of the failure it answers (the script's "caption for two seconds, the first
 * failure's slide line"): that failure's slide again, outside the shown-once order. Pure: planFilm, filmArgs.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { OUTPUT, TAIL, fit, captionCues, readMarks } = require('../dale/assemble');
const { voicedBeats } = require('./align');
const { speechParts } = require('../run-narrate');
const { aboveCaptions, STRIP_HEIGHT, stripId } = require('./slides');
const { toSrt, findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../recorder');
const { followPath, slicePath, cameraFilter, stateAt, closerTo } = require('./camera');
const { viewerMinimum, slideCounts, takeCounts, retime, pacingReport, formatReport } = require('./pacing');

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_DIR = path.join(ROOT, 'docs', 'demos', 'explainer');
const SLIDES_DIR = path.join(DEMO_DIR, 'slides');

/** The scripted long chat (the "make the tests pass" film, scripts/demo/make-tests-pass/run.js, bw-vqgf; no model runs), kept in the repo beside the slides; played whole in section 1. */
const LONG_CONVERSATION = 'long-conversation';
/** Seconds a `fill` beat's last frame stays up after its narration and tail, for the audience to take in the last text (George, 2026-11-16: 2-3s). */
const LINGER = 2.5;
const FOOTAGE_DIR = path.join(DEMO_DIR, 'footage');
/** Seconds a fix's recall of its failure is shown before its footage (the script's "caption for two seconds"). */
const RECALL_SECONDS = 2;
const TITLE_SECONDS = 6;
/** How opaque the PILOT slide is over the Dispatch panel, and how long it takes to light up. */
const PILOT_OPACITY = 0.82;
const PILOT_FADE = 0.6;
/**
 * The burned-in captions' style. libass lays an .srt out on a 288-line canvas scaled to the frame, so a cue of up to two
 * lines (CAPTION_LINE) sits within captionTop() of the bottom; slides.js keeps its slides above that (CAPTION_TOP).
 */
const CAPTION_STYLE = { fontSize: 15, marginV: 22, outline: 1 };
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
const ZOOM = { ease: 0.7, skip: 1, busy: 6 };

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
 * zoompan easing (smoothstep, in log zoom) from one to four at `steps.four` and to eight at `steps.eight`, fitted above
 * the captions like the slides, `duration` seconds long. `views` is zoomViews'.
 */
function zoomChain({ input, views, steps, duration, out }) {
  const { ease } = ZOOM;
  const { canvas, top, one, four, eight } = views;
  const t = `(in/${OUTPUT.fps})`;
  const s = (at) => `(st(9,clip((${t}-(${at.toFixed(3)}))/${ease},0,1))*ld(9)*(3-2*ld(9)))`;
  const lerp = (k) => `${one[k]}+(${four[k] - one[k]})*${s(steps.four)}+(${eight[k] - four[k]})*${s(steps.eight)}`;
  const lz = `${Math.log(one.z).toFixed(6)}+(${Math.log(four.z / one.z).toFixed(6)})*${s(steps.four)}+(${Math.log(eight.z / four.z).toFixed(6)})*${s(steps.eight)}`;
  return [
    `[${input}]fps=${OUTPUT.fps},setpts=PTS-STARTPTS,setsar=1,pad=${canvas.width}:${canvas.height}:0:${top}:color=0x15171b,` +
      `zoompan=z='exp(${lz})':x='(${lerp('cx')})-iw/zoom/2':y='(${lerp('cy')})-ih/zoom/2':d=1:s=${OUTPUT.width}x${OUTPUT.height}:fps=${OUTPUT.fps},` +
      `${aboveCaptions()},setsar=1,format=yuv420p,trim=duration=${duration.toFixed(3)},setpts=PTS-STARTPTS[${out}]`,
  ].join(';');
}

/**
 * A take segment's push-in (George, 2026-10-29: "zoom in on the beads when we first show beads executing" until they
 * are readable): eased (smoothstep, ZOOM.ease) into `z` times on the point `cx`,`cy` of the film's frame from `at`
 * seconds into the segment, held, and eased back out over the segment's last ZOOM.ease seconds. `scale` is how many
 * times the film's frame the input is: the push-in is drawn from the take at its recorded resolution (2x for a 3840-wide
 * take on its 16:9 canvas), so the text it enlarges is the recording's own pixels, not the fitted frame's. An ffmpeg
 * filter, to the film's frame size.
 */
function pushIn({ z, cx, cy, at, duration, scale = 1 }) {
  const { ease } = ZOOM;
  const { width: W, height: H, fps } = OUTPUT;
  const t = `(in/${fps})`;
  const step = (reg, from) => `(st(${reg},clip((${t}-(${from.toFixed(3)}))/${ease},0,1))*ld(${reg})*(3-2*ld(${reg})))`;
  const k = `(${step(9, at)}-${step(8, duration - ease)})`;
  const toward = (centre, target) => `(${centre * scale}+(${(target - centre) * scale})*${k})`;
  return `zoompan=z='1+${z - 1}*${k}':x='max(0,min(iw-iw/zoom,${toward(W / 2, cx)}-iw/zoom/2))':y='max(0,min(ih-ih/zoom,${toward(H / 2, cy)}-ih/zoom/2))':d=1:s=${W}x${H}:fps=${fps},setsar=1`;
}

/** A take's 16:9 canvas at its recorded size: `{ width, height, top }`, the take centred with `top` rows above it. */
function canvasOf(width, height) {
  const h = Math.max(height, Math.round((width * 9) / 16 / 2) * 2);
  const w = Math.max(width, Math.round((h * 16) / 9 / 2) * 2);
  return { width: w, height: h, top: Math.round((h - height) / 2), left: Math.round((w - width) / 2) };
}

/** The BASIS strip with the I and the first S lit (B, A, S, I, S counted from 0): the spec-driven section's State beats. */
const STRIP_IS = [3, 2];

/**
 * The script's twenty-two narration beats (draft 1.4: sections 2-9 around BASIS, George 2026-10-29; sections 3 and 4 one
 * spec-driven sequence, bw-yhez), in film order, each
 * as the parts shown under it: a take from a beat mark (clickLog.ts mark) or a fixed span, a slide, a take with a slide
 * over it, a recall (a failure's slide, or the terminals' last framing, for RECALL_SECONDS) or a slide shown `again`. A
 * beat's last part takes up whatever its clip needs beyond the parts before it; `until` ends a part where its phrase is
 * spoken. The two screen takes are filmed in draft 1.3's order: sections23 (Intent, State) and sections457
 * (Boundaries, Awareness, Steering, the close), keeping draft 1.2's names.
 */
const BEAT_SOURCES = [
  [{ slide: 'opening-title' }],
  // The long conversation (George, 2026-10-28, 2026-11-16): the study's slide fills only what the scripted chat leaves of the
  // beat (`fill`, at least a second), so the typing starts as soon as it can and the recording, played whole at 0.13 of
  // its own volume (its keyboard), ends LINGER seconds after the narration and its tail: the last text is read.
  [{ slide: 'failure-long-conversation', fill: true }, { take: LONG_CONVERSATION, whole: true, volume: 0.13 }],
  // "Many, many AI chat sessions", shown: one terminal, four, eight, a zoom out over the eight-session take, its steps on "Four" and
  // "Eight" (zoomChain); moved here from the cold open (George, 2026-10-28), and before the quotes slide (2026-11-18, bw-yrpj).
  [{ zoom: 'terminals-zoom' }],
  [{ slide: 'failure-many-windows' }],
  // The dice roll beside the not-quite Mona Lisa; a second after "roll again and hope" lands, the reroll (her face
  // sideways), held without narration (George, 2026-10-28).
  [{ slide: 'failure-dice-roll', afterClip: 1 }, { slide: 'failure-dice-roll-reroll', variant: true, seconds: 3 }],
  // BASIS (section 2): it opens on section 1's three failures together -- their own narration was cut (George,
  // 2026-10-29), so the slide is carried into this beat -- held while their common thread is drawn, then the word built
  // as each pillar is named, a letter and its word on each, then the loop the five make.
  [
    { slide: 'failures-together', carried: true, until: 'Boundaries,' },
    { slide: 'basis-1', variant: true, until: 'Awareness,' },
    { slide: 'basis-2', variant: true, until: 'State,' },
    { slide: 'basis-3', variant: true, until: 'Intent,' },
    { slide: 'basis-4', variant: true, until: 'and Steering.' },
    { slide: 'basis', seen: true }, // the word whole: every letter and word was shown, one by one, on the variants before it
  ],
  [{ slide: 'basis-loop' }],
  // Intent and State, one spec-driven sequence (bw-yhez, draft 1.4): the long conversation recalled, then the request typed
  // into the session; the two questions; the spec it writes; the user's own line; /plan-epic from the spec; then State --
  // the epic's bar and a waiting piece's bead panel, the strip lighting the first S beside the I with no caption and no
  // cut (IS) -- and Sling epic, filmed in the other take (sections457) where the agents then run.
  [{ recall: 'failure-long-conversation' }, { take: 'sections23', mark: 'request' }],
  [{ take: 'sections23', mark: 'questions' }],
  [{ take: 'sections23', mark: 'spec' }],
  [{ take: 'sections23', mark: 'review' }],
  // The plan beat shows two marks (bw-kcmp): the plan printed, then the camera on its Blocks lines, held before `yes`.
  [{ take: 'sections23', mark: 'plan' }, { take: 'sections23', mark: 'blocks' }],
  [{ take: 'sections23', mark: 'state', strip: STRIP_IS }],
  [{ take: 'sections457', mark: 'sling', strip: STRIP_IS }],
  // Boundaries: the two agents Sling epic started, already working (the handover; the Sling is the beat before), then the trust beat over the
  // Dispatch panel (the refused push is still the script's open call). The first time beads run, the film pushes in on them:
  // the Dispatch panel's critical-path graph, its cards in In flight with the blocked ones behind, drawn from the take at its
  // recorded resolution so they read. 2.5x keeps the columns in frame (3.5x cut Ready off); from the beat's start (take-5,
  // 2026-10-29: cx, cy, the columns' centre in the film's frame; four pieces rather than three since bw-yhez, to be
  // checked on a take).
  [{ recall: 'failure-many-windows' }, { take: 'sections457', mark: 'parallel', pushIn: { z: 2.5, cx: 1206, cy: 534, from: 0 } }],
  [{ take: 'sections457', mark: 'trust' }],
  // Awareness: the eight terminals' last framing recalled, then Working, blocked and waiting lit; the ask.
  [{ recall: 'terminals-zoom', zoomed: true }, { take: 'sections457', mark: 'aware' }],
  [{ take: 'sections457', mark: 'ask' }],
  // Steering: the dice roll recalled, the verify log, then the decision screen and Merge.
  [{ recall: 'failure-dice-roll' }, { take: 'sections457', mark: 'verify' }],
  [{ take: 'sections457', mark: 'decide' }],
  [{ slide: 'the-loop' }],
  // The close: the Dispatch panel once the merge has landed.
  [{ take: 'sections457', mark: 'close' }],
];
const TITLE_SLIDE = 'title-card';
const SECTION_OF = {
  'cold-open': 0,
  'how-ai-work-goes': 1,
  'a-sane-basis-for': 2,
  'intent-and-state-spec-driven': 3,
  'boundaries-parallel-without-trampling': 5,
  'awareness-they-come-to': 6,
  'steering-evidence-then-judgement': 7,
  'the-loop': 8,
  close: 9,
};
/**
 * The BASIS strip each section from 3 to 8 shows along the top of the frame (draft 1.3): its letter lit, B A S I S
 * counted from 0, or all five for the loop. Its footage is scaled down beneath it (STRIP_HEIGHT, slides.js). Section 4 is
 * gone (bw-yhez): State is part of section 3, whose last beats (a part's `strip`) light the first S beside the I.
 */
const STRIP_OF = { 3: 3, 5: 0, 6: 1, 7: 4, 8: 'all' };

/** Seconds a part takes before its beat's last part: a fixed take span or a recall. */
const fixedSeconds = (p) => (p.recall ? RECALL_SECONDS : p.take && !p.mark ? p.to - p.from : 0);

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
    const marked = parts.filter((p) => p.mark);
    if (!marked.length) return;
    const before = parts.slice(0, parts.indexOf(marked[0])).reduce((s, p) => s + fixedSeconds(p), 0);
    for (const part of marked) (holds[part.take] ??= {})[part.mark] = Math.round(((b.duration + TAIL - before) / marked.length) * 1000) / 1000;
  });
  return holds;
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
function planFilm({ beats, takes, slides }) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const { marks: scripted, spans } = scriptedMarks(beats);
  const markOf = (take, mark) => takes[take].marks?.[mark] ?? scripted[take][mark];
  const slideOf = Object.fromEntries(slides.map((s) => [s.id, s]));
  const placed = (id, section) => {
    const s = slideOf[id];
    if (!s) throw new Error(`no slide ${id} in slides.json (npm run demo:explainer-slides)`);
    if (s.section !== section) throw new Error(`slide ${id} is directed in section ${s.section} but shown in section ${section}`);
    return id;
  };
  const segments = [];
  const clips = [];
  let start = 0;
  beats.forEach((b, i) => {
    const section = SECTION_OF[b.slug];
    if (section === undefined) throw new Error(`beat ${b.index}: no section for ${b.slug}`);
    const parts = BEAT_SOURCES[i];
    const need = b.duration + TAIL;
    let elapsed = 0;
    // The opening title card is held silent for its viewer minimum before the first narration word (bw-uxha): a rule of
    // the plan, not silence in the narration clip. Every later beat shifts by it, since each starts where the last ended.
    const lead = i === 0 ? leadIn(parts, slideOf) : 0;
    clips.push({ beat: b.index, file: b.file, start: start + lead, duration: b.duration, text: b.text });
    parts.forEach((p, k) => {
      const last = k === parts.length - 1;
      const seg = { section, beat: b.index };
      let footage = 0;
      let viewer = 0;
      let retimed = null;
      if (p.take) {
        const source = takes[p.take];
        if (!source) throw new Error(`no take ${p.take} for beat ${b.index}`);
        let { from, to } = p;
        if (p.whole) [from, to] = [0, source.duration];
        if (p.mark) {
          from = markOf(p.take, p.mark);
          // A mark runs to the next one filmed after it, which need not be the next one shown. The take's last stops
          // where its hold does: past it the window closes and the capture shows the desktop.
          const later = Object.keys(takes[p.take].marks ?? scripted[p.take]).map((m) => markOf(p.take, m)).filter((t) => t > from);
          to = later.length ? Math.min(...later) : Math.min(source.duration, from + (spans[p.take][p.mark] ?? Infinity));
        }
        if (!(to > from)) throw new Error(`${p.take}: beat ${p.mark ?? b.index} has no footage (${from}s to ${to}s)`);
        viewer = viewerMinimum(takeCounts(source.targets, from, to));
        footage = to - from;
        // Pacing by the viewer (bw-jtrb): a marked take's last stretch is held, played faster or trimmed to fit
        // max(the narration's need, the viewer's minimum) -- retime's rule, README "Pacing by the viewer".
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
      // A slide shown `again` is outside the shown-once order, like a variant; one `carried` into the next section's beat
      // (section 1's three failures, opening BASIS) is its showing there.
      if (p.slide) Object.assign(seg, { slide: p.again || p.carried ? p.slide : placed(p.slide, section) }, p.take ? { over: true } : {}, p.variant || p.again ? { variant: true } : {});
      // What a slide shows needs its words read and its lines found; a recall is a glance at what the viewer has seen.
      // A variant, a slide carried on or shown again is the same text the viewer has already read.
      if (p.slide && !p.take) viewer = p.recall || p.variant || p.again || p.carried || p.seen ? viewerMinimum({ words: 0, elements: 1 }) : viewerMinimum(slideCounts(slideOf[p.slide]));
      if (p.zoom) viewer = viewerMinimum({ words: 0, elements: 1 });
      if (p.until) footage = phraseAt(b.text, b.duration, p.until) - elapsed;
      if (p.fill) {
        // Whatever the beat needs, and LINGER more so the last text is read, that the whole takes after this part do not
        // cover; never less than a second. The narration reads the slide aloud, so it has no reading time of its own.
        const later = parts.slice(k + 1).reduce((sum, q) => sum + (q.take && q.whole ? takes[q.take].duration : 0), 0);
        footage = Math.max(1, need + LINGER - elapsed - later);
        viewer = 0;
      }
      if (p.afterClip !== undefined) footage = b.duration + p.afterClip;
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
      const own = retimed ? retimed.duration : last ? Math.max(footage, need - elapsed, viewer, p.take ? 0 : 1) : footage;
      const silent = k === 0 ? lead : 0;
      const duration = own + silent;
      segments.push({ ...seg, ...(silent ? { lead: silent } : {}), hold: retimed ? retimed.hold : p.take ? duration - footage - silent : 0, viewer, start, duration });
      start += duration;
      elapsed += duration;
    });
  });
  const title = { slide: placed(TITLE_SLIDE, segments.at(-1).section), start, duration: TITLE_SECONDS };
  // Recalls and variants show a slide again or another way: the order checked is each directed slide's first showing.
  const shown = [...segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => s.slide), title.slide];
  const directed = slides.filter((s) => !s.variantOf && s.kind !== 'strip').map((s) => s.id);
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
 * are joined, the captions in `srt` burned in, and the clips in `narrationDir` delayed to their beats and mixed.
 */
function filmArgs({ plan, inputs, slidesDir, slideFiles, narrationDir, srt, out }) {
  const fileOf = (id) => slash(path.join(slidesDir, slideFiles?.[id] ?? `${id}.png`));
  const args = ['-y', '-loglevel', 'error'];
  const chains = [];
  let n = 0;
  const takes = [...new Set(plan.segments.filter((s) => s.take).map((s) => s.take))];
  const uses = {};
  const inputAt = {};
  for (const take of takes) {
    const input = inputs[take];
    if (!input) throw new Error(`no input for take ${take}`);
    const size = fit(input.width, input.height);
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
    chains.push(`${chain},pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p,split=${segs.length}${uses[take].map((l) => `[${l}]`).join('')}`);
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
    if (!s.take) {
      chains.push(`${still(s.slide, s.duration)},format=yuv420p,trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS[${o}]`);
      return;
    }
    const hold = s.hold > 0 ? `,tpad=stop_mode=clone:stop_duration=${s.hold.toFixed(3)}` : '';
    // A wait played faster (pacing.js retime): the frames' timestamps compressed after the cut.
    const faster = s.speed > 1 ? `,setpts=PTS/${s.speed}` : '';
    const played = s.speed > 1 ? s.to - s.from : s.duration; // seconds of footage the camera is drawn over
    let cut = `[${s.take}_${i}]trim=start=${s.from}:end=${s.to},setpts=PTS-STARTPTS${hold}${faster}`;
    if (s.pushIn || s.camera) {
      // The take again at its recorded size, its cursor scaled up to match, on its 16:9 canvas, then pushed in (by hand,
      // pushIn) or followed (camera). The cursor is composited here, before the crop, so it zooms with the interface.
      const input = inputs[s.take];
      const canvas = canvasOf(input.width, input.height);
      // A follow-camera segment opens only its own stretch of the take and of the cursor (-ss/-t on the input): many
      // segments each reading a whole 4K take stalled ffmpeg's graph (a render sat idle for 40 minutes).
      const stretch = s.camera && !s.pushIn ? ['-ss', String(s.from), '-t', (s.to - s.from).toFixed(3)] : [];
      args.push(...stretch, '-i', input.file);
      let raw = `[${n++}:v]fps=${OUTPUT.fps},setsar=1`;
      if (input.overlay) {
        args.push(...stretch, '-c:v', 'libvpx-vp9', '-i', input.overlay);
        chains.push(`${raw}[raw${i}]`, `[${n++}:v]scale=${input.width}:${input.height}[cur${i}]`);
        raw = `[raw${i}][cur${i}]overlay=0:0:format=auto:eof_action=pass`;
      }
      const window = stretch.length ? '' : `,trim=start=${s.from}:end=${s.to}`;
      cut = `${raw}${window},setpts=PTS-STARTPTS${hold},pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black,` +
        `${s.pushIn ? pushIn({ ...s.pushIn, duration: s.duration, scale: canvas.width / OUTPUT.width }) : cameraFilter(s.camera, { canvas, duration: played })},format=yuv420p${faster}`;
    }
    if (!s.over) {
      chains.push(`${cut}[${o}]`);
      return;
    }
    chains.push(`${cut}[base${i}]`);
    chains.push(`${still(s.slide, s.duration)},format=rgba,colorchannelmixer=aa=${PILOT_OPACITY},fade=t=in:st=0:d=${PILOT_FADE}:alpha=1[over${i}]`);
    chains.push(`[base${i}][over${i}]overlay=0:0:shortest=1,format=yuv420p[${o}]`);
  };
  plan.segments.forEach((s, i) => {
    segment(s, i);
    if (!s.strip) return;
    // The picture shrinks to the height left under the strip, centred across, and the strip sits along the top.
    args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', s.duration.toFixed(3), '-i', fileOf(s.strip));
    chains.push(`[${n++}:v]fps=${OUTPUT.fps},setsar=1,format=yuv420p[strip${i}]`);
    chains.push(
      `[q${i}]scale=-2:${OUTPUT.height - STRIP_HEIGHT},setsar=1,pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:${STRIP_HEIGHT}:color=0x15171b[r${i}]`,
      `[r${i}][strip${i}]overlay=0:0:shortest=1,format=yuv420p[s${i}]`,
    );
  });
  chains.push(`${still(plan.title.slide, plan.title.duration)},format=yuv420p,trim=duration=${plan.title.duration.toFixed(3)},setpts=PTS-STARTPTS[title]`);
  const joined = [...plan.segments.map((_, i) => `[s${i}]`), '[title]'].join('');
  chains.push(`${joined}concat=n=${plan.segments.length + 1}:v=1:a=0[cat]`);
  const { fontSize, marginV, outline } = CAPTION_STYLE;
  chains.push(`[cat]subtitles=filename=${filterPath(srt)}:force_style='FontName=Segoe UI,FontSize=${fontSize},Outline=${outline},Shadow=0,MarginV=${marginV}'[v]`);
  plan.clips.forEach((c, i) => {
    args.push('-i', slash(path.join(narrationDir, c.file)));
    chains.push(`[${n++}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(c.start * 1000)}:all=1[a${i}]`);
  });
  // Footage played with its own sound (a segment with a volume): that stretch of its audio, scaled, under the narration.
  const sounds = plan.segments.map((s, i) => [s, i]).filter(([s]) => s.volume !== undefined);
  for (const [s, i] of sounds) {
    chains.push(
      `[${inputAt[s.take]}:a]atrim=start=${s.from}:end=${s.to},asetpts=PTS-STARTPTS,volume=${s.volume},aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(s.start * 1000)}:all=1[fx${i}]`,
    );
  }
  const mixed = [...plan.clips.map((_, i) => `[a${i}]`), ...sounds.map(([, i]) => `[fx${i}]`)];
  chains.push(`${mixed.join('')}amix=inputs=${mixed.length}:dropout_transition=0:normalize=0[a]`);
  args.push(
    '-filter_complex', chains.join(';'),
    '-map', '[v]', '-map', '[a]', '-sn',
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(OUTPUT.fps),
    '-c:a', 'aac', '-b:a', '192k',
    '-t', String(plan.duration), out,
  );
  return args;
}

// --- Running it --------------------------------------------------------------------------------------------------

/** slides.json's slides (slides.js writes it beside the PNGs). */
function readSlides(dir = SLIDES_DIR) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'slides.json'), 'utf8')).slides;
}

/**
 * film.mp4 (with film-plan.json; the captions only burned in, no subtitle track or .srt beside it) in `takeDir` from its sections23/, sections457/ and terminals/ takes
 * and the slides. Draws each screen take's cursor from its clicks.json at the film's size, then runs filmArgs.
 */
async function assemble(takeDir, { log = console.log } = {}) {
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error(`${NO_FFMPEG_NOTICE} (or ffprobe missing): cannot assemble the film`);
  const { renderOverlay } = require('../shared/cursor/overlay');
  const work = path.join(takeDir, 'film-work');
  fs.mkdirSync(work, { recursive: true });

  const { narrationDir, beats } = voicedBeats();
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
  takes[LONG_CONVERSATION] = { duration: long.duration || long.video.duration, cursor: false };
  inputs[LONG_CONVERSATION] = { file: longFile, width: long.video.width, height: long.video.height };
  for (const take of ['sections23', 'sections457']) {
    const dir = path.join(takeDir, take);
    const file = path.join(dir, 'recording.mp4');
    if (!fs.existsSync(file)) throw new Error(`no ${take} take at ${file} (npm run demo:explainer -- --record)`);
    const { video, duration } = probeMedia(ffprobe, file);
    const clicksFile = path.join(dir, 'clicks.json');
    takes[take] = { duration: duration || video.duration, cursor: fs.existsSync(clicksFile), marks: readMarks(dir) };
    inputs[take] = { file, width: video.width, height: video.height };
    if (takes[take].cursor) {
      const doc = JSON.parse(fs.readFileSync(clicksFile, 'utf8'));
      const size = fit(video.width, video.height);
      const k = size.width / doc.width;
      const scaled = { ...doc, ...size, clicks: doc.clicks.map((c) => ({ ...c, rect: { x: c.rect.x * k, y: c.rect.y * k, width: c.rect.width * k, height: c.rect.height * k } })) };
      inputs[take].overlay = path.join(work, `${take}-cursor.webm`);
      log(`film: drawing ${take}'s cursor (${doc.clicks.length} clicks)`);
      await renderOverlay({ clicks: scaled, fps: OUTPUT.fps, duration: takes[take].duration, out: inputs[take].overlay, ffmpeg });
      // The follow camera: the pointer log in the take's recorded pixels (bw-edyw).
      const r = video.width / doc.width;
      const targets = doc.clicks.map((c) => ({ t: c.t, label: c.label, typed: c.typed, rect: { x: c.rect.x * r, y: c.rect.y * r, width: c.rect.width * r, height: c.rect.height * r } }));
      takes[take].targets = targets;
      takes[take].camera = followPath({ clicks: targets, canvas: canvasOf(video.width, video.height) });
    }
  }
  const plan = planFilm({ beats, takes, slides });

  // The captions are burned into the picture, so the .srt is only the burn's input: no sidecar beside film.mp4.
  const srt = path.join(work, 'captions.srt');
  fs.writeFileSync(srt, toSrt(captionCues(plan.clips)));
  const out = path.join(takeDir, 'film.mp4');
  fs.writeFileSync(path.join(takeDir, 'film-plan.json'), `${JSON.stringify({ ...plan, inputs }, null, 2)}\n`);
  // The pacing report (bw-jtrb): per beat the app's, the narration's and the viewer's time, a short beat flagged.
  const pacing = pacingReport(plan);
  fs.writeFileSync(path.join(takeDir, 'film-pacing.json'), `${JSON.stringify(pacing, null, 2)}\n`);
  for (const line of formatReport(pacing)) log(`pacing: ${line}`);
  log(`film: ${plan.segments.length} segments over ${plan.clips.length} beats and the title card, ${plan.duration.toFixed(1)}s`);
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
  return { out, plan, checked };
}

/** Where a pointer target falls in the film: the follow-camera segment showing its take at that time, else null. */
function targetInFilm(plan, take, t) {
  const seg = plan.segments.find((s) => s.take === take && s.camera && !s.over && t >= s.from && t < s.to);
  // A wait played faster (seg.speed) compresses the film's time after the camera is drawn over the footage's time:
  // `local` is footage time (the camera's), `film` is where that frame lands.
  return seg ? { seg, film: seg.start + (t - seg.from) / (seg.speed > 1 ? seg.speed : 1), local: t - seg.from } : null;
}

/** ffmpeg filter for a source frame as the film shows it with the camera on `state` (null: the whole screen). */
function referenceFilter(canvas, state, strip) {
  const crop = state ? (() => {
    const [w, h] = [canvas.width / state.z, canvas.height / state.z];
    return `,crop=${w.toFixed(2)}:${h.toFixed(2)}:${(state.cx - w / 2).toFixed(2)}:${(state.cy - h / 2).toFixed(2)}`;
  })() : '';
  const under = strip ? `,scale=-2:${OUTPUT.height - STRIP_HEIGHT},pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:${STRIP_HEIGHT}:color=0x15171b` : '';
  return `pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black${crop},scale=${OUTPUT.width}:${OUTPUT.height}${under},scale=96:54,format=gray`;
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
      const canvas = canvasOf(inputs[take].width, inputs[take].height);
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

module.exports = { LINGER, BEAT_SOURCES, fixedSeconds, SECTION_OF, STRIP_OF, STRIP_IS, pushIn, canvasOf, ZOOM, LONG_CONVERSATION, phraseTimes, phraseAt, zoomSteps, zoomViews, zoomStart, zoomChain, RECALL_SECONDS, TITLE_SECONDS, TAIL, CAPTION_STYLE, captionTop, footageHolds, scriptedMarks, planFilm, filmArgs, readSlides, assemble, targetInFilm, referenceFilter, verifyFollowCamera };
