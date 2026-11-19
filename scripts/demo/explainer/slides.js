#!/usr/bin/env node
'use strict';

/*
 * The explainer film's slides (bw-zdzd.3): one PNG per **slide** direction in docs/demos/explainer/script.md, at the
 * film's 1920x1080 -- section 0's freeze on the four terminals, section 1's three failure slides and the three
 * together, section 4's PILOT practices, section 6's narrowing loop and section 7's
 * title card. The script is the source of truth for wording: every figure, quote, source line and label that the
 * script spells out is read from it here (planSlides), so a reworded script changes the slide rather than drifting
 * from it, and a new slide direction with no slide planned for it is an error, not a gap.
 *
 *   npm run demo:explainer-slides -- [--out <dir>] [--chaos <dir>]
 *
 * Writes <out>/<nn>-<id>.png and <out>/slides.json (the plan the film's assembly, bw-zdzd.7, reads), <out> defaulting
 * to docs/demos/explainer/slides/. Text is drawn the way Dale's slide and title card are (scripts/demo/dale/
 * assemble.js, scripts/demo/shared/terminal-chaos.js): ffmpeg drawtext in Segoe UI, each line from its own text file
 * so nothing needs filter escaping, plus `expansion=none` so a figure's "%" is not read as a drawtext function. The
 * loop's spiral is drawn as a raw canvas first, like Dale's toast (scripts/demo/dale/section1.js toastCanvas).
 *
 * Section 0 is a still from the shared terminal-chaos take (bw-jfdv, docs/demos/bw-jfdv/recording.mp4 unless
 * --chaos names another take folder), read only: the film plays two seconds of that take and holds this frame.
 * Section 4's PILOT slide is drawn opaque here; the script lights it up "over the Dispatch panel", which is the
 * assembly's blend, not a property of the still.
 */

const fs = require('node:fs');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'docs', 'demos', 'explainer', 'script.md');
const OUT_DIR = path.join(ROOT, 'docs', 'demos', 'explainer', 'slides');
const CHAOS_DIR = path.join(ROOT, 'docs', 'demos', 'bw-jfdv');
/** The film's frame (scripts/demo/dale/assemble.js OUTPUT). */
const OUTPUT = { width: 1920, height: 1080 };
/** Seconds into the chaos take for section 0's freeze: all four sessions settled, the question pane waiting. */
const FREEZE_AT = 15;
/**
 * Where the film's burned-in captions begin (assemble.js captionTop, bw-zdzd.7): nothing on a slide reaches below
 * this, so a caption never lands on a slide's own text. The freeze frame is fitted above it too.
 */
const CAPTION_TOP = 840;

const BACKGROUND = 0x15171b;
const COLORS = { primary: '0xf2f3f5', secondary: '0xd0d3d8', muted: '0x9a9ea6', accent: '0x7fc4b4', panel: '0x22252b', outline: '0x5a5e66' };
const hex = (n) => `0x${n.toString(16).padStart(6, '0')}`;

// --- Reading the script -------------------------------------------------------------------------------------------

const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** The script as paragraphs, each with the section (`## N.`) it falls in. */
function paragraphs(text) {
  let section;
  return text.split(/\r?\n\s*\r?\n/).map((p) => {
    const heading = /^## (\d+)\./m.exec(p);
    if (heading) section = Number(heading[1]);
    return { section, text: p };
  });
}

/** A blockquoted narration paragraph's spoken words: the `>` and `(beat n)` marks removed, a mark broken over lines too. */
const spoken = (p) => squash(p.replace(/^>\s?/gm, '').replace(/\(beat(?:\s+[\d.]+)?\)/g, ''));

/**
 * Every slide direction in the script, in order: each paragraph of a numbered section carrying a **slide** mark, with its section, its text
 * (whitespace squashed) and the narration spoken over it (the blockquotes that follow, up to the next direction).
 */
function slideDirections(text) {
  const ps = paragraphs(text);
  const out = [];
  ps.forEach((p, i) => {
    // The preamble names the mark while explaining it; directions live in the numbered sections.
    if (p.section === undefined || !p.text.includes('**slide**')) return;
    const narration = [];
    for (let j = i + 1; j < ps.length; j++) {
      const t = ps[j].text.trim();
      if (t.startsWith('**Narration:**')) continue;
      if (!t.startsWith('>')) break;
      narration.push(spoken(t));
    }
    out.push({ section: p.section, text: squash(p.text), narration: narration.join(' ') });
  });
  return out;
}

function need(match, what) {
  if (!match) throw new Error(`script.md: could not find ${what}`);
  return match;
}

/** A failure slide's figure: the quoted slide text in its direction. */
const figureOf = (d) => need(/"([^"]+)"/.exec(d.text), `a quoted figure in "${d.text}"`)[1];
/** A direction's source line: the last sentence before its **slide** mark. */
const sourceOf = (d) => need(/(?:"\s*|\.\s+)([^."]+?)\.\s*\*\*slide\*\*/.exec(d.text), `a source line in "${d.text}"`)[1];
/**
 * The failure's name from its narration's opener: "The first is the long conversation." (bold or not), or, as the
 * script now reads, the opening phrase itself: "The long conversation - A study ...", "Many, many AI chat
 * sessions. One terminal. ..." (the zoom-out's narration; see failureNames).
 */
function failureName(d) {
  const named = /(?:\*\*)?The (?:first|second|third) is (the [^.]+)\.(?:\*\*)?/.exec(d.narration);
  const name = (named ?? need(/^([^.–—-]+?)\s*(?:[.–—]|\s-\s)/.exec(d.narration), `a failure's name in "${d.narration}"`))[1].trim();
  return name[0].toUpperCase() + name.slice(1);
}
/** The quotes spoken over a direction, each with any words the script runs on after it ("... told" the AI). */
function quotesOf(d) {
  // A quote that ends its own sentence ("... changes.") runs on into nothing: the words after it are the next sentence.
  return [...d.narration.matchAll(/"([^"]+)"((?: [A-Za-z]+)*)/g)].map((m) => ({ quote: m[1], after: /[.!?]$/.test(m[1]) ? '' : m[2] }));
}
const curly = ({ quote, after }) => `\u201c${quote}\u201d${after}`;

// --- Layout -------------------------------------------------------------------------------------------------------

const center = '(w-text_w)/2';
const t = (text, font, size, color, x, y) => ({ text, font, size, color, x: String(x), y: String(y) });
/** A slide's source line: small, centred, just above the caption band. */
const SOURCE_Y = CAPTION_TOP - 90;

/**
 * The lowest pixel a drawn text can reach: its y with the frame's h and the text's height put in, taking a line as
 * 1.35 times its font size (ascent plus descent) so the bound holds for any glyphs.
 */
function textBottom(x) {
  const lineHeight = 1.35 * x.size;
  const expr = x.y.replace(/text_h/g, String(lineHeight)).replace(/\bh\b/g, String(OUTPUT.height));
  if (!/^[\d.+\-*/() ]+$/.test(expr)) throw new Error(`cannot place y=${x.y}`);
  return Function(`return (${expr});`)() + lineHeight;
}

/** `text` broken into lines of at most `width` characters (a longer word stands alone). */
function wrap(text, width) {
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** A picture beside a failure's figure: its box on the slide, left, the text centred in the column to its right. */
const PICTURE = { x: 200, y: 40, h: CAPTION_TOP - 80, textColumn: { x: 900, w: 940 } };

function failureSlide(d, { image } = {}) {
  if (image) {
    // The picture on the left, as tall as the space above the captions; the figure and its source in the right column.
    const cx = PICTURE.textColumn.x + PICTURE.textColumn.w / 2;
    const lines = wrap(figureOf(d), 20);
    const top = Math.round((SOURCE_Y - lines.length * 110) / 2) - 20;
    return {
      kind: 'text',
      image: { file: image, x: PICTURE.x, y: PICTURE.y, h: PICTURE.h },
      texts: [...lines.map((line, i) => t(line, 'bold', 84, COLORS.primary, `${cx}-text_w/2`, top + i * 110)), t(sourceOf(d), 'regular', 30, COLORS.muted, `${cx}-text_w/2`, SOURCE_Y)],
    };
  }
  // Wrapped to fit the frame at 84px (about 40px a character in Segoe UI bold), the lines centred as a block.
  const lines = wrap(figureOf(d), 36);
  const top = Math.round((SOURCE_Y - lines.length * 110) / 2) - 20;
  return {
    kind: 'text',
    texts: [...lines.map((line, i) => t(line, 'bold', 84, COLORS.primary, center, top + i * 110)), t(sourceOf(d), 'regular', 30, COLORS.muted, center, SOURCE_Y)],
  };
}

function quotesSlide(d) {
  const quotes = quotesOf(d);
  if (quotes.length < 2 || quotes.length > 3) throw new Error(`script.md: expected the second failure's two or three quotes, found ${quotes.length}`);
  // Centred as a block in the space above the source line, 150px apart.
  const top = Math.round((SOURCE_Y - (quotes.length - 1) * 150) / 2) - 40;
  return {
    kind: 'text',
    texts: [...quotes.map((q, i) => t(curly(q), 'italic', 50, COLORS.primary, center, top + i * 150)), t(sourceOf(d), 'regular', 30, COLORS.muted, center, SOURCE_Y)],
  };
}

/**
 * `names` are the directions each failure's name is read from: the second failure now opens on its terminals zoom-out
 * ("Many, many AI chat sessions."), not on the quotes slide's narration (bw-yrpj).
 */
function togetherSlide(failures, names = failures) {
  const lines = [figureOf(failures[0]), curly(quotesOf(failures[1])[0]), figureOf(failures[2])];
  return {
    kind: 'text',
    texts: failures.flatMap((f, i) => [
      t(failureName(names[i]), 'semibold', 38, COLORS.muted, center, 220 + i * 230),
      t(lines[i], 'bold', 56, COLORS.primary, center, 275 + i * 230),
    ]),
  };
}

/**
 * The five BASIS words in the order section 2's narration spells them ("We call them BASIS: Boundaries, Awareness,
 * State, Intent, and Steering."), refused unless their initials spell BASIS. Without the "BASIS:" label (the script
 * now reads "We think it's five things. Boundaries, ..."), the narration's last sentence is the list.
 */
function basisWords(narration) {
  const list = need(/BASIS: ([^.]+)\./.exec(narration) ?? /(?:^|\.\s+)([^.]+)\.\s*$/.exec(narration), `the BASIS words in "${narration}"`)[1];
  const words = list.split(/,\s*(?:and\s+)?/).map((w) => w.trim());
  if (words.map((w) => w[0]).join('') !== 'BASIS') throw new Error(`script.md: the BASIS words spell ${words.map((w) => w[0]).join('')}: ${list}`);
  return words;
}

/**
 * Section 2's BASIS build-up (draft 1.3): each letter and its word, `lit` of the five shown so far, in five columns as
 * the PILOT slide drew its practices. The film shows one variant per word as it is spoken (assemble.js).
 */
function basisSlide(words, lit = words.length) {
  const col = OUTPUT.width / 5;
  return {
    kind: 'text',
    words,
    texts: words.slice(0, lit).flatMap((w, i) => {
      const cx = Math.round(col * i + col / 2);
      return [t(w[0], 'bold', 220, COLORS.accent, `${cx}-text_w/2`, 220), t(w, 'regular', 44, COLORS.primary, `${cx}-text_w/2`, 520)];
    }),
  };
}

/** Section 2's BASIS slide: George's five-questions board (footage/basis-loop.html), drawn by a headless browser. */
const BASIS_LOOP_HTML = path.join(ROOT, 'docs', 'demos', 'explainer', 'footage', 'basis-loop.html');

/**
 * The BASIS board (George, 2026-10-29: his board 12 in BASIS order, unnumbered, no arrows, titled BASIS): a page, not
 * drawn here, so its type and boxes are his design's. Refused unless its pillars are the narration's, in its order.
 */
function basisLoopSlide(words, html = fs.readFileSync(BASIS_LOOP_HTML, 'utf8')) {
  const boxes = [...html.matchAll(/<div class="box[^"]*"[^>]*><span><b>([^<]+)<\/b>/g)].map((m) => m[1]);
  if (boxes.join() !== words.join()) throw new Error(`footage/basis-loop.html has the pillars ${boxes.join(', ')}; the narration names ${words.join(', ')}`);
  return { kind: 'html', from: BASIS_LOOP_HTML, words, texts: [] };
}

/** The BASIS strip along the top of the frame from section 3 on (draft 1.3), its height in pixels. */
const STRIP_HEIGHT = 72;

/**
 * The strip with letter `lit` of B, A, S, I, S lit (an index, a list of indices, or 'all'), its word beside the letters
 * (a list's words joined by " + "); drawn at the film's width, STRIP_HEIGHT high, laid over the top of the frame by the
 * assembly.
 */
function stripSlide(words, lit) {
  const lits = Array.isArray(lit) ? lit : [lit];
  const on = (i) => lit === 'all' || lits.includes(i);
  const x0 = OUTPUT.width / 2 - 2 * 64;
  return {
    kind: 'strip',
    texts: [
      ...words.map((w, i) => t(w[0], 'bold', 40, on(i) ? COLORS.accent : COLORS.outline, `${Math.round(x0 + i * 64)}-text_w/2`, 12)),
      ...(lit === 'all' ? [] : [t(lits.map((i) => words[i]).join(' + '), 'semibold', 28, COLORS.primary, Math.round(x0 + 4 * 64 + 56), 20)]),
    ],
  };
}

/**
 * The strips the film lays over sections 3 to 8: one per letter, all five lit, and Intent beside State (bw-yhez: the spec-driven
 * section is both, so its State beats light the first S beside the I).
 */
const STRIPS = [0, 1, 2, 3, 4, [3, 2], 'all'];
const stripId = (lit) => `strip-${Array.isArray(lit) ? lit.join('-') : lit}`;

/** The loop's spiral: centre, outer radius and turns, shared by the canvas and the labels placed around it. */
const SPIRAL = { cx: OUTPUT.width / 2, cy: 450, r0: 320, turns: 2.5 };
const radiusAt = (theta) => SPIRAL.r0 * (1 - theta / (2 * Math.PI * SPIRAL.turns));
/** A point on the spiral; theta 0 is the top, increasing clockwise (build at the right, use it at the bottom). */
function spiralPoint(theta) {
  const r = radiusAt(theta);
  return { x: SPIRAL.cx + r * Math.cos(theta - Math.PI / 2), y: SPIRAL.cy + r * Math.sin(theta - Math.PI / 2) };
}

function loopSlide(d) {
  const steps = need(/diagram: (.+?), narrowing/.exec(d.text), `the loop's steps in "${d.text}"`)[1].split(' \u2192 ').filter((s) => !s.startsWith('('));
  // The tag under "use it" ("the part after merge: next") left the script in draft 1.2; drawn only when it is there.
  const tag = /tag: "([^"]+)"/.exec(d.text)?.[1];
  if (steps.length !== 4) throw new Error(`script.md: expected the loop's four steps, found ${steps.join(' | ')}`);
  const [plan, build, use, add] = steps;
  const { cx, cy, r0 } = SPIRAL;
  return {
    kind: 'canvas',
    texts: [
      t(plan, 'semibold', 40, COLORS.primary, center, cy - r0 - 72),
      t(build, 'semibold', 40, COLORS.primary, Math.round(cx + radiusAt(Math.PI / 2) + 44), `${cy}-text_h/2`),
      t(use, 'semibold', 40, COLORS.primary, center, Math.round(cy + radiusAt(Math.PI) + 26)),
      ...(tag ? [t(tag, 'italic', 28, COLORS.muted, center, Math.round(cy + radiusAt(Math.PI) + 82))] : []),
      t(add, 'semibold', 40, COLORS.primary, `${Math.round(cx - radiusAt((3 * Math.PI) / 2) - 44)}-text_w`, `${cy}-text_h/2`),
    ],
  };
}

const rgb = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

/**
 * The loop's spiral as raw RGB24 at the film's size: an inward spiral from the top that narrows to a point, its stroke
 * thinning as it goes, with an arrowhead every quarter turn of the first two turns showing the direction of travel.
 */
function loopCanvas() {
  const { width, height } = OUTPUT;
  const cover = new Float32Array(width * height);
  const stamp = (x, y, r) => {
    for (let py = Math.floor(y - r - 1); py <= Math.ceil(y + r + 1); py++) {
      for (let px = Math.floor(x - r - 1); px <= Math.ceil(x + r + 1); px++) {
        const c = Math.max(0, Math.min(1, r + 0.5 - Math.hypot(px + 0.5 - x, py + 0.5 - y)));
        const o = py * width + px;
        if (c > cover[o]) cover[o] = c;
      }
    }
  };
  const triangle = (a, b, c) => {
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const xs = [a.x, b.x, c.x];
    const ys = [a.y, b.y, c.y];
    for (let py = Math.floor(Math.min(...ys)); py <= Math.ceil(Math.max(...ys)); py++) {
      for (let px = Math.floor(Math.min(...xs)); px <= Math.ceil(Math.max(...xs)); px++) {
        let n = 0;
        for (let s = 0; s < 16; s++) {
          const p = { x: px + ((s % 4) + 0.5) / 4, y: py + (Math.floor(s / 4) + 0.5) / 4 };
          const d1 = side(a, b, p);
          const d2 = side(b, c, p);
          const d3 = side(c, a, p);
          if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) n++;
        }
        const o = py * width + px;
        if (n / 16 > cover[o]) cover[o] = n / 16;
      }
    }
  };
  // Stops short of the centre: the last few degrees curl too tightly to read as a line; the dot is the point.
  const end = 2 * Math.PI * SPIRAL.turns * 0.94;
  const samples = 8000;
  for (let i = 0; i <= samples; i++) {
    const theta = (end * i) / samples;
    const p = spiralPoint(theta);
    stamp(p.x, p.y, 5.5 - 3.5 * (theta / end));
  }
  for (let q = 1; q < 8; q += 2) {
    const theta = (q * Math.PI) / 4;
    const p = spiralPoint(theta);
    const ahead = spiralPoint(theta + 0.01);
    const len = Math.hypot(ahead.x - p.x, ahead.y - p.y);
    const u = { x: (ahead.x - p.x) / len, y: (ahead.y - p.y) / len };
    const n = { x: -u.y, y: u.x };
    const s = 30 * (1 - theta / end);
    triangle(
      { x: p.x + u.x * s * 0.7, y: p.y + u.y * s * 0.7 },
      { x: p.x - u.x * s * 0.5 + n.x * s * 0.55, y: p.y - u.y * s * 0.5 + n.y * s * 0.55 },
      { x: p.x - u.x * s * 0.5 - n.x * s * 0.55, y: p.y - u.y * s * 0.5 - n.y * s * 0.55 },
    );
  }
  const centre = spiralPoint(end);
  stamp(centre.x, centre.y, 10);
  const bg = rgb(BACKGROUND);
  const fg = rgb(Number(COLORS.accent));
  const data = Buffer.alloc(width * height * 3);
  for (let o = 0; o < cover.length; o++) {
    for (let c = 0; c < 3; c++) data[o * 3 + c] = Math.round(bg[c] + (fg[c] - bg[c]) * cover[o]);
  }
  return data;
}

function titleSlide(script) {
  const card = need(/\*\*Title card:\*\* ([^.]+)\.[^"]*"([^"]+)"/.exec(script), 'the title card\'s name and line');
  return { kind: 'text', texts: [t(card[1], 'bold', 96, COLORS.primary, center, '(h/2)-130'), t(card[2], 'regular', 48, COLORS.secondary, center, '(h/2)+20')] };
}

/** Section 1's three failure directions, by their slides' ids: other section 1 slides sit among them. */
const FAILURES = ['failure-long-conversation', 'failure-many-windows', 'failure-dice-roll'];
const directionOf = (ctx, id) => ctx.directions[SLIDES.findIndex((s) => s.id === id)];
const failures = (ctx) => FAILURES.map((id) => directionOf(ctx, id));
/** The directions the three failures' names are read from: the many windows' name opens its terminals zoom-out's narration. */
const failureNames = (ctx) => FAILURES.map((id) => directionOf(ctx, id === 'failure-many-windows' ? 'terminals-zoom' : id));

/**
 * The dice roll's pictures beside its figure (George, 2026-10-28): the Mona Lisa, almost right but not quite; then, after
 * "roll again and hope", the reroll -- her face sideways this time. The second is a variant of the same slide.
 */
const DICE_IMAGE = path.join(ROOT, 'docs', 'demos', 'explainer', 'footage', 'not-quite-mona-lisa.png');
const DICE_REROLL = { id: 'failure-dice-roll-reroll', image: path.join(ROOT, 'docs', 'demos', 'explainer', 'footage', 'not-quite-mona-lisa-sideways.png') };

/** The slides slides.js draws, in film order, one per slide direction: its id, its section and how it is built. */
const SLIDES = [
  // Section 0 opens on the title card (the close's). The terminals' zoom out opens the second failure, before its quotes
  // slide (George, 2026-11-18): the assembly builds it from the terminals take itself (assemble.js zoomChain); this still is its poster.
  { id: 'opening-title', section: 0, build: (ctx) => titleSlide(ctx.script) },
  { id: 'failure-long-conversation', section: 1, build: (ctx, d) => failureSlide(d) },
  { id: 'terminals-zoom', section: 1, build: (ctx) => ({ kind: 'frame', from: path.join(ctx.chaos, 'recording.mp4'), at: FREEZE_AT }) },
  { id: 'failure-many-windows', section: 1, build: (ctx, d) => quotesSlide(d) },
  { id: 'failure-dice-roll', section: 1, build: (ctx, d) => failureSlide(d, { image: DICE_IMAGE }), variants: [DICE_REROLL] },
  { id: 'failures-together', section: 1, build: (ctx) => togetherSlide(failures(ctx), failureNames(ctx)) },
  // Draft 1.3's BASIS (section 2): the word built letter by letter as each pillar is named -- a variant per word so far,
  // the whole word the slide itself -- then the loop the pillars make.
  {
    id: 'basis',
    section: 2,
    build: (ctx, d) => basisSlide(basisWords(d.narration)),
    variants: [1, 2, 3, 4].map((lit) => ({ id: `basis-${lit}`, build: (ctx, d) => basisSlide(basisWords(d.narration), lit) })),
  },
  { id: 'basis-loop', section: 2, build: (ctx) => basisLoopSlide(basisWords(ctx.directions[SLIDES.findIndex((s) => s.id === 'basis')].narration)) },
  { id: 'the-loop', section: 8, build: (ctx, d) => loopSlide(d) },
  { id: 'title-card', section: 9, build: (ctx) => titleSlide(ctx.script) },
];

/**
 * The film's slides from the script's text: one per slide direction, each `{ id, section, file, direction, kind,
 * ... }` -- `kind` 'text' (texts and boxes drawn on the film's background), 'canvas' (texts drawn over loopCanvas) or
 * 'frame' (a still from the chaos take). Refuses a script whose slide directions no longer match SLIDES.
 */
function planSlides(script, { chaos = CHAOS_DIR } = {}) {
  const directions = slideDirections(script);
  const sections = (xs) => xs.map((x) => x.section).join(', ');
  if (directions.length !== SLIDES.length || sections(directions) !== sections(SLIDES)) {
    throw new Error(`script.md has slide directions in sections [${sections(directions)}]; slides.js plans [${sections(SLIDES)}]`);
  }
  const ctx = { script, directions, chaos };
  const slides = SLIDES.flatMap((s, i) => {
    const slide = {
      id: s.id,
      section: s.section,
      file: `${String(i + 1).padStart(2, '0')}-${s.id}.png`,
      direction: directions[i].text,
      texts: [],
      boxes: [],
      ...s.build(ctx, directions[i]),
    };
    // A variant is the same slide with another picture, or built another way: no direction of its own, drawn beside
    // its slide's file.
    const variants = (s.variants ?? []).map((v) => ({
      ...slide,
      ...(v.build ? v.build(ctx, directions[i]) : { image: { ...slide.image, file: v.image } }),
      id: v.id,
      file: `${String(i + 1).padStart(2, '0')}-${v.id}.png`,
      variantOf: s.id,
    }));
    return [slide, ...variants];
  });
  // The BASIS strips belong to no direction: the assembly lays them over sections 3 to 8 (assemble.js STRIP_OF).
  const words = basisWords(directions[SLIDES.findIndex((s) => s.id === 'basis')].narration);
  const strips = STRIPS.map((lit) => ({ id: stripId(lit), section: null, file: `${stripId(lit)}.png`, direction: null, texts: [], boxes: [], strip: true, ...stripSlide(words, lit) }));
  return [...slides, ...strips];
}

/** Every line of text a slide draws, one per line. */
const slideText = (slide) => slide.texts.map((x) => x.text).join('\n');

// --- Drawing ------------------------------------------------------------------------------------------------------

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

function drawFilters(slide, textFiles, fonts) {
  return [
    ...slide.boxes.map((b) => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=${b.color}:t=${b.t}`),
    ...slide.texts.map((x, i) => `drawtext=fontfile=${filterPath(fonts[x.font])}:textfile=${filterPath(textFiles[i])}:expansion=none:fontsize=${x.size}:fontcolor=${x.color}:x=${x.x}:y=${x.y}`),
  ].join(',');
}

/**
 * ffmpeg's arguments for a 'text' slide: the film's background, its picture if it has one (scaled to its box's height,
 * placed at its corner), its boxes, then each line from its text file.
 */
function textArgs({ slide, textFiles, fonts, output }) {
  const { width, height } = OUTPUT;
  const bg = ['-f', 'lavfi', '-i', `color=c=${hex(BACKGROUND)}:s=${width}x${height}`];
  if (!slide.image) return ['-y', '-loglevel', 'error', ...bg, '-vf', `${drawFilters(slide, textFiles, fonts)},format=rgb24`, '-frames:v', '1', output];
  const { file, x, y, h } = slide.image;
  return [
    '-y', '-loglevel', 'error', ...bg, '-i', file,
    '-filter_complex', `[1:v]scale=-2:${h}[pic];[0:v][pic]overlay=${x}:${y},${drawFilters(slide, textFiles, fonts)},format=rgb24`,
    '-frames:v', '1', output,
  ];
}

/** ffmpeg's arguments for a 'strip': its texts on a panel-coloured band at the film's width, STRIP_HEIGHT high. */
function stripArgs({ slide, textFiles, fonts, output }) {
  return ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${COLORS.panel}:s=${OUTPUT.width}x${STRIP_HEIGHT}`, '-vf', `${drawFilters(slide, textFiles, fonts)},format=rgb24`, '-frames:v', '1', output];
}

/** ffmpeg's arguments for a 'canvas' slide: loopCanvas on stdin as raw RGB24, its texts drawn over it. */
function canvasArgs({ slide, textFiles, fonts, output }) {
  const { width, height } = OUTPUT;
  return ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', '-', '-vf', `${drawFilters(slide, textFiles, fonts)},format=rgb24`, '-frames:v', '1', output];
}

/**
 * ffmpeg's filter fitting a take's frame above the caption band, centred across, on the slides' background: the
 * freeze here, and the two seconds of the chaos take that lead into it in the assembly (assemble.js), so they match.
 */
function aboveCaptions() {
  const { width, height } = OUTPUT;
  return `scale=${width}:${CAPTION_TOP}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:0:color=${hex(BACKGROUND)}`;
}

/** ffmpeg's arguments for a 'frame' slide: the take's frame at `at` seconds, fitted above the caption band. */
function frameArgs({ slide, output }) {
  return ['-y', '-loglevel', 'error', '-ss', String(slide.at), '-i', slide.from, '-vf', aboveCaptions(), '-frames:v', '1', output];
}

/** A Chromium to screenshot an 'html' slide with: Edge (every Windows has it), else Chrome. */
function findBrowser() {
  const candidates = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
  const hit = candidates.find((c) => fs.existsSync(c));
  if (!hit) throw new Error(`the BASIS slide is a page drawn by Edge or Chrome; found neither at ${candidates.join(', ')}`);
  return hit;
}

/** The browser's arguments for an 'html' slide: its page screenshotted headless at the film's size. */
function htmlArgs({ slide, output }) {
  const { width, height } = OUTPUT;
  const url = `file:///${slide.from.replace(/\\/g, '/')}`;
  return ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${width},${height}`, '--virtual-time-budget=5000', `--screenshot=${output}`, url];
}

function slideFonts() {
  const fonts = { regular: 'C:/Windows/Fonts/segoeui.ttf', bold: 'C:/Windows/Fonts/segoeuib.ttf', semibold: 'C:/Windows/Fonts/seguisb.ttf', italic: 'C:/Windows/Fonts/segoeuii.ttf' };
  const missing = Object.values(fonts).filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`the slides are drawn with Segoe UI (Windows); missing ${missing.join(', ')}`);
  return fonts;
}

/** Draws every slide of `plan` into `out`, plus slides.json; returns the files written. */
function render(plan, out) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot draw the slides`);
  const fonts = slideFonts();
  fs.mkdirSync(out, { recursive: true });
  const tmp = tempWorkspace('bw-explainer-slides-');
  try {
    for (const slide of plan) {
      const output = path.join(out, slide.file);
      const textFiles = slide.texts.map((x, i) => {
        const f = path.join(tmp, `${slide.id}-${i}.txt`);
        fs.writeFileSync(f, x.text);
        return f;
      });
      if (slide.kind === 'frame') {
        if (!fs.existsSync(slide.from)) throw new Error(`no terminal-chaos take at ${slide.from} (npm run demo:terminal-chaos -- --record, or --chaos <dir>)`);
        execFileSync(ffmpeg, frameArgs({ slide, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } else if (slide.kind === 'html') {
        execFileSync(findBrowser(), htmlArgs({ slide, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        if (!fs.existsSync(output)) throw new Error(`the browser wrote no screenshot of ${slide.from}`);
      } else if (slide.kind === 'strip') {
        execFileSync(ffmpeg, stripArgs({ slide, textFiles, fonts, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } else if (slide.kind === 'canvas') {
        execFileSync(ffmpeg, canvasArgs({ slide, textFiles, fonts, output }), { input: loopCanvas(), windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
      } else {
        execFileSync(ffmpeg, textArgs({ slide, textFiles, fonts, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      }
    }
  } finally {
    removeTempWorkspace(tmp);
  }
  const manifest = plan.map(({ id, section, file, kind, direction, variantOf }) => ({ id, section, file, kind, direction, ...(variantOf ? { variantOf } : {}), text: slideText(plan.find((s) => s.id === id)) }));
  fs.writeFileSync(path.join(out, 'slides.json'), `${JSON.stringify({ size: OUTPUT, slides: manifest }, null, 2)}\n`);
  return [...plan.map((s) => path.join(out, s.file)), path.join(out, 'slides.json')];
}

function parseArgs(argv) {
  const a = { out: OUT_DIR, chaos: CHAOS_DIR };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--chaos') a.chaos = path.resolve(argv[++i]);
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--chaos <dir>]`);
  }
  return a;
}

function main(argv) {
  const args = parseArgs(argv);
  const plan = planSlides(fs.readFileSync(SCRIPT, 'utf8'), { chaos: args.chaos });
  for (const f of render(plan, args.out)) console.log(`explainer slides: wrote ${path.relative(ROOT, f)}`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error('explainer slides failed:', err);
    process.exit(1);
  }
}

module.exports = { SCRIPT, OUTPUT, FREEZE_AT, CAPTION_TOP, STRIP_HEIGHT, STRIPS, stripId, stripArgs, BASIS_LOOP_HTML, basisLoopSlide, htmlArgs, textBottom, aboveCaptions, SLIDES, slideDirections, planSlides, slideText, textArgs, canvasArgs, frameArgs, loopCanvas, wrap, parseArgs, render, main };
