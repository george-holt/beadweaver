#!/usr/bin/env node
'use strict';
/**
 * Token lint (bw-ypkh.4): webview CSS may not hard-code a font-size, border-radius or gap value
 * outside a `:root` block (where the rev-4 tokens themselves are defined) unless the exact value
 * is on the ALLOWLIST below, each entry carrying a reason. A literal that matches an existing
 * token's value belongs on `var(--token)` instead of the allow-list -- that is this lint's whole
 * point: catching the token system drifting back to raw numbers (docs/design/source/dispatch-
 * views-rev4/README.md, "Design tokens").
 *
 *   node scripts/check-css-tokens.js [dir]   (default dir: webview)
 *
 * Exits non-zero and prints one line per stray literal if any are found.
 */
const fs = require('fs');
const path = require('path');

const CHECKED_PROPERTIES = ['font-size', 'border-radius', 'gap'];

/**
 * Literal (property, value) pairs that are not rev-4 tokens but are kept as-is, each with a
 * reason. Matched by exact value text (normalised whitespace), regardless of which file it is
 * in -- a value that needs justifying in one file needs the same justifying everywhere.
 */
const ALLOWLIST = [
  { property: 'font-size', value: '0.9em', reason: 'Relative to the inherited font size by design (scales with its context), not a fixed rev-4 type size.' },
  { property: 'font-size', value: '0.95em', reason: 'Relative to the inherited font size by design (scales with its context), not a fixed rev-4 type size.' },
  { property: 'font-size', value: '0.85em', reason: 'Relative to the inherited font size by design (scales with its context), not a fixed rev-4 type size.' },
  { property: 'font-size', value: '1.4em', reason: 'Relative to the inherited font size by design (scales with its context), not a fixed rev-4 type size.' },
  { property: 'font-size', value: '1em', reason: "Resets a heading (h3) to the inherited size instead of the browser's larger heading default; relative by design, not a fixed rev-4 type size." },
  { property: 'font-size', value: '11px', reason: 'Smaller than every rev-4 type token (12/13/15px); used for compact counters where even --fs-meta reads too large.' },
  { property: 'font-size', value: '14px', reason: 'No rev-4 type token at 14px (tokens are 12/13/15px); kept literal for this one-off size.' },

  { property: 'border-radius', value: '1px', reason: 'Hairline radius smaller than every rev-4 radius token (3-10px); barely softens an otherwise square edge.' },
  { property: 'border-radius', value: '2px', reason: 'No rev-4 radius token at 2px (tokens start at 3px); kept literal pending a smaller radius token.' },
  { property: 'border-radius', value: '4px', reason: "Equals --r-menu-item's value, but that token is not defined in every page's :root (e.g. planning.css only defines --line/--fill), so it cannot be swapped in without referencing an undefined variable." },
  { property: 'border-radius', value: '3px', reason: "Equals --r-button's value, but that token is not defined in every page's :root (e.g. planning.css only defines --line/--fill), so it cannot be swapped in without referencing an undefined variable." },
  { property: 'border-radius', value: '5px', reason: 'No rev-4 radius token at 5px (tokens are 3/4/7/8/9/10px); kept literal.' },
  { property: 'border-radius', value: '6px', reason: 'No rev-4 radius token at 6px (tokens are 3/4/7/8/9/10px); kept literal.' },
  { property: 'border-radius', value: '50%', reason: 'A circular shape (avatar dot, mini-map marker), not a corner-radius scale.' },
  { property: 'border-radius', value: '0', reason: 'An explicitly square corner; zero is not a sized radius choice.' },
  { property: 'border-radius', value: 'inherit', reason: "Inherits the parent element's radius; not a literal size." },
  { property: 'border-radius', value: '0 0 4px 4px', reason: 'Asymmetric shorthand rounding only the bottom corners; no rev-4 shorthand-radius token covers a mixed-corner shape.' },
  { property: 'border-radius', value: '0 2px 2px 0', reason: 'Asymmetric shorthand rounding only the right corners, at a size (2px) with no rev-4 token.' },

  { property: 'gap', value: '1px', reason: "No rev-4 spacing token at 1px; the Now tab's hop list (now.css .now-hop-list) keeps its rows tight." },
  { property: 'gap', value: '2px', reason: 'No rev-4 spacing token at 2px (--gap-card is 8px); used for a tight icon/label gap.' },
  { property: 'gap', value: '3px', reason: 'No rev-4 spacing token at 3px; kept literal.' },
  { property: 'gap', value: '4px', reason: 'No rev-4 spacing token at 4px; kept literal.' },
  { property: 'gap', value: '5px', reason: 'No rev-4 spacing token at 5px; kept literal.' },
  { property: 'gap', value: '6px', reason: 'No rev-4 spacing token at 6px; kept literal.' },
  { property: 'gap', value: '7px', reason: "No rev-4 spacing token at 7px (--r-chip is 7px but that is a radius, not spacing)." },
  { property: 'gap', value: '10px', reason: "No rev-4 spacing token at 10px (--r-popover is 10px but that is a radius, not spacing)." },
  { property: 'gap', value: '12px', reason: 'No rev-4 spacing token at 12px; kept literal.' },
  { property: 'gap', value: '16px', reason: 'No rev-4 spacing token at 16px; kept literal.' },
  { property: 'gap', value: '24px', reason: 'No rev-4 spacing token at 24px; kept literal.' },
  { property: 'gap', value: '2px 10px', reason: 'A mixed row/column gap shorthand; neither value matches a rev-4 spacing token.' },
  { property: 'gap', value: '4px 16px', reason: 'A mixed row/column gap shorthand; neither value matches a rev-4 spacing token.' },
  { property: 'gap', value: '0 10px', reason: 'Column-only gap shorthand (no row gap); 10px matches no rev-4 spacing token.' },
  { property: 'gap', value: '18px', reason: "Equals --pad-panel's value, but planner.css defines no :root tokens and --pad-panel is panel padding, not a gap; kept literal rather than referencing an undefined variable." },
  { property: 'gap', value: '14px', reason: "Equals --gutter-near's value, but that token is not defined in every page's :root (e.g. planning.css only defines --line/--fill), so it cannot be swapped in without referencing an undefined variable." },
];

/**
 * Colour literals (hex, rgb(), rgba(), hsl(), hsla()) are not allowed in webview CSS outside a
 * `:root` block: every colour comes from a `--vscode-*` theme variable so the surface follows
 * Dark, Light and High Contrast (bw-qzpx). Exceptions are per file and exact value, with a reason.
 */
const COLOR_ALLOWLIST = [
  { file: 'webview/shared/beadweaverMark.css', value: '#2971c6', reason: 'The brand mark lit-bead colour (docs/design/source/logo/README.md); the theme has no token for a brand colour, so it is the --beadweaver-bead fallback and High Contrast swaps it to --vscode-contrastActiveBorder.' },
];

const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?)\(/g;

for (const entry of ALLOWLIST.concat(COLOR_ALLOWLIST)) {
  if (!entry.reason || !entry.reason.trim()) {
    throw new Error(`allow-list entry for ${entry.property || entry.file}: ${entry.value} has no reason`);
  }
}

function listCss(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listCss(p));
    else if (e.isFile() && /\.css$/i.test(e.name)) out.push(p);
  }
  return out;
}

/** Block comments replaced with spaces, newlines kept, so line numbers stay accurate. */
function stripComments(content) {
  return content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Char ranges `[start, end)` covered by a `:root { ... }` block -- :root never nests braces here. */
function findRootRanges(content) {
  const ranges = [];
  const ROOT = /:root\s*\{[^{}]*\}/g;
  let m;
  while ((m = ROOT.exec(content))) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (content[i] === '\n') line++;
  return line;
}

const DECL = new RegExp(`(?<![a-zA-Z-])(${CHECKED_PROPERTIES.join('|')})\\s*:\\s*([^;}]+?)\\s*(?=;|\\})`, 'gi');

function isAllowed(property, value) {
  return ALLOWLIST.some((a) => a.property === property && a.value === value);
}

function scanFile(file, content) {
  const stripped = stripComments(content);
  const rootRanges = findRootRanges(stripped);
  const violations = [];
  let m;
  DECL.lastIndex = 0;
  while ((m = DECL.exec(stripped))) {
    const idx = m.index;
    if (rootRanges.some(([s, e]) => idx >= s && idx < e)) continue;
    const property = m[1].toLowerCase();
    const value = m[2].trim().replace(/\s+/g, ' ');
    if (/^var\(/i.test(value)) continue;
    if (isAllowed(property, value)) continue;
    violations.push({ file, line: lineOf(stripped, idx), property, value });
  }
  return violations.concat(scanColors(file, stripped, rootRanges));
}

function normPath(p) {
  return p.replace(/\\/g, '/');
}

function isColorAllowed(file, literal) {
  const f = normPath(file);
  return COLOR_ALLOWLIST.some((a) => a.value.toLowerCase() === literal.toLowerCase() && (f === a.file || f.endsWith('/' + a.file)));
}

/** Colour literals in declaration values (not selectors such as `#bead-form`), outside :root. */
function scanColors(file, stripped, rootRanges) {
  const violations = [];
  let m;
  COLOR_LITERAL.lastIndex = 0;
  while ((m = COLOR_LITERAL.exec(stripped))) {
    const idx = m.index;
    if (rootRanges.some(([s, e]) => idx >= s && idx < e)) continue;
    const rest = stripped.slice(idx).search(/[;{}]/);
    if (rest === -1 || stripped[idx + rest] === '{') continue; // a selector, not a value
    const start = Math.max(stripped.lastIndexOf(';', idx), stripped.lastIndexOf('{', idx), stripped.lastIndexOf('}', idx)) + 1;
    const colon = stripped.indexOf(':', start);
    if (colon === -1 || colon > idx) continue;
    const property = stripped.slice(start, colon).trim().toLowerCase();
    const valueEnd = idx + rest;
    const value = stripped.slice(colon + 1, valueEnd).trim().replace(/\s+/g, ' ');
    if (isColorAllowed(file, m[0])) continue;
    violations.push({ file, line: lineOf(stripped, idx), property, value });
  }
  return violations;
}

function main() {
  const root = process.argv[2] || 'webview';
  const files = listCss(root);
  const violations = [];
  for (const file of files) {
    violations.push(...scanFile(file, fs.readFileSync(file, 'utf8')));
  }
  if (violations.length > 0) {
    for (const v of violations) {
      console.log(`${v.file}:${v.line}: ${v.property}: ${v.value} (literal outside :root, not on the allow-list)`);
    }
    console.log(`\n${violations.length} stray literal(s) across ${files.length} file(s) under ${root}/`);
    process.exit(1);
  }
  console.log(`0 stray literals across ${files.length} file(s) under ${root}/`);
}

module.exports = { ALLOWLIST, COLOR_ALLOWLIST, CHECKED_PROPERTIES, scanFile, stripComments, findRootRanges, listCss };

if (require.main === module) main();
