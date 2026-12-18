#!/usr/bin/env node
'use strict';

/*
 * The explainer film's slides (bw-zdzd.3, redrawn in the Cobalt Paper slide template by bw-xevr): one PNG per **slide** direction in
 * docs/demos/explainer/script.md, at the film's 1920x1080 -- the title card, section 1's three failure slides (the first with its
 * figures as captions over it), section 2's three failures together and the five things built a word at a time, section 5's
 * gates flow diagram, and the close's title card; plus the strips of the five words laid over sections 3 to 9. The script is
 * the source of truth for wording: every figure, quote, source line and label that the
 * script spells out is read from it here (planSlides), so a reworded script changes the slide rather than drifting
 * from it, and a new slide direction with no slide planned for it is an error, not a gap.
 *
 *   npm run demo:explainer-slides -- [--out <dir>] [--chaos <dir>]
 *
 * Writes <out>/<nn>-<id>.png and <out>/slides.json (the plan the film's assembly, bw-zdzd.7, reads), <out> defaulting
 * to docs/demos/explainer/slides/. Each slide is an HTML page built from the template in docs/design/beadweaver-slide-template
 * (slide-pages.js: its CSS, its fonts, its key art and logo) and screenshotted by a headless browser at the film's size; a
 * caption is the same page on a transparent background, for the assembly to lay over a picture. The render also measures every
 * page's text and refuses one with a glyph under MIN_TEXT_PX or a line below TEXT_BOTTOM. The one slide that is not a page is the
 * terminals' poster, a still from the shared terminal-chaos take (bw-jfdv, .beads/bw-media/bw-jfdv/recording.mp4 unless --chaos names
 * another take folder), read only; it is footage, so it keeps the takes' Dark Modern.
 */

const fs = require('node:fs');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const { THEME, STRIP_HEIGHT } = require('./frame.js');
const pages = require('./slide-pages.js');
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
 * Where footage is fitted so it ends above the captions: the terminals' poster and the zoom-out that leads into it
 * (assemble.js zoomChain) are fitted above this. Footage only: a slide's text is held to TEXT_BOTTOM.
 */
const CAPTION_TOP = 840;
/**
 * The lowest pixel any text on a slide reaches (the template's rule: YouTube's controls and the film's caption track take the bottom
 * ~150px). The captions are a soft track (bw-fjvz), not burned in, and sit below assemble.js captionTop() (about 967px at two lines);
 * 930 keeps slide text clear of them with room to spare, so no caption can land on slide text. (bw-xevr: the 840 the Dark Modern slides
 * were held to was for a band burned in at the bottom.)
 */
const TEXT_BOTTOM = 930;
const { MIN_TEXT_PX, PAPER } = pages;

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

// --- Slides -------------------------------------------------------------------------------------------------------

/** A line of words a slide says (what slides.json's `text` and the film's reading time count); `dim` ones are drawn but not text to read. */
const w = (text, extra = {}) => ({ text, ...extra });
/**
 * A slide's page and where it sits: `html` (slide-pages.js), the `background` the film fills behind it (the paper the page is on), and
 * its `entrance`: a slide with the art band arrives by fading in, the others by rising into place (assemble.js ENTRANCE).
 */
const paper = (html, { alt = false, entrance = 'rise', ...rest } = {}) => ({ html, background: alt ? PAPER.paperAlt : PAPER.paper, entrance, ...rest });

/** The template's small labels (the only words a slide says that the script does not): one per chapter and closing column. */
const LABELS = { failures: 'Three failures', answers: 'Five answers' };

/** The long conversation's figures, from the script: the stat, its contrast line and its source. The terminal beside them is art. */
function statParts(d) {
  const [slower, faster] = need(captionsOf(d).length === 2 && captionsOf(d), `two "figure" on "words" captions in "${d.text}"`);
  return { slower, faster, source: sourceOf(d) };
}
/** The long conversation's slide (bw-xevr, type 5): the mock terminal in the left column, the stat's place on the right empty until it is spoken. */
function statBase(d) {
  const { slower, faster, source } = statParts(d);
  return { kind: 'text', texts: [], ...paper(pages.statZoom({ big: slower.text, big2: faster.text, source, show: ['terminal'] })) };
}
/** Each figure is a variant the assembly fades in (rising) on its words: the stat and its source with the first, the contrast line with the second. */
function statCaption(d, at) {
  const { slower, faster, source } = statParts(d);
  const shown = at === 0 ? [w(slower.text), w(source)] : [w(faster.text)];
  const on = at === 0 ? slower.on : faster.on;
  return { kind: 'caption', on, texts: shown, ...paper(pages.statZoom({ big: slower.text, big2: faster.text, source, show: at === 0 ? ['big', 'source'] : ['big2'] })) };
}

/** The second failure's quotes (type 7): the mark on the slide, each quote a caption on its words, the source with the first. */
function quoteParts(d) {
  const quotes = quotesOf(d);
  if (quotes.length !== 2) throw new Error(`script.md: expected the second failure's two quotes, found ${quotes.length}`);
  return { q1: quotes[0], q2: quotes[1], text: [curly(quotes[0]), curly(quotes[1])], source: sourceOf(d) };
}
const quoteBase = (d) => ({ kind: 'text', texts: [], ...paper(pages.quote({ q1: quoteParts(d).text[0], q2: quoteParts(d).text[1], source: quoteParts(d).source, show: ['mark'] }), { alt: true }) });
function quoteCaption(d, i) {
  const { q1, q2, text, source } = quoteParts(d);
  const q = [q1, q2][i];
  return {
    kind: 'caption',
    on: q.quote.split(' ').slice(0, 3).join(' '),
    texts: [w(text[i]), ...(i === 0 ? [w(source)] : [])],
    ...paper(pages.quote({ q1: text[0], q2: text[1], source, show: i === 0 ? ['q1', 'source'] : ['q2'] }), { alt: true }),
  };
}

/** The dice roll's pictures beside its figure (George, 2026-10-28): the Mona Lisa, almost right but not quite; then, after "roll again and hope", the reroll -- her face sideways this time. */
const DICE_IMAGE = path.join(ROOT, 'docs', 'demos', 'explainer', 'footage', 'not-quite-mona-lisa.png');
const DICE_REROLL = { id: 'failure-dice-roll-reroll', image: path.join(ROOT, 'docs', 'demos', 'explainer', 'footage', 'not-quite-mona-lisa-sideways.png') };
/** The picture's box on the slide (type 6: left of the figure, 740 tall; its width is the picture's own, so the film can push in on exactly what is drawn). */
const PICTURE = { x: 128, y: 150, h: 740 };
const fileUrl = (f) => `file:///${f.replace(/\\/g, '/')}`;
/** A figure like "66%: almost right, but not quite." is drawn as its number huge and the rest beneath; one with no number is all one line. */
function splitFigure(figure) {
  const m = /^(\S+?):\s+(.+)$/.exec(figure);
  return m ? { huge: m[1], line: m[2] } : { huge: '', line: figure };
}

function failureSlide(d, { image, withPicture = true } = {}) {
  const figure = figureOf(d);
  const source = sourceOf(d);
  const { huge, line } = splitFigure(figure);
  const html = pages.figure({ picture: fileUrl(image ?? DICE_IMAGE), huge, line, source, withPicture });
  return {
    kind: withPicture ? 'text' : 'caption',
    ...(withPicture ? { image: { file: image, ...PICTURE } } : {}),
    // The lines as drawn: the number huge ("66%", its colon dropped), the line under it, the source -- three elements, as the slide had.
    texts: [...(huge ? [w(huge)] : []), w(line), w(source)],
    ...paper(html),
  };
}

/**
 * `names` are the directions each failure's name is read from: the second failure now opens on its terminals zoom-out
 * ("Many, many AI chat sessions."), not on the quotes slide's narration (bw-yrpj).
 */
function togetherSlide(failures, names = failures) {
  const lines = [figureOf(failures[0]), curly(quotesOf(failures[1])[0]), figureOf(failures[2])];
  const rows = failures.map((f, i) => ({ text: failureName(names[i]), sub: lines[i], on: true }));
  return {
    kind: 'text',
    texts: rows.flatMap((r) => [w(r.text), w(r.sub)]),
    labels: [LABELS.failures],
    ...paper(pages.chapter({ kind: 'fail', label: LABELS.failures, rows, together: true }), { entrance: 'fade' }),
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
  const words = list.split(/,\s*(?:and\s+)?/).map((x) => x.trim());
  if (words.join() !== FIVE.join()) throw new Error(`script.md: the five things are named ${words.join(', ')}, not ${FIVE.join(', ')}`);
  return words;
}

/**
 * Section 2's build-up (type 3, the answers' chapter card): the question, then the five words, the first `lit` of them with a filled blue
 * dot and ink, the rest dim with outline dots (bw-znuy: the stage is never empty). The film shows one variant per word as it is spoken
 * (assemble.js); cutting between them reads as the highlight moving. A dimmed word is `dim`: drawn, but no text the viewer has to read.
 */
function fiveSlide(words, lit = words.length) {
  return {
    kind: 'text',
    words,
    texts: [w(FIVE_QUESTION), ...words.map((x, i) => w(x, i < lit ? {} : { dim: true }))],
    ...paper(pages.chapter({ kind: 'ans', lead: FIVE_QUESTION, rows: words.map((x, i) => ({ text: x, on: i < lit })) }), { entrance: 'fade' }),
  };
}

/** The strips the film lays over sections 3 to 9: one per word, Intent beside State (section 3's State beats), and all five. */
const STRIPS = [0, 1, 2, 3, 4, [0, 1], 'all'];
const stripId = (lit) => `strip-${Array.isArray(lit) ? lit.join('-') : lit}`;

/** The strip of the five words along the top of the frame (type: ours, the template has none): `lit` of them (an index, a list, or 'all') with a filled blue dot. */
function stripSlide(words, lit) {
  const lits = Array.isArray(lit) ? lit : [lit];
  const on = (i) => lit === 'all' || lits.includes(i);
  return { kind: 'strip', texts: words.map((x) => w(x)), ...paper(pages.strip({ words, lit: on })) };
}

/** Section 5's gates flow diagram, committed beside the slides, laid out for video (see the svg's own comment). */
const GATES_SVG = path.join(ROOT, 'docs', 'demos', 'explainer', 'slides', 'gates-flow.svg');
/** The diagram's size: its viewBox (gates-flow.svg), drawn at 1:1 and centred above TEXT_BOTTOM. */
const DIAGRAM = { width: 1792, height: 540 };
/** The Merge gate's dot in the diagram's own coordinates (gates-flow.svg: the user's gate on the bead branch). */
const MERGE_GATE = { cx: 1109, cy: 170 };
const DIAGRAM_AT = [Math.round((OUTPUT.width - DIAGRAM.width) / 2), Math.round((TEXT_BOTTOM - DIAGRAM.height) / 2)];

/** The gates the corner marker lays out, left to right: the bead branch's, from the Launch gate to the Merge gate. */
const MARKER_DOTS = [{ id: 'launch', name: 'Launch gate' }, { id: 'handoff', name: 'Handoff check' }, { id: 'verify', name: 'Verify' }, { id: 'merge', name: 'Merge gate' }];
/** The marker the Steering beats lay over footage: Verify lit through the timelapse (build and tests rerun), the Merge gate on the decision screen. */
const MARKER_LIT = ['verify', 'merge'];
/** Its card: top right, under the strip, 560 wide, its name at 32px. */
const MARKER_BOX = { width: 560, height: 124, left: OUTPUT.width - 24 - 560, top: STRIP_HEIGHT + 16 };

/** The gates diagram: the committed svg on paper; with `lit: 'merge'` a ring round the Merge gate; with `corner`, the marker instead. */
function gatesSlide({ lit, corner } = {}) {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  if (corner) {
    if (!MARKER_LIT.includes(lit)) throw new Error(`the marker lights "${lit}"; it knows ${MARKER_LIT.join(', ')}`);
    return { kind: 'svg', texts: [], lit, corner: true, transparent: true, ...paper(pages.marker({ dots: MARKER_DOTS, lit, box: MARKER_BOX })) };
  }
  const ring = lit === 'merge' ? { lit: 'merge', ...MERGE_GATE, r: 24 } : undefined;
  return { kind: 'svg', texts: [], lit, ...paper(pages.diagram({ svg, size: DIAGRAM, at: DIAGRAM_AT, ring })) };
}

/** The opening title and the close's: the art band, the lockup and the script's one line (type 1). The name is the lockup, never typed. */
function titleSlide(script) {
  const card = need(/\*\*Title card:\*\* ([^.]+)\.[^"]*"([^"]+)"/.exec(script), 'the title card\'s name and line');
  if (card[1] !== 'Beadweaver') throw new Error(`script.md: the title card names "${card[1]}"; the lockup says Beadweaver`);
  return { kind: 'text', texts: [w(card[1]), w(card[2])], ...paper(pages.title({ tagline: card[2] }), { entrance: 'fade' }) };
}

/**
 * The opening's quote (bw-bhnp), on the quote slide (type 7) after the title card: the claim the film answers, in the words of
 * someone who answered it the same way. The title's direction gives each line as `"line" on "the words it lands on"` and
 * `Source: name, date.`; the first line and the source arrive together, the second on its own words.
 */
function openingQuoteParts(d) {
  const lines = captionsOf(d);
  if (lines.length !== 2) throw new Error(`script.md: expected the opening quote's two lines, each "line" on "words", found ${lines.length} in "${d.text}"`);
  const source = need(/Source: ([^.]+)\./.exec(d.text), `the opening quote's "Source: name, date." in "${d.text}"`)[1];
  return { lines, text: lines.map((l) => `“${l.text}”`), source };
}
const openingQuoteBase = (d) => {
  const { text, source } = openingQuoteParts(d);
  return { kind: 'text', texts: [], ...paper(pages.quote({ q1: text[0], q2: text[1], source, show: ['mark'] }), { alt: true }) };
};
function openingQuoteCaption(d, i) {
  const { lines, text, source } = openingQuoteParts(d);
  return {
    kind: 'caption',
    on: lines[i].on,
    texts: [w(text[i]), ...(i === 0 ? [w(source)] : [])],
    ...paper(pages.quote({ q1: text[0], q2: text[1], source, show: i === 0 ? ['q1', 'source'] : ['q2'] }), { alt: true }),
  };
}

/** Section 1's three failure directions, by their slides' ids: other section 1 slides sit among them. */
const FAILURES = ['failure-long-conversation', 'failure-many-windows', 'failure-dice-roll'];
const directionOf = (ctx, id) => ctx.directions[SLIDES.findIndex((s) => s.id === id)];
const failures = (ctx) => FAILURES.map((id) => directionOf(ctx, id));
/** The directions the three failures' names are read from: the many windows' name opens its terminals zoom-out's narration. */
const failureNames = (ctx) => FAILURES.map((id) => directionOf(ctx, id === 'failure-many-windows' ? 'terminals-zoom' : id));

/**
 * The close answers the three failures (bw-jptz), on transparent frames laid over the closing card's band as the narration says
 * them: each failure's name in the left column on its phrase ("fast to start", "slow to finish", "hard to improve"); then, on
 * "keeping your agents focused", the arrow and all five answers in the right column (bw-zdrm: all five at once). Type 8; the
 * mapping is script.md's "How the five answer the three failures".
 */
const CLOSE_FAILURE_ON = ['fast to start', 'slow to finish', 'hard to improve'];
const CLOSE_ANSWERS = [{ id: 'close-answers', on: 'keeping your agents focused' }];
const closingPage = (ctx, show) => pages.closing({ failures: failureNames(ctx).map((d) => failureName(d)), answers: FIVE, show, labels: LABELS });
/** The closing card's band alone: the failures and answers arrive on it as they are spoken. */
const closingBlank = (ctx) => ({ kind: 'text', texts: [], ...paper(closingPage(ctx, ['band']), { entrance: 'fade' }) });
const closeFailureCaption = (ctx, i) => ({
  kind: 'caption',
  on: CLOSE_FAILURE_ON[i],
  texts: [w(failureName(failureNames(ctx)[i]))],
  ...(i === 0 ? { labels: [LABELS.failures] } : {}),
  ...paper(closingPage(ctx, i === 0 ? ['f-label', 'f0'] : [`f${i}`])),
});
const closeAnswerCaption = (ctx, a) => ({
  kind: 'caption',
  on: a.on,
  texts: FIVE.map((x) => w(x)),
  labels: [LABELS.answers],
  ...paper(closingPage(ctx, ['arrow', 'a-label', ...FIVE.map((_, i) => `a${i}`)])),
});

/** The slides slides.js draws, in film order, one per slide direction: its id, its section and how it is built. */
const SLIDES = [
  // Section 0 opens on the title card (the close's). The terminals' zoom out opens the second failure, before its quotes
  // slide (George, 2026-11-18): the assembly builds it from the terminals take itself (assemble.js zoomChain); this still is its poster.
  // Its variants are the quote slide the opening narration plays over (bw-bhnp): the mark alone, then each line as it is spoken.
  {
    id: 'opening-title',
    section: 0,
    build: (ctx) => titleSlide(ctx.script),
    variants: [
      { id: 'opening-quote', build: (ctx, d) => openingQuoteBase(d) },
      ...[0, 1].map((i) => ({ id: `opening-quote-${i + 1}`, build: (ctx, d) => openingQuoteCaption(d, i) })),
    ],
  },
  // The long conversation's footage plays, then the stat slide takes over: the terminal in the left column and the figures rising in on
  // the right as they are spoken (the slide itself, with the terminal alone, is the still of the whole).
  {
    id: 'failure-long-conversation',
    section: 1,
    build: (ctx, d) => statBase(d),
    variants: [{ id: 'figure-slower', at: 0 }, { id: 'figure-faster', at: 1 }].map((v) => ({ id: v.id, build: (ctx, d) => statCaption(d, v.at) })),
  },
  { id: 'terminals-zoom', section: 1, build: (ctx) => ({ kind: 'frame', from: path.join(ctx.chaos, 'recording.mp4'), at: FREEZE_AT, texts: [], html: undefined, background: THEME.background }) },
  // The quote slide's mark alone, then each quote fading in as it is spoken.
  {
    id: 'failure-many-windows',
    section: 1,
    build: (ctx, d) => quoteBase(d),
    variants: [0, 1].map((i) => ({ id: `failure-many-windows-${i + 1}`, build: (ctx, d) => quoteCaption(d, i) })),
  },
  // The dice roll; its reroll; and its figure and source alone, transparent, faded out as the film pushes in on her face.
  {
    id: 'failure-dice-roll',
    section: 1,
    build: (ctx, d) => failureSlide(d, { image: DICE_IMAGE }),
    variants: [
      { id: DICE_REROLL.id, build: (ctx, d) => failureSlide(d, { image: DICE_REROLL.image }) },
      { id: 'failure-dice-roll-text', build: (ctx, d) => ({ ...failureSlide(d, { image: DICE_IMAGE, withPicture: false }), image: undefined }) },
    ],
  },
  // Section 2 opens on the three failures together, then builds the five words one at a time as each is named -- a
  // variant per word so far, all five the slide itself.
  {
    id: 'five-things',
    section: 2,
    build: (ctx, d) => fiveSlide(fiveWords(d.narration)),
    variants: [
      { id: 'failures-together', build: (ctx) => ({ ...togetherSlide(failures(ctx), failureNames(ctx)), words: undefined }) },
      // five-0: the stage the three failures crossfade into before the answer is spoken, every word dim.
      ...[0, 1, 2, 3, 4].map((lit) => ({ id: `five-${lit}`, build: (ctx, d) => fiveSlide(fiveWords(d.narration), lit) })),
    ],
  },
  // Section 5's gates flow diagram, shown from "its own branch"; the variant rings the Merge gate.
  // Its variants for the Steering beats are the small corner markers (bw-uzuy), a transparent card with the Verify dot or the
  // Merge gate lit, laid over the verify timelapse and the decision screen (assemble.js `marker`).
  {
    id: 'gates-flow',
    section: 5,
    build: () => gatesSlide(),
    variants: [
      { id: 'gates-flow-merge', build: () => gatesSlide({ lit: 'merge' }) },
      ...MARKER_LIT.map((lit) => ({ id: `gates-marker-${lit}`, build: () => gatesSlide({ lit, corner: true }) })),
    ],
  },
  // The close plays over the closing card's band, the three failures and the words that answer them fading in on it as they are
  // spoken, the title card fading in on its last line.
  {
    id: 'title-card',
    section: 9,
    build: (ctx) => titleSlide(ctx.script),
    variants: [
      { id: 'title-blank', build: (ctx) => closingBlank(ctx) },
      ...CLOSE_FAILURE_ON.map((_, i) => ({ id: `close-failure-${i + 1}`, build: (ctx) => closeFailureCaption(ctx, i) })),
      ...CLOSE_ANSWERS.map((a) => ({ id: a.id, build: (ctx) => closeAnswerCaption(ctx, a) })),
    ],
  },
];

/**
 * The film's slides from the script's text: one per slide direction, each `{ id, section, file, direction, kind,
 * ... }` -- `kind` 'text' (a page on its paper), 'caption' (the same on a transparent page), 'svg' (the gates diagram and its
 * marker), 'strip' or 'frame' (a still from the chaos take). Refuses a script whose slide directions no longer match SLIDES.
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
      ...s.build(ctx, directions[i]),
    };
    // A variant is the same slide built another way: no direction of its own, drawn beside its slide's file.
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
  const strips = STRIPS.map((lit) => ({ id: stripId(lit), section: null, file: `${stripId(lit)}.png`, direction: null, texts: [], strip: true, ...stripSlide(words, lit) }));
  return [...slides, ...strips].map((s) => ({ ...s, transparent: s.kind === 'caption' || Boolean(s.corner) }));
}

/** Every line of text a slide says, one per line (a dimmed word is drawn but not text to read). */
const slideText = (slide) => slide.texts.filter((x) => !x.dim).map((x) => x.text).join('\n');

// --- Drawing ------------------------------------------------------------------------------------------------------

/**
 * ffmpeg's filter fitting a take's frame above the caption band, centred across, on the footage's background: the
 * freeze here, and the two seconds of the chaos take that lead into it in the assembly (assemble.js), so they match.
 */
function aboveCaptions() {
  const { width, height } = OUTPUT;
  return `scale=${width}:${CAPTION_TOP}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:0:color=0x${Number(THEME.background).toString(16).padStart(6, '0')}`;
}

/** ffmpeg's arguments for a 'frame' slide: the take's frame at `at` seconds, fitted above the caption band. */
function frameArgs({ slide, output }) {
  return ['-y', '-loglevel', 'error', '-ss', String(slide.at), '-i', slide.from, '-vf', aboveCaptions(), '-frames:v', '1', output];
}

/** A Chromium to screenshot a page with: Edge (every Windows has it), else Chrome. */
function findBrowser() {
  const candidates = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
  const hit = candidates.find((c) => fs.existsSync(c));
  if (!hit) throw new Error(`the slides are drawn by Edge or Chrome; found neither at ${candidates.join(', ')}`);
  return hit;
}

/**
 * The job shoot.js runs for `slides` (each drawn from `pages[id]`, an html file): one headless browser at the film's size, on its own
 * throwaway profile (a browser the user already has open would take the request over), each page screenshotted and measured. A
 * transparent slide (a caption, the marker) keeps the page's transparency, to be laid over a picture; a strip is the top
 * STRIP_HEIGHT rows of its page.
 */
function shootJob({ slides, pages: files, out, browser, profile }) {
  return {
    browser,
    profile,
    ...OUTPUT,
    items: slides.map((s) => ({
      from: files[s.id],
      output: path.join(out, s.file),
      ...(s.transparent ? { transparent: true } : {}),
      ...(s.kind === 'strip' ? { clip: { x: 0, y: 0, width: OUTPUT.width, height: STRIP_HEIGHT } } : {}),
    })),
  };
}

/** The reasons a page's measurements break the slides' rules (MIN_TEXT_PX, TEXT_BOTTOM, the frame's width); none when it keeps them. */
function lintProblems(id, lint) {
  if (!lint) return [`${id}: the page did not report its text`];
  const out = [];
  if (lint.minFont !== null && lint.minFont < MIN_TEXT_PX) out.push(`${id}: text set at ${lint.minFont}px, under ${MIN_TEXT_PX}px`);
  if (lint.bottom > TEXT_BOTTOM) out.push(`${id}: text reaches ${lint.bottom}px, below ${TEXT_BOTTOM}px`);
  if (lint.right > OUTPUT.width) out.push(`${id}: text reaches ${lint.right}px across, past the frame`);
  return out;
}

/**
 * slides.json's entries for `plan`: each slide's id, section, file, kind, direction, what it is a variant of, the words a
 * caption lands on, its text, the paper behind it and how it enters, its template labels, and a picture slide's picture
 * (repo-relative) and box, for the film to push in on.
 */
function manifestOf(plan) {
  return plan.map(({ id, section, file, kind, direction, variantOf, on, image, background, entrance, labels }) => ({
    id, section, file, kind, direction,
    ...(variantOf ? { variantOf } : {}),
    ...(on ? { on } : {}),
    ...(image ? { image: { file: path.relative(ROOT, image.file).replace(/\\/g, '/'), x: image.x, y: image.y, h: image.h } } : {}),
    text: slideText(plan.find((s) => s.id === id)),
    ...(labels ? { labels } : {}),
    ...(background ? { background: typeof background === 'string' ? background : `0x${Number(background).toString(16).padStart(6, '0')}` } : {}),
    ...(entrance ? { entrance } : {}),
  }));
}

/** Draws every slide of `plan` into `out`, plus slides.json; returns the files written. Throws if a page breaks the text rules (lintProblems). */
function render(plan, out) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot draw the slides`);
  fs.mkdirSync(out, { recursive: true });
  const tmp = tempWorkspace('bw-explainer-slides-');
  const problems = [];
  try {
    for (const slide of plan.filter((s) => s.kind === 'frame')) {
      if (!fs.existsSync(slide.from)) throw new Error(`no terminal-chaos take at ${slide.from} (npm run demo:terminal-chaos -- --record, or --chaos <dir>)`);
      execFileSync(ffmpeg, frameArgs({ slide, output: path.join(out, slide.file) }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    }
    const slides = plan.filter((s) => s.kind !== 'frame');
    const files = {};
    for (const s of slides) {
      files[s.id] = path.join(tmp, `${s.id}.html`);
      fs.writeFileSync(files[s.id], s.html);
    }
    const jobFile = path.join(tmp, 'job.json');
    fs.writeFileSync(jobFile, JSON.stringify(shootJob({ slides, pages: files, out, browser: findBrowser(), profile: path.join(tmp, 'browser-profile') })));
    // One browser for every page (shoot.js): it screenshots each and reports what its text measured.
    const measured = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'shoot.js'), jobFile], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 }));
    slides.forEach((s, i) => problems.push(...lintProblems(s.id, measured[i])));
    const sizes = measured.filter(Boolean).map((m) => m.minFont).filter((x) => x !== null);
    const lowest = measured.filter(Boolean).reduce((a, m) => (m.bottom > a.bottom ? { id: slides[measured.indexOf(m)].id, bottom: m.bottom } : a), { id: '', bottom: 0 });
    console.log(`explainer slides: measured ${measured.length} pages: smallest text ${Math.min(...sizes)}px (rule ${MIN_TEXT_PX}px), lowest text ${lowest.bottom}px on ${lowest.id} (rule ${TEXT_BOTTOM}px)`);
  } finally {
    removeTempWorkspace(tmp);
  }
  if (problems.length) throw new Error(`slides break the text rules:\n  ${problems.join('\n  ')}`);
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

module.exports = { manifestOf, SCRIPT, OUTPUT, FREEZE_AT, CAPTION_TOP, TEXT_BOTTOM, MIN_TEXT_PX, STRIP_HEIGHT, STRIPS, FIVE, LABELS, stripId, GATES_SVG, DIAGRAM, DIAGRAM_AT, MERGE_GATE, MARKER_DOTS, MARKER_LIT, MARKER_BOX, PICTURE, shootJob, lintProblems, aboveCaptions, SLIDES, slideDirections, planSlides, slideText, frameArgs, parseArgs, render, main };
