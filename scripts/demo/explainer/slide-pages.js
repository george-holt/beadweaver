'use strict';

/*
 * The explainer film's slides as HTML pages (bw-xevr): each slide is a 1920x1080 page built from the Cobalt Paper slide template
 * (docs/design/beadweaver-slide-template: tokens.css, template.css, the key art and the logo lockup), which slides.js screenshots
 * with a headless browser. This file is the pure part: it only builds strings, so the unit tests need no browser.
 *
 * A page is the template's own markup (its class names, so its CSS is the one source of every position, size and colour) plus
 * a few additions of ours in EXTRA, for what the template has no type for: the five-word strip over footage, the corner
 * marker of the gates and the sub-lines under the three failures. Wording is not written here: every word a slide says
 * is passed in by slides.js from script.md. The only text that is not the script's is the template's own small labels
 * ("Three failures", "Five answers") and the mock terminal, which is art standing in for the footage, like the logo.
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TEMPLATE = path.join(ROOT, 'docs', 'design', 'beadweaver-slide-template');
const url = (...p) => `file:///${path.join(TEMPLATE, ...p).replace(/\\/g, '/')}`;
const ART = url('assets', 'beads-art.jpg');
const LOGO = url('assets', 'beadweaver-lockup-horizontal-light.svg');

/** The template's colours (tokens.css) as 0xrrggbb for ffmpeg: what the film fills behind a slide with. */
const PAPER = { paper: '0xf3ebdd', paperAlt: '0xece2d0', ink: '0x1d1a15', blue: '0x2971c6' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** What the template has no type for. */
const EXTRA = `
/* sub-lines under the three failures' names (the figure each one's slide gave) */
.bw-rowtext{display:flex;flex-direction:column;}
.bw-row .sub{font-size:32px;line-height:1.2;font-weight:400;letter-spacing:0;margin-top:4px;color:var(--bw-ink-soft);}
.bw-list.together{gap:24px;}
/* the question the five answers answer, where the chapter card keeps its label */
.bw-lead{position:absolute;left:128px;top:366px;width:1664px;margin:0;font-size:48px;line-height:1.3;font-weight:600;letter-spacing:-.5px;color:var(--bw-ink-soft);}
/* a part a caption does not show keeps its place, so the next caption lands where the whole slide has it */
.hide{visibility:hidden;}
/* the mock terminal: 32px, so no glyph on a slide is under 32px (the template draws it at 24px beside a stat) */
.bw-stat-zoom .bw-term pre{font-size:32px;padding:28px 36px 36px;}
.bw-stat-zoom .bw-term{top:200px;}
.bw-stat-zoom .bw-stat{top:345px;}
.bw-stat-zoom .bw-big2,.bw-stat-zoom .bw-source{position:absolute;left:0;margin:0 !important;}
.bw-stat-zoom .bw-big2{top:152px;}
.bw-stat-zoom .bw-source{top:266px;}
.bw-figure .bw-pic{border-radius:0;height:740px;width:auto;}
.bw-figure .bw-source{margin-top:40px !important;}
/* a quote that takes two lines breaks evenly, so no single word is left on the second (bw-bhnp) */
.bw-quote .bw-q1{text-wrap:balance;}
/* the five words over footage: a paper strip with the blue rule under it */
.strip{position:relative;width:1920px;height:72px;background:var(--bw-paper);border-bottom:4px solid var(--bw-blue);box-sizing:border-box;}
.strip .w{position:absolute;top:0;height:68px;display:flex;align-items:center;gap:14px;transform:translateX(-50%);font-family:var(--bw-sans);font-weight:600;font-size:36px;letter-spacing:-.5px;color:var(--bw-dim);white-space:nowrap;}
.strip .w i{width:22px;height:22px;border-radius:11px;box-sizing:border-box;border:3px solid var(--bw-rule-dim);background:var(--bw-paper);}
.strip .w.on{color:var(--bw-ink);} .strip .w.on i{border-color:var(--bw-blue);background:var(--bw-blue);}
/* the gates' corner marker: the line of gates on the bead branch, the lit one named */
.marker{position:absolute;box-sizing:border-box;background:var(--bw-paper);border-radius:20px;box-shadow:0 18px 40px rgba(29,26,21,.28);}
.marker svg{display:block;}
.marker .nm{font:500 32px var(--bw-mono);fill:var(--bw-ink);text-anchor:middle;}
`;

/** A page of `body`, 1920x1080: transparent (a caption, laid over a picture) or on the slide's own paper. */
function page(body, { transparent = false, background } = {}) {
  const bg = transparent ? 'transparent' : background ?? 'var(--bw-paper)';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>slide</title>
<link rel="stylesheet" href="${url('tokens.css')}"><link rel="stylesheet" href="${url('template.css')}">
<style>html,body{margin:0;background:${bg};}.bw-slide{background:${bg} !important;}${EXTRA}</style>
</head><body>${body}</body></html>`;
}

const band = (type) => `<img class="bw-band" src="${ART}" alt=""><div class="bw-rule"></div>`;
const cls = (...c) => c.filter(Boolean).join(' ');

/** Type 1, the title: the art band, the lockup (never typed text), the tagline. */
function title({ tagline }) {
  return page(`<section class="bw-slide bw-title">${band()}<img class="bw-lockup" src="${LOGO}" alt="Beadweaver"><p class="bw-tagline">${esc(tagline)}</p></section>`);
}

/**
 * Types 2 and 3, a chapter card: the band, then a label or lead line and the list. `rows` are `{ text, sub?, on }`; `kind` 'fail'
 * (88px rows) or 'ans' (64px rows).
 */
function chapter({ kind, label, lead, rows, together = false }) {
  const list = rows.map((r) => `<div class="${cls('bw-row', r.on && 'on')}"><span class="bw-dot"></span><div class="bw-rowtext"><p>${esc(r.text)}</p>${r.sub ? `<span class="sub">${esc(r.sub)}</span>` : ''}</div></div>`).join('');
  return page(`<section class="bw-slide bw-chapter">${band()}${label ? `<p class="bw-eyebrow">${esc(label)}</p>` : ''}${lead ? `<p class="bw-lead">${esc(lead)}</p>` : ''}<div class="${cls('bw-list', kind, together && 'together')}">${list}</div></section>`);
}

/** The mock terminal that stands in for the long conversation's footage, art not script (see the file's top). */
const TERMINAL_ART = `<span class="u">&gt; no. dont skip them. fix the CODE.</span>
<span class="u">  make it work for EVERYONE</span>

<span class="t">●</span> Update(src/pricing.py)
<span class="r">  - return price * (1 + rate)</span>
<span class="g">  + return price * (1 - rate)</span>

<span class="t">●</span> Bash(pytest)
<span class="g">  14 passed</span>

<span class="t">●</span> That was the bug. A plus sign
<span class="d">  that should have been a minus.</span>`;

/**
 * Type 5, a stat beside the terminal. `show` is the parts drawn: 'base' the terminal alone, 'big' (and the source, which keeps its
 * place under where the second line goes), 'big2'; the rest keep their place, hidden, so a caption lands exactly on the slide.
 */
function statZoom({ big, big2, source, show }) {
  const on = (part) => (show.includes(part) ? '' : ' hide');
  const transparent = !show.includes('terminal');
  return page(`<section class="bw-slide bw-stat-zoom"><div class="bw-term${transparent ? ' hide' : ''}"><div class="bw-term-bar"><i></i><i></i><i></i></div><pre>${TERMINAL_ART}</pre></div>` +
    `<div class="bw-stat"><p class="${'bw-big' + on('big')}">${esc(big)}</p><p class="${'bw-big2' + on('big2')}">${esc(big2)}</p><p class="${'bw-source' + on('source')}">${esc(source)}</p></div></section>`, { transparent });
}

/** Type 6, the figure stat: the picture left (its box is what the film pushes in on), the huge figure, its line and its source. */
function figure({ picture, huge, line, source, withPicture = true, transparent = false }) {
  return page(`<section class="bw-slide bw-figure">${withPicture ? `<img class="bw-pic" src="${picture}" alt="">` : ''}<div class="bw-stat"><p class="bw-huge">${esc(huge)}</p><p class="bw-big2">${esc(line)}</p><p class="bw-source">${esc(source)}</p></div></section>`, { transparent: transparent || !withPicture, background: 'var(--bw-paper)' });
}

/** Type 7, the quote: the mark, the main quote, the secondary one and the source. `show` lists 'mark', 'q1', 'q2', 'source'. */
function quote({ q1, q2, source, show }) {
  const on = (part) => (show.includes(part) ? '' : ' hide');
  const transparent = !show.includes('mark');
  return page(`<section class="bw-slide alt bw-quote"><p class="${'bw-qmark' + on('mark')}">\u201c</p><p class="${'bw-q1' + on('q1')}">${esc(q1)}</p><p class="${'bw-q2' + on('q2')}">${esc(q2)}</p><p class="${'bw-source' + on('source')}">${esc(source)}</p></section>`,
    { transparent, background: 'var(--bw-paper-alt)' });
}

/**
 * Type 8, the closing: failures, the arrow, answers. `show` lists the parts drawn: 'band', 'f-label', 'f0'..'f2', 'arrow',
 * 'a-label', 'a0'..'a4'; the others keep their place, hidden.
 */
function closing({ failures, answers, show, labels = { failures: 'Three failures', answers: 'Five answers' } }) {
  const on = (part) => (show.includes(part) ? '' : ' hide');
  const rows = (names, prefix) => names.map((n, i) => `<div class="bw-row${on(prefix + i)}"><span class="bw-dot"></span><p>${esc(n)}</p></div>`).join('');
  const transparent = !show.includes('band');
  return page(`<section class="bw-slide bw-closing">${transparent ? '' : band()}` +
    `<div class="bw-col f"><p class="${'bw-eyebrow' + on('f-label')}">${esc(labels.failures)}</p>${rows(failures, 'f')}</div>` +
    `<svg class="${'bw-arrow' + on('arrow')}" viewBox="0 0 112 56" aria-hidden="true"><path d="M0 16 H70 V0 L112 28 L70 56 V40 H0 Z" fill="#2971C6"/></svg>` +
    `<div class="bw-col a"><p class="${'bw-eyebrow' + on('a-label')}">${esc(labels.answers)}</p>${rows(answers, 'a')}</div></section>`, { transparent });
}

/** The strip along the top of the frame from section 3 on: the five words, `lit` of them with a filled blue dot. 1920x72 once cropped. */
function strip({ words, lit }) {
  const slot = 330;
  const x0 = 960 - 2 * slot;
  const cells = words.map((w, i) => `<span class="${cls('w', lit(i) && 'on')}" style="left:${x0 + i * slot}px"><i></i>${esc(w)}</span>`).join('');
  return page(`<div class="strip">${cells}</div>`);
}

/**
 * The gates diagram (gates-flow.svg, laid out for video at its own pixel size) centred above the bottom margin, on paper; with `lit`
 * 'merge' a ring round the Merge gate.
 */
function diagram({ svg, size, at, ring }) {
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<metadata>[\s\S]*?<\/metadata>/, '');
  const [x, y] = at;
  const circle = ring ? `<circle data-lit="${ring.lit}" cx="${ring.cx}" cy="${ring.cy}" r="${ring.r}" fill="none" stroke="#1D1A15" stroke-width="5"/>` : '';
  return page(`<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;left:${x}px;top:${y}px" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">${inner}${circle}</svg>`);
}

/**
 * The corner marker: a paper card in the top right with the line of gates on the bead branch and the lit one named at 32px, a
 * ring round it. `dots` are the gates left to right as `{ id, name }`; `box` the card's place.
 */
function marker({ dots, lit, box }) {
  const pad = 36;
  const step = (box.width - 2 * pad) / (dots.length - 1);
  const cx = (i) => Math.round(pad + i * step);
  const line = 92;
  const circles = dots.map((d, i) => {
    const on = d.id === lit;
    return `<circle cx="${cx(i)}" cy="${line}" r="${on ? 14 : 9}" fill="${on ? '#2971C6' : '#F3EBDD'}" stroke="${on ? '#2971C6' : '#1D1A15'}" stroke-width="${on ? 4 : 3}"/>` + (on ? `<circle data-lit="${d.id}" cx="${cx(i)}" cy="${line}" r="23" fill="none" stroke="#1D1A15" stroke-width="4"/>` : '');
  }).join('');
  const at = dots.findIndex((d) => d.id === lit);
  if (at < 0) throw new Error(`the marker lights "${lit}"; it knows ${dots.map((d) => d.id).join(', ')}`);
  // The name sits over the lit dot, kept inside the card.
  const half = (dots[at].name.length * 19.2) / 2;
  const nameX = Math.min(Math.max(cx(at), pad + half - 10), box.width - pad - half + 10);
  return page(`<div class="marker" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"><svg width="${box.width}" height="${box.height}" viewBox="0 0 ${box.width} ${box.height}">` +
    `<text class="nm" x="${Math.round(nameX)}" y="52">${esc(dots[at].name)}</text><line x1="${cx(0)}" y1="${line}" x2="${cx(dots.length - 1)}" y2="${line}" stroke="#2971C6" stroke-width="5"/>${circles}</svg></div>`, { transparent: true });
}

/**
 * The lint the render runs in every page once its fonts have loaded (shoot.js evaluates it): the smallest text the page sets, the
 * lowest and the rightmost edge any text reaches, and the words, so the render can refuse a slide with text under MIN_TEXT_PX or
 * below TEXT_BOTTOM. Hidden parts (a caption's other lines) are not text on that slide, and are skipped.
 */
const MIN_TEXT_PX = 32;
const LINT_EXPR = `document.fonts.ready.then(() => {
  let minFont = 1e9, bottom = 0, right = 0;
  const words = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode()); ) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (!r.width) continue;
    // an svg <text> is sized in its own units: scale by the svg's drawn size
    let px = parseFloat(cs.fontSize);
    const svg = el.closest('svg');
    if (svg && svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width) px *= svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    minFont = Math.min(minFont, px); bottom = Math.max(bottom, r.bottom); right = Math.max(right, r.right);
    words.push(n.nodeValue.trim());
  }
  return { minFont: minFont === 1e9 ? null : Math.round(minFont * 10) / 10, bottom: Math.round(bottom), right: Math.round(right), words };
})`;

module.exports = { PAPER, ART, LOGO, TEMPLATE, MIN_TEXT_PX, LINT_EXPR, page, title, chapter, statZoom, figure, quote, closing, strip, diagram, marker, esc, TERMINAL_ART };
