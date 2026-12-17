#!/usr/bin/env node
'use strict';

/*
 * The explainer film's slides (bw-zdzd.3): one PNG per **slide** direction in docs/demos/explainer/script.md, at the
 * film's 1920x1080 -- the title card, section 1's three failure slides (the first with its figures as captions over
 * its footage), section 2's three failures together and the five things built a word at a time, section 5's gates
 * flow diagram, and the close's title card; plus the strips of the five words laid over sections 3 to 9. The script is
 * the source of truth for wording: every figure, quote, source line and label that the
 * script spells out is read from it here (planSlides), so a reworded script changes the slide rather than drifting
 * from it, and a new slide direction with no slide planned for it is an error, not a gap.
 *
 *   npm run demo:explainer-slides -- [--out <dir>] [--chaos <dir>]
 *
 * Writes <out>/<nn>-<id>.png and <out>/slides.json (the plan the film's assembly, bw-zdzd.7, reads), <out> defaulting
 * to docs/demos/explainer/slides/. Text is drawn the way Dale's slide and title card are (scripts/demo/dale/
 * assemble.js, scripts/demo/shared/terminal-chaos.js): ffmpeg drawtext in Segoe UI, each line from its own text file
 * so nothing needs filter escaping, plus `expansion=none` so a figure's "%" is not read as a drawtext function. A
 * caption is drawn on a transparent frame, for the assembly to lay over footage. The gates diagram is the committed
 * svg, fitted into a page at the film's size and screenshotted by a headless browser.
 *
 * The terminals' poster is a still from the shared terminal-chaos take (bw-jfdv, .beads/bw-media/bw-jfdv/recording.mp4
 * unless --chaos names another take folder), read only.
 */

const fs = require('node:fs');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const { THEME } = require('./frame.js');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'docs', 'demos', 'explainer', 'script.md');
const OUT_DIR = path.join(ROOT, 'docs', 'demos', 'explainer', 'slides');
// bw-jfdv's take is demo evidence, so it lives in .beads/bw-media/ in the main checkout, not in the tree (bw-vbsy.5).
// Resolved by path (a bead worktree is <main>/.beads/worktrees/<id>), so loading this file spawns nothing.
const MAIN_CHECKOUT = (() => {
  const parts = ROOT.split(path.sep);
  const at = parts.lastIndexOf('worktrees');
  return at > 1 && parts[at - 1] === '.beads' ? parts.slice(0, at - 1).join(path.sep) : ROOT;
})();
const CHAOS_DIR = path.join(MAIN_CHECKOUT, '.beads', 'bw-media', 'bw-jfdv');
/** The film's frame (scripts/demo/dale/assemble.js OUTPUT). */
const OUTPUT = { width: 1920, height: 1080 };
/** Seconds into the chaos take for section 0's freeze: all four sessions settled, the question pane waiting. */
const FREEZE_AT = 15;
/**
 * Where the film's burned-in captions begin (assemble.js captionTop, bw-zdzd.7): nothing on a slide reaches below
 * this, so a caption never lands on a slide's own text. The freeze frame is fitted above it too.
 */
const CAPTION_TOP = 840;

// Drawn from VS Code Dark Modern's own palette (frame.js THEME, bw-zdrm), not flat black, so the slides belong to the product the takes show.
const BACKGROUND = Number(THEME.background);
const COLORS = { primary: THEME.textBright, secondary: THEME.text, muted: THEME.muted, accent: THEME.accentText, panel: THEME.raised, outline: THEME.dim };
const hex = (n) => `0x${n.toString(16).padStart(6, '0')}`;
/**
 * The designed frame every full slide gets under its text (textArgs): a Dark Modern focus-blue rule along the top and a
 * border-grey hairline above the caption band, like the edges of VS Code's own panels. Boxes only, so no slide's layout moves.
 */
const FRAME_BOXES = [
  { x: 0, y: 0, w: OUTPUT.width, h: 6, color: THEME.accent, t: 'fill' },
  { x: 0, y: CAPTION_TOP + 4, w: OUTPUT.width, h: 2, color: THEME.border, t: 'fill' },
];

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

/**
 * A failure slide's figure: the last quoted text before its **slide** mark (a direction can name other things in quotes
 * first, as the long conversation names its "make the tests pass" footage).
 */
const figureOf = (d) => need([...d.text.slice(0, d.text.indexOf('**slide**')).matchAll(/"([^"]+)"/g)].at(-1), `a quoted figure in "${d.text}"`)[1];
/** The figures captioned over a direction's footage: each `"caption" on "the words it lands on"`, in order. */
const captionsOf = (d) => [...d.text.matchAll(/"([^"]+)" on "([^"]+)"/g)].map((m) => ({ text: m[1], on: m[2] }));
/** A direction's source line: the last sentence before its **slide** mark. */
const sourceOf = (d) => need(/(?:"\s*|\.\s+)([^."]+?)\.\s*\*\*slide\*\*/.exec(d.text), `a source line in "${d.text}"`)[1];
/**
 * The failure's name from its narration's opener: "The first is the long conversation." (bold or not), or, as the
 * script now reads, the opening phrase itself: "The long conversation - A study ...", "Many, many AI chat
 * sessions. One terminal. ..." (the zoom-out's narration; see failureNames).
 */
function failureName(d) {
  const named = /(?:\*\*)?The (?:first|second|third) is ([^.]+)\.(?:\*\*)?/.exec(d.narration);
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
 * The lighter surface the sparse text slides sit on (bw-krqn): a panel inset 30-40px from the picture area (the frame
 * above the caption band), so no more than a quarter of that area is bare background. It stays above CAPTION_TOP like
 * every box.
 */
const PANEL = { x: 40, y: 30, w: OUTPUT.width - 80, h: CAPTION_TOP - 60 };
const panelBox = () => ({ ...PANEL, color: THEME.panel, t: 'fill' });
/** The y that centres a block `blockHeight` tall in the panel. */
const centredTop = (blockHeight) => Math.round(PANEL.y + (PANEL.h - blockHeight) / 2);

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

/**
 * The long conversation's figures, laid over its footage on a transparent frame: stacked in the empty right side of the
 * console (its text runs down the left), the source under them. The whole panel is the slide; each figure is a variant
 * the assembly fades in on its words (`on`), the source with the first.
 */
const FIGURES_X = center;
function figureTexts(d) {
  const [slower, faster] = need(captionsOf(d).length === 2 && captionsOf(d), `two "figure" on "words" captions in "${d.text}"`);
  return [
    { ...t(slower.text, 'bold', 110, COLORS.primary, FIGURES_X, 250), on: slower.on },
    { ...t(faster.text, 'bold', 92, COLORS.primary, FIGURES_X, 420), on: faster.on },
    t(sourceOf(d), 'regular', 40, COLORS.muted, FIGURES_X, 580),
  ];
}
const plain = ({ on, ...x }) => x;
/**
 * The long conversation's slide (bw-zdrm): the chat goes away as the study is named and this takes over the whole screen, on the
 * lighter surface; the figures then fade in over it, centred, as they are spoken (they used to share the screen with the console).
 */
const figuresPanel = () => ({ kind: 'text', boxes: [panelBox()], texts: [] });
function figureCaption(d, at) {
  const [slower, faster, source] = figureTexts(d);
  const shown = at === 0 ? [slower, source] : [faster];
  return { kind: 'caption', on: shown[0].on, boxes: [], texts: shown.map(plain) };
}

/** The quotes' size, and their pitch: the longest quote still fits the panel's width (bw-krqn). */
const QUOTE = { size: 64, pitch: 230 };
/** Where the second failure's quotes sit: centred as a block in the panel above the source line. */
function quoteTexts(d) {
  const quotes = quotesOf(d);
  if (quotes.length < 2 || quotes.length > 3) throw new Error(`script.md: expected the second failure's two or three quotes, found ${quotes.length}`);
  const top = Math.round(PANEL.y + (SOURCE_Y - 40 - PANEL.y - ((quotes.length - 1) * QUOTE.pitch + 1.35 * QUOTE.size)) / 2);
  return quotes.map((q, i) => ({ ...t(curly(q), 'italic', QUOTE.size, COLORS.primary, center, top + i * QUOTE.pitch), on: q.quote.split(' ').slice(0, 3).join(' ') }));
}
/** The second failure opens on the lighter surface, empty; each quote is a variant the assembly fades in on its words, the source with the first. */
function quoteCaption(d, i) {
  const q = quoteTexts(d)[i];
  return { kind: 'caption', on: q.on, boxes: [], texts: [plain(q), ...(i === 0 ? [t(sourceOf(d), 'regular', 40, COLORS.muted, center, SOURCE_Y)] : [])] };
}

/**
 * `names` are the directions each failure's name is read from: the second failure now opens on its terminals zoom-out
 * ("Many, many AI chat sessions."), not on the quotes slide's narration (bw-yrpj).
 */
function togetherSlide(failures, names = failures) {
  const lines = [figureOf(failures[0]), curly(quotesOf(failures[1])[0]), figureOf(failures[2])];
  // 66px is the largest the longest line ("Worked 19% slower, but ...") sets on one line inside the panel.
  const pitch = 250;
  const top = centredTop(2 * pitch + 1.35 * 66 + 75);
  return {
    kind: 'text',
    boxes: [panelBox()],
    texts: failures.flatMap((f, i) => [
      t(failureName(names[i]), 'semibold', 52, COLORS.muted, center, top + i * pitch),
      t(lines[i], 'bold', 66, COLORS.primary, center, top + 75 + i * pitch),
    ]),
  };
}

/**
 * The question section 2 asks ("what should the IDE do, so that you don't have to?"), on screen over the five things' stage from
 * the moment the three failures give way to it (bw-zdrm): before, only the five areas were there, with no sign of what they answer.
 */
const FIVE_QUESTION = "What should the IDE do, so that you don't have to?";

/** The five things, in the order the film visits them (and section 2's narration names them). */
const FIVE = ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering'];

/**
 * The five words as section 2's narration names them ("Our answer is five things. Intent, State, Boundaries, Awareness,
 * and Steering."), refused unless they are the five, in the film's order.
 */
function fiveWords(narration) {
  const list = need(/five things\.\s+([^.]+)\./.exec(narration), `the five things in "${narration}"`)[1];
  const words = list.split(/,\s*(?:and\s+)?/).map((w) => w.trim());
  if (words.join() !== FIVE.join()) throw new Error(`script.md: the five things are named ${words.join(', ')}, not ${FIVE.join(', ')}`);
  return words;
}

/**
 * Section 2's build-up: the first `lit` of the five words, in five columns. The film shows one variant per word as it is
 * spoken (assemble.js).
 */
function fiveSlide(words, lit = words.length) {
  // One word to a row, centred in the panel, so the words fill the frame's height instead of a thin row across its middle (bw-krqn).
  const [size, pitch] = [80, 120];
  // The glyphs sit high in their line box, so the block is nudged down to look centred; the question is the panel's heading
  // above the block (bw-zdrm), so the block sits a little lower than centred to leave it room.
  const top = centredTop((words.length - 1) * pitch + 1.35 * size) + 50;
  // The words not yet spoken stay on the stage, dimmed (bw-znuy): an empty stage was a blank screen for 9 s while the three
  // failures' common thread was narrated. A dimmed word is `dim`: drawn, but no text the viewer has to read (slideText).
  return {
    kind: 'text',
    words,
    boxes: [panelBox()],
    texts: [
      t(FIVE_QUESTION, 'semibold', 48, COLORS.secondary, center, PANEL.y + 40),
      ...words.map((w, i) => ({ ...t(w, 'bold', size, i < lit ? COLORS.accent : COLORS.outline, center, top + i * pitch), ...(i < lit ? {} : { dim: true }) })),
    ],
  };
}

/** The strip along the top of the frame from section 3 on, its height in pixels. */
const { STRIP_HEIGHT } = require('./frame.js');

/**
 * The strip of the five words, `lit` of them in the accent colour (an index, a list of indices, or 'all'), the rest
 * dimmed; drawn at the film's width, STRIP_HEIGHT high, laid over the top of the frame by the assembly.
 */
function stripSlide(words, lit) {
  const lits = Array.isArray(lit) ? lit : [lit];
  const on = (i) => lit === 'all' || lits.includes(i);
  const slot = 260;
  const x0 = OUTPUT.width / 2 - 2 * slot;
  return { kind: 'strip', texts: words.map((w, i) => t(w, 'semibold', 30, on(i) ? COLORS.accent : COLORS.outline, `${Math.round(x0 + i * slot)}-text_w/2`, 17)) };
}

/** The strips the film lays over sections 3 to 9: one per word, Intent beside State (section 3's State beats), and all five. */
const STRIPS = [0, 1, 2, 3, 4, [0, 1], 'all'];
const stripId = (lit) => `strip-${Array.isArray(lit) ? lit.join('-') : lit}`;

/** Section 5's gates flow diagram, committed beside the slides (from the gates design v2 source). */
const GATES_SVG = path.join(ROOT, 'docs', 'demos', 'explainer', 'slides', 'gates-flow.svg');
/** The Merge gate's dot in the diagram's own coordinates (gates-flow.svg: the user's gate on the bead branch). */
const MERGE_GATE = { cx: 590, cy: 110 };
/** The diagram's size: its viewBox (gates-flow.svg), which svgPage fits above the captions. */
const DIAGRAM = { width: 900, height: 340 };

/** The dots the corner marker can light, in the diagram's own coordinates: Verify (build and tests rerun) and the Merge gate. */
const MARKER_DOTS = { verify: { cx: 490, cy: 110, r: 18 }, merge: { cx: MERGE_GATE.cx, cy: MERGE_GATE.cy, r: 19 } };
/**
 * The marker's picture of the diagram (bw-uzuy): the branch and main lines with their gates and names, cropped of the
 * phase bands and the grey descriptions, so its names are readable at the size of a corner (about 14 px at 1080p).
 */
const MARKER = { viewBox: [0, 46, DIAGRAM.width, 232], width: 640, margin: 24, gap: 16, pad: 12, hidden: [80, 190, 290, 780, 865] };

/**
 * The corner marker as a transparent page, laid over the footage: the diagram on a dark panel in the top right, under the
 * strip, with a ring round the `lit` dot.
 */
function markerPage(svg, { lit }) {
  const dot = MARKER_DOTS[lit];
  if (!dot) throw new Error(`the marker lights "${lit}"; it knows ${Object.keys(MARKER_DOTS).join(', ')}`);
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<metadata>[\s\S]*?<\/metadata>/, '');
  const [, vy, vw, vh] = MARKER.viewBox;
  const w = MARKER.width;
  const h = Math.round((w * vh) / vw);
  const x = OUTPUT.width - MARKER.margin - w;
  const y = STRIP_HEIGHT + MARKER.gap;
  const ring = `<circle data-lit="${lit}" cx="${dot.cx}" cy="${dot.cy}" r="${dot.r}" fill="none" stroke="#e5c07b" stroke-width="4"/>`;
  // Names only, bigger, and the lit dot's in the ring's colour; the names that would collide at this size (the gates on
  // main before the branch and after the merge queue) are left to the full diagram.
  const bigger = `<style>.name{font-size:20px}.desc,.bandtx,.band1,.band2{display:none}${MARKER.hidden.map((x) => `.name[x="${x}"]`).join(',')}{display:none}.name[x="${dot.cx}"]{fill:#e5c07b}</style>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OUTPUT.width}" height="${OUTPUT.height}">` +
    `<rect x="${x - MARKER.pad}" y="${y - MARKER.pad}" width="${w + 2 * MARKER.pad}" height="${h + 2 * MARKER.pad}" rx="10" fill="${hex(BACKGROUND).replace('0x', '#')}" fill-opacity="0.94" stroke="#3a3f47"/>` +
    `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${MARKER.viewBox.join(' ')}">${inner}${bigger}${ring}</svg></svg>`;
}

/**
 * The diagram as a page the browser screenshots: the film's frame on the slides' background, the svg fitted above the
 * captions and centred, and with `lit: 'merge'` a ring round the Merge gate. With `corner`, the marker instead
 * (markerPage): transparent, small, in the top right, `lit` 'verify' or 'merge'.
 */
function svgPage(svg, { lit, corner } = {}) {
  if (corner) return markerPage(svg, { lit });
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<metadata>[\s\S]*?<\/metadata>/, '');
  const { width: vw, height: vh } = DIAGRAM;
  const scale = Math.min((OUTPUT.width - 160) / vw, (CAPTION_TOP - 80) / vh);
  const [w, h] = [Math.round(vw * scale), Math.round(vh * scale)];
  const [x, y] = [Math.round((OUTPUT.width - w) / 2), Math.round((CAPTION_TOP - h) / 2)];
  const ring = lit === 'merge' ? `<circle data-lit="merge" cx="${MERGE_GATE.cx}" cy="${MERGE_GATE.cy}" r="19" fill="none" stroke="#e5c07b" stroke-width="4"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OUTPUT.width}" height="${OUTPUT.height}"><rect width="100%" height="100%" fill="${hex(BACKGROUND).replace('0x', '#')}"/>` +
    `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${vw} ${vh}">${inner}${ring}</svg></svg>`;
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

/**
 * The close answers the three failures (bw-jptz), on transparent frames laid over the blank slide as the narration says
 * them: each failure's name, left, on its phrase ("fast to start", "slow to finish", "hard to improve"); the words that
 * answer it, right, beside it -- Intent, Boundaries and Awareness together on "keeping your agents focused", Steering on
 * "keeping you in control". The mapping is script.md's "How the five answer the three failures".
 */
const CLOSE_FAILURE_ON = ['fast to start', 'slow to finish', 'hard to improve'];
// All five habits, one per row at an even pitch (bw-abkd); the failures take every other row (0, 2, 4), so each sits
// beside the habit it answers and, for the three habits that answer the chat windows (State, Boundaries, Awareness),
// beside the middle one: Intent / the long conversation, State + Boundaries + Awareness / the chat windows, Steering / the dice roll.
// All five appear together on the first phrase (bw-zdrm): Steering used to wait for "keeping you in control", so the fifth row was
// empty for the whole of the other phrase.
const CLOSE_ANSWERS = [
  { id: 'close-answers', on: 'keeping your agents focused', habits: [[0, 'Intent'], [1, 'State'], [2, 'Boundaries'], [3, 'Awareness'], [4, 'Steering']] },
];
const CLOSE_NAME_X = '560-text_w/2';
const CLOSE_ANSWER_X = '1440-text_w/2';
/** The pitch between habit rows; a failure's row is twice it, so the failures' gaps are even too. */
const CLOSE_PITCH = 100;
const CLOSE_ROW_CENTRE = (row) => 308 + row * CLOSE_PITCH;
const closeFailureCaption = (ctx, i) => ({ kind: 'caption', on: CLOSE_FAILURE_ON[i], texts: [t(failureName(failureNames(ctx)[i]), 'bold', 56, COLORS.primary, CLOSE_NAME_X, CLOSE_ROW_CENTRE(i * 2) - 38)] });
const closeAnswerCaption = (a) => ({
  kind: 'caption',
  on: a.on,
  texts: a.habits.map(([row, w]) => t(w, 'bold', 56, COLORS.accent, CLOSE_ANSWER_X, CLOSE_ROW_CENTRE(row) - 38)),
});

/** The slides slides.js draws, in film order, one per slide direction: its id, its section and how it is built. */
const SLIDES = [
  // Section 0 opens on the title card (the close's). The terminals' zoom out opens the second failure, before its quotes
  // slide (George, 2026-11-18): the assembly builds it from the terminals take itself (assemble.js zoomChain); this still is its poster.
  { id: 'opening-title', section: 0, build: (ctx) => titleSlide(ctx.script) },
  // The long conversation's footage plays with its figures fading in over the console's empty right side as they are
  // spoken (the panel itself, a caption, is the still of the whole).
  {
    id: 'failure-long-conversation',
    section: 1,
    build: (ctx, d) => figuresPanel(d),
    variants: [{ id: 'figure-slower', at: 0 }, { id: 'figure-faster', at: 1 }].map((v) => ({ id: v.id, build: (ctx, d) => figureCaption(d, v.at) })),
  },
  { id: 'terminals-zoom', section: 1, build: (ctx) => ({ kind: 'frame', from: path.join(ctx.chaos, 'recording.mp4'), at: FREEZE_AT }) },
  // Blank, then each quote fading in as it is spoken.
  {
    id: 'failure-many-windows',
    section: 1,
    build: () => ({ kind: 'text', texts: [], boxes: [panelBox()] }),
    variants: [0, 1].map((i) => ({ id: `failure-many-windows-${i + 1}`, build: (ctx, d) => quoteCaption(d, i) })),
  },
  // The dice roll; its reroll; and its figure and source alone, transparent, faded out as the film pushes in on her face.
  {
    id: 'failure-dice-roll',
    section: 1,
    build: (ctx, d) => failureSlide(d, { image: DICE_IMAGE }),
    variants: [DICE_REROLL, { id: 'failure-dice-roll-text', build: (ctx, d) => ({ kind: 'caption', image: undefined, texts: failureSlide(d, { image: DICE_IMAGE }).texts }) }],
  },
  // Section 2 opens on the three failures together, then builds the five words one at a time as each is named -- a
  // variant per word so far, all five the slide itself.
  {
    id: 'five-things',
    section: 2,
    build: (ctx, d) => fiveSlide(fiveWords(d.narration)),
    variants: [
      { id: 'failures-together', build: (ctx) => ({ ...togetherSlide(failures(ctx), failureNames(ctx)), words: undefined }) },
      // five-0: the empty stage the three failures crossfade into before the answer is spoken.
      ...[0, 1, 2, 3, 4].map((lit) => ({ id: `five-${lit}`, build: (ctx, d) => fiveSlide(fiveWords(d.narration), lit) })),
    ],
  },
  // Section 5's gates flow diagram, shown from "its own branch"; the variant rings the Merge gate.
  // Its variants for the Steering beats are the small corner markers (bw-uzuy), a transparent copy with the Verify dot or the
  // Merge gate lit, laid over the verify timelapse and the decision screen (assemble.js `marker`).
  {
    id: 'gates-flow',
    section: 5,
    build: () => ({ kind: 'svg', from: GATES_SVG }),
    variants: [
      { id: 'gates-flow-merge', build: () => ({ kind: 'svg', from: GATES_SVG, lit: 'merge' }) },
      ...['verify', 'merge'].map((lit) => ({ id: `gates-marker-${lit}`, build: () => ({ kind: 'svg', from: GATES_SVG, lit, corner: true }) })),
    ],
  },
  // The close plays over a blank slide, the three failures and the words that answer them fading in on it as they are
  // spoken, the title card fading in on its last line.
  {
    id: 'title-card',
    section: 9,
    build: (ctx) => titleSlide(ctx.script),
    variants: [
      { id: 'title-blank', build: () => ({ kind: 'text', texts: [] }) },
      ...CLOSE_FAILURE_ON.map((_, i) => ({ id: `close-failure-${i + 1}`, build: (ctx) => closeFailureCaption(ctx, i) })),
      ...CLOSE_ANSWERS.map((a) => ({ id: a.id, build: () => closeAnswerCaption(a) })),
    ],
  },
];

/**
 * The film's slides from the script's text: one per slide direction, each `{ id, section, file, direction, kind,
 * ... }` -- `kind` 'text' (texts and boxes drawn on the film's background), 'caption' (the same on a transparent frame),
 * 'svg' (the gates diagram), 'strip' or 'frame' (a still from the chaos take). Refuses a script whose slide directions no longer match SLIDES.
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
  // The strips belong to no direction: the assembly lays them over sections 3 to 9 (assemble.js STRIP_OF).
  const words = fiveWords(directions[SLIDES.findIndex((s) => s.id === 'five-things')].narration);
  const strips = STRIPS.map((lit) => ({ id: stripId(lit), section: null, file: `${stripId(lit)}.png`, direction: null, texts: [], boxes: [], strip: true, ...stripSlide(words, lit) }));
  return [...slides, ...strips];
}

/** Every line of text a slide draws, one per line. */
const slideText = (slide) => slide.texts.filter((x) => !x.dim).map((x) => x.text).join('\n');

// --- Drawing ------------------------------------------------------------------------------------------------------

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

function drawFilters(slide, textFiles, fonts) {
  return [
    ...slide.boxes.map((b) => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=${b.color}:t=${b.t}${b.replace ? ':replace=1' : ''}`),
    ...slide.texts.map((x, i) => `drawtext=fontfile=${filterPath(fonts[x.font])}:textfile=${filterPath(textFiles[i])}:expansion=none:fontsize=${x.size}:fontcolor=${x.color}:x=${x.x}:y=${x.y}`),
    // A blank slide draws nothing: the filter after it still needs something before it.
  ].join(',') || 'null';
}

/**
 * ffmpeg's arguments for a 'text' slide: the film's background, its picture if it has one (scaled to its box's height,
 * placed at its corner), its boxes, then each line from its text file.
 */
function textArgs({ slide: planned, textFiles, fonts, output }) {
  const { width, height } = OUTPUT;
  const slide = { ...planned, boxes: [...FRAME_BOXES, ...planned.boxes] };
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

/** ffmpeg's arguments for a 'caption': its band and text on a transparent frame, kept transparent in the PNG. */
function captionArgs({ slide, textFiles, fonts, output }) {
  const { width, height } = OUTPUT;
  return ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black@0.0:s=${width}x${height},format=rgba`, '-vf', `${drawFilters(slide, textFiles, fonts)},format=rgba`, '-frames:v', '1', output];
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
  if (!hit) throw new Error(`the gates diagram is drawn by Edge or Chrome; found neither at ${candidates.join(', ')}`);
  return hit;
}

/**
 * The browser's arguments for a page screenshotted headless at the film's size. `profile` is a throwaway profile folder:
 * without one, a browser the user already has open takes the request over and the headless run exits having written
 * nothing.
 */
function htmlArgs({ slide, output, profile }) {
  const { width, height } = OUTPUT;
  const url = `file:///${slide.from.replace(/\\/g, '/')}`;
  // A corner marker is laid over footage, so its screenshot keeps the page's transparency.
  return ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', ...(slide.corner ? ['--default-background-color=00000000'] : []), ...(profile ? [`--user-data-dir=${profile}`] : []), `--window-size=${width},${height}`, '--virtual-time-budget=5000', `--screenshot=${output}`, url];
}

function slideFonts() {
  const fonts = { regular: 'C:/Windows/Fonts/segoeui.ttf', bold: 'C:/Windows/Fonts/segoeuib.ttf', semibold: 'C:/Windows/Fonts/seguisb.ttf', italic: 'C:/Windows/Fonts/segoeuii.ttf' };
  const missing = Object.values(fonts).filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`the slides are drawn with Segoe UI (Windows); missing ${missing.join(', ')}`);
  return fonts;
}

/**
 * slides.json's entries for `plan`: each slide's id, section, file, kind, direction, what it is a variant of, the words a
 * caption lands on, its text, and a picture slide's picture (repo-relative) and box, for the film to push in on.
 */
function manifestOf(plan) {
  return plan.map(({ id, section, file, kind, direction, variantOf, on, image }) => ({
    id, section, file, kind, direction,
    ...(variantOf ? { variantOf } : {}),
    ...(on ? { on } : {}),
    ...(image ? { image: { file: path.relative(ROOT, image.file).replace(/\\/g, '/'), x: image.x, y: image.y, h: image.h } } : {}),
    text: slideText(plan.find((s) => s.id === id)),
  }));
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
      } else if (slide.kind === 'svg') {
        // The diagram as a page at the film's size, written beside the text files, screenshotted by the browser.
        const page = path.join(tmp, `${slide.id}.svg`);
        fs.writeFileSync(page, svgPage(fs.readFileSync(slide.from, 'utf8'), { lit: slide.lit, corner: slide.corner }));
        fs.rmSync(output, { force: true });
        execFileSync(findBrowser(), htmlArgs({ slide: { from: page, corner: slide.corner }, output, profile: path.join(tmp, 'browser-profile') }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        // msedge.exe hands the page to a child process and returns before the screenshot is written: wait for it.
        const deadline = Date.now() + 30_000;
        while (!fs.existsSync(output) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
        if (!fs.existsSync(output)) throw new Error(`the browser wrote no screenshot of ${slide.from}`);
      } else if (slide.kind === 'strip') {
        execFileSync(ffmpeg, stripArgs({ slide, textFiles, fonts, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } else if (slide.kind === 'caption') {
        execFileSync(ffmpeg, captionArgs({ slide, textFiles, fonts, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } else {
        execFileSync(ffmpeg, textArgs({ slide, textFiles, fonts, output }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      }
    }
  } finally {
    removeTempWorkspace(tmp);
  }
  fs.writeFileSync(path.join(out, 'slides.json'), `${JSON.stringify({ size: OUTPUT, slides: manifestOf(plan) }, null, 2)}\n`);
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

module.exports = { manifestOf, SCRIPT, OUTPUT, FREEZE_AT, CAPTION_TOP, STRIP_HEIGHT, STRIPS, FIVE, stripId, stripArgs, GATES_SVG, MERGE_GATE, MARKER_DOTS, MARKER, svgPage, htmlArgs, textBottom, aboveCaptions, SLIDES, slideDirections, planSlides, slideText, textArgs, captionArgs, frameArgs, wrap, parseArgs, render, main };
