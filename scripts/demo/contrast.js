'use strict';

/*
 * WCAG 2.x contrast maths for scripts/demo/check-dispatch-contrast.ts (bw-tzap.3): relative luminance, the ratio of two
 * sRGB colours, and picking the foreground and background out of a small window of sampled pixels.
 */

const MIN_RATIO = 3; // WCAG 1.4.11 non-text contrast

function channel(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The most common colour in a list of [r, g, b] pixels. */
function modeColour(pixels) {
  const counts = new Map();
  for (const p of pixels) counts.set(p.join(','), (counts.get(p.join(',')) ?? 0) + 1);
  const [best] = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
  return best.split(',').map(Number);
}

/**
 * The line colour against its background in a window of pixels: `background` is the given colour (a pixel known to be
 * beside the line) or, without one, the window's most common colour; the line is the window pixel furthest in contrast
 * from it (a 1px line anti-aliases, so its truest pixel is the extreme one).
 */
function measure(pixels, background) {
  const bg = background ?? modeColour(pixels);
  let line = bg;
  let ratio = 1;
  for (const p of pixels) {
    const r = contrastRatio(p, bg);
    if (r > ratio) [line, ratio] = [p, r];
  }
  return { line, background: bg, ratio };
}

module.exports = { MIN_RATIO, luminance, contrastRatio, modeColour, measure };
