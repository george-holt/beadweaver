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
const { aboveCaptions } = require('./slides');
const { toSrt, findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../recorder');

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_DIR = path.join(ROOT, 'docs', 'demos', 'explainer');
const SLIDES_DIR = path.join(DEMO_DIR, 'slides');

/** George's recording of one long chat (2026-10-28), kept in the repo beside the slides; played whole in section 1. */
const LONG_CONVERSATION = 'long-conversation';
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
  const s = (at) => `(st(9,clip((${t}-${at.toFixed(3)})/${ease},0,1))*ld(9)*(3-2*ld(9)))`;
  const lerp = (k) => `${one[k]}+(${four[k] - one[k]})*${s(steps.four)}+(${eight[k] - four[k]})*${s(steps.eight)}`;
  const lz = `${Math.log(one.z).toFixed(6)}+(${Math.log(four.z / one.z).toFixed(6)})*${s(steps.four)}+(${Math.log(eight.z / four.z).toFixed(6)})*${s(steps.eight)}`;
  return [
    `[${input}]fps=${OUTPUT.fps},setpts=PTS-STARTPTS,setsar=1,pad=${canvas.width}:${canvas.height}:0:${top}:color=0x15171b,` +
      `zoompan=z='exp(${lz})':x='(${lerp('cx')})-iw/zoom/2':y='(${lerp('cy')})-ih/zoom/2':d=1:s=${OUTPUT.width}x${OUTPUT.height}:fps=${OUTPUT.fps},` +
      `${aboveCaptions()},setsar=1,format=yuv420p,trim=duration=${duration.toFixed(3)},setpts=PTS-STARTPTS[${out}]`,
  ].join(';');
}

/**
 * The script's nineteen narration beats (draft 1.2, with George's two-beat cold open of 2026-10-28), in film order, each as the parts shown under it: a take from a
 * beat mark (clickLog.ts mark) or a fixed span, a slide, a take with a slide over it, or a recall (a failure's slide for
 * RECALL_SECONDS). A beat's last part takes up whatever its clip needs beyond the parts before it.
 */
const BEAT_SOURCES = [
  [{ slide: 'opening-title' }],
  // The long conversation (George, 2026-10-28): the study's slide while its figures are read, then his recording of one
  // long chat playing out from "You'll recognise how", whole, at a quarter of its own volume (its keyboard, George: half
  // was still too loud); the beat runs on past the narration until it ends.
  [{ slide: 'failure-long-conversation', until: "You'll recognise how" }, { take: LONG_CONVERSATION, whole: true, volume: 0.25 }],
  [{ slide: 'failure-many-windows' }],
  // The many windows, shown: one terminal, four, eight, a zoom out over the eight-session take, its steps on "Four" and
  // "Eight" (zoomChain); moved here from the cold open (George, 2026-10-28).
  [{ zoom: 'terminals-zoom' }],
  // The dice roll beside the not-quite Mona Lisa; a second after "roll again and hope" lands, the reroll (her face
  // sideways), held without narration (George, 2026-10-28).
  [{ slide: 'failure-dice-roll', afterClip: 1 }, { slide: 'failure-dice-roll-reroll', variant: true, seconds: 3 }],
  [{ slide: 'failures-together' }],
  [{ take: 'sections23', mark: 'idea' }],
  [{ recall: 'failure-long-conversation' }, { take: 'sections23', mark: 'plan' }],
  [{ take: 'sections23', mark: 'read' }],
  [{ take: 'sections23', mark: 'confirm' }],
  [{ recall: 'failure-many-windows' }, { take: 'sections457', mark: 'sling' }],
  [{ take: 'sections457', mark: 'pilot', slide: 'pilot' }],
  [{ take: 'sections457', mark: 'ask' }],
  [{ recall: 'failure-dice-roll' }, { take: 'sections457', mark: 'verify' }],
  [{ take: 'sections457', mark: 'decide' }],
  // The refused push was dropped (George, 2026-10-28): the Dispatch panel after the merge carries the guardrail beat.
  [{ take: 'sections457', mark: 'guard' }],
  [{ slide: 'the-loop' }],
  // The loop's real instance: the film's own bead, criteria added from watching a cut, then the film epic's bar.
  [{ take: 'sections457', mark: 'use' }],
  [{ take: 'sections457', mark: 'close' }],
];
const TITLE_SLIDE = 'title-card';
const SECTION_OF = {
  'cold-open': 0,
  'how-ai-work-goes': 1,
  'the-idea-work-items': 2,
  'fix-one-decide-before': 3,
  'fix-two-parallel-without': 4,
  'fix-three-standards-so': 5,
  'the-loop': 6,
  close: 7,
};

/** Seconds a part takes before its beat's last part: a fixed take span or a recall. */
const fixedSeconds = (p) => (p.recall ? RECALL_SECONDS : p.take && !p.mark ? p.to - p.from : 0);

/**
 * How long each take holds each beat mark, in seconds, per take: the beat's clip plus TAIL, less the parts shown before
 * the footage (a recall). sections23.js and sections457.js film to these, so each beat's footage is as long as its
 * narration needs.
 */
function footageHolds(beats) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const holds = {};
  beats.forEach((b, i) => {
    const parts = BEAT_SOURCES[i];
    const part = parts.find((p) => p.mark);
    if (!part) return;
    const before = parts.slice(0, parts.indexOf(part)).reduce((s, p) => s + fixedSeconds(p), 0);
    (holds[part.take] ??= {})[part.mark] = Math.round((b.duration + TAIL - before) * 1000) / 1000;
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
    clips.push({ beat: b.index, file: b.file, start, duration: b.duration, text: b.text });
    parts.forEach((p, k) => {
      const last = k === parts.length - 1;
      const seg = { section, beat: b.index };
      let footage = 0;
      if (p.take) {
        const source = takes[p.take];
        if (!source) throw new Error(`no take ${p.take} for beat ${b.index}`);
        let { from, to } = p;
        if (p.whole) [from, to] = [0, source.duration];
        if (p.mark) {
          const next = BEAT_SOURCES.slice(i + 1).flat().find((q) => q.take === p.take && q.mark);
          from = markOf(p.take, p.mark);
          // A take's last beat stops where its hold does: past it the window closes and the capture shows the desktop.
          to = next ? markOf(p.take, next.mark) : Math.min(source.duration, from + spans[p.take][p.mark]);
        }
        if (!(to > from)) throw new Error(`${p.take}: beat ${p.mark ?? b.index} has no footage (${from}s to ${to}s)`);
        Object.assign(seg, { take: p.take, from, to }, p.volume !== undefined ? { volume: p.volume } : {});
        footage = to - from;
      }
      if (p.slide) Object.assign(seg, { slide: placed(p.slide, section) }, p.take ? { over: true } : {}, p.variant ? { variant: true } : {});
      if (p.until) footage = phraseAt(b.text, b.duration, p.until);
      if (p.afterClip !== undefined) footage = b.duration + p.afterClip;
      if (p.seconds !== undefined) footage = p.seconds;
      if (p.zoom) Object.assign(seg, { slide: placed(p.zoom, section), zoom: zoomSteps(b.text, b.duration) });
      if (p.recall) {
        if (!slideOf[p.recall]) throw new Error(`no slide ${p.recall} in slides.json to recall`);
        Object.assign(seg, { slide: p.recall, recall: true });
        footage = RECALL_SECONDS;
      }
      const duration = last ? Math.max(footage, need - elapsed, p.take ? 0 : 1) : footage;
      segments.push({ ...seg, hold: p.take ? duration - footage : 0, start, duration });
      start += duration;
      elapsed += duration;
    });
  });
  const title = { slide: placed(TITLE_SLIDE, segments.at(-1).section), start, duration: TITLE_SECONDS };
  // Recalls and variants show a slide again or another way: the order checked is each directed slide's first showing.
  const shown = [...segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => s.slide), title.slide];
  const directed = slides.filter((s) => !s.variantOf).map((s) => s.id);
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
    args.push('-i', input.file);
    inputAt[take] = n;
    let chain = `[${n++}:v]fps=${OUTPUT.fps},scale=${size.width}:${size.height},setsar=1`;
    if (input.overlay) {
      args.push('-c:v', 'libvpx-vp9', '-i', input.overlay);
      chains.push(`${chain}[${take}_fit]`);
      chain = `[${take}_fit][${n++}:v]overlay=0:0:format=auto:eof_action=pass`;
    }
    const segs = plan.segments.map((s, i) => [s, i]).filter(([s]) => s.take === take);
    uses[take] = segs.map(([, i]) => `${take}_${i}`);
    chains.push(`${chain},pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p,split=${segs.length}${uses[take].map((l) => `[${l}]`).join('')}`);
  }
  const still = (id, duration) => {
    args.push('-loop', '1', '-framerate', String(OUTPUT.fps), '-t', duration.toFixed(3), '-i', fileOf(id));
    return `[${n++}:v]fps=${OUTPUT.fps},scale=${OUTPUT.width}:${OUTPUT.height},setsar=1`;
  };
  plan.segments.forEach((s, i) => {
    if (s.zoom) {
      const t = inputs.terminals;
      if (!t) throw new Error('no input for the terminals take the zoom is made from');
      args.push('-ss', String(t.skip ?? ZOOM.skip), '-t', s.duration.toFixed(3), '-i', t.file);
      chains.push(zoomChain({ input: `${n++}:v`, views: t.views, steps: s.zoom, duration: s.duration, out: `s${i}` }));
      return;
    }
    if (!s.take) {
      chains.push(`${still(s.slide, s.duration)},format=yuv420p,trim=duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS[s${i}]`);
      return;
    }
    const hold = s.hold > 0 ? `,tpad=stop_mode=clone:stop_duration=${s.hold.toFixed(3)}` : '';
    const cut = `[${s.take}_${i}]trim=start=${s.from}:end=${s.to},setpts=PTS-STARTPTS${hold}`;
    if (!s.over) {
      chains.push(`${cut}[s${i}]`);
      return;
    }
    chains.push(`${cut}[base${i}]`);
    chains.push(`${still(s.slide, s.duration)},format=rgba,colorchannelmixer=aa=${PILOT_OPACITY},fade=t=in:st=0:d=${PILOT_FADE}:alpha=1[over${i}]`);
    chains.push(`[base${i}][over${i}]overlay=0:0:shortest=1,format=yuv420p[s${i}]`);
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
  // Section 1's long conversation: George's recording, played whole with its own sound.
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
    }
  }
  const plan = planFilm({ beats, takes, slides });

  // The captions are burned into the picture, so the .srt is only the burn's input: no sidecar beside film.mp4.
  const srt = path.join(work, 'captions.srt');
  fs.writeFileSync(srt, toSrt(captionCues(plan.clips)));
  const out = path.join(takeDir, 'film.mp4');
  fs.writeFileSync(path.join(takeDir, 'film-plan.json'), `${JSON.stringify({ ...plan, inputs }, null, 2)}\n`);
  log(`film: ${plan.segments.length} segments over ${plan.clips.length} beats and the title card, ${plan.duration.toFixed(1)}s`);
  const slideFiles = Object.fromEntries(slides.map((s) => [s.id, s.file]));
  execFileSync(ffmpeg, filmArgs({ plan, inputs, slidesDir: SLIDES_DIR, slideFiles, narrationDir, srt, out }), { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  return { out, plan };
}

module.exports = { BEAT_SOURCES, SECTION_OF, ZOOM, LONG_CONVERSATION, phraseTimes, phraseAt, zoomSteps, zoomViews, zoomStart, zoomChain, RECALL_SECONDS, TITLE_SECONDS, TAIL, CAPTION_STYLE, captionTop, footageHolds, scriptedMarks, planFilm, filmArgs, readSlides, assemble };
