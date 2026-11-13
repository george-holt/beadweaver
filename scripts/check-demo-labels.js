#!/usr/bin/env node
'use strict';
/**
 * Fails when a demo scenario under src/test/demo matches an Active Beads group header or a Dispatch panel tab
 * by a label the source does not define (bw-jtmm; bw-ywhg and bw-bjgd each broke a take that way).
 *
 *   node scripts/check-demo-labels.js [demoDir]   (default: src/test/demo)
 *
 * The defined labels are read from the source: ACTIVE_BEADS_GROUP_LABEL (src/views/dispatchTrees.ts, whose
 * VISIBLE_GROUP_LABEL.x entries resolve through src/dispatch/model/dispatch.ts) and the tab labels in
 * src/views/centreView.ts (CENTRE_VIEWS plus the Now tab). Two scenario shapes are flagged:
 *   - a group header match: `/^(Working|Needs You) \(/` or `'Working ('` (a label, then the tree's " (count");
 *   - a tab match: `textContent.trim() === 'Graph'`.
 * A scenario that takes its labels from the exported constants has neither shape, so passes.
 * Exits 1 and prints `file:line: "label" ...` for each stale label.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** The `key: 'text'` pairs of an object literal on the line(s) following `marker`. */
function objectStrings(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) throw new Error(`check-demo-labels: ${marker} not found; the source moved, update this script`);
  const end = src.indexOf('};', at);
  const body = src.slice(at, end > 0 ? end : undefined);
  return [...body.matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [m[1], m[2]]);
}

function definedLabels() {
  const visible = Object.fromEntries(objectStrings(read('src/dispatch/model/dispatch.ts'), 'export const VISIBLE_GROUP_LABEL'));
  const line = read('src/views/dispatchTrees.ts').split('\n').find((l) => l.startsWith('export const ACTIVE_BEADS_GROUP_LABEL'));
  if (!line) throw new Error('check-demo-labels: ACTIVE_BEADS_GROUP_LABEL not found; the source moved, update this script');
  const groups = [...line.matchAll(/(?:VISIBLE_GROUP_LABEL\.(\w+)|'([^']*)')/g)].map((m) => (m[1] ? visible[m[1]] : m[2]));
  const centre = read('src/views/centreView.ts');
  const tabs = [...centre.slice(centre.indexOf('export const CENTRE_VIEWS'), centre.indexOf('const CENTRE_IDS')).matchAll(/label:\s*'([^']*)'/g)].map((m) => m[1]);
  tabs.push(...[...centre.matchAll(/id: 'now', label: '([^']*)'/g)].map((m) => m[1]));
  return { groups: new Set(groups.filter(Boolean)), tabs: new Set(tabs) };
}

/** Stale labels in one scenario's text: [{ line, label, kind }]. */
function scan(text, defined = definedLabels()) {
  const found = [];
  text.split('\n').forEach((l, i) => {
    // An anchored name list (or one name) and the count paren, as a regex: ^(A|B) \(  /  ^A \(  ; or a quoted "A (3".
    for (const m of l.matchAll(/\^\(?([A-Z][A-Za-z ]*(?:\|[A-Z][A-Za-z ]*)*)\)? \\\((?!\()|['"`]([A-Z][A-Za-z ]*) \(\d/g)) {
      for (const label of (m[1] ?? m[2]).split('|')) {
        if (!defined.groups.has(label.trim())) found.push({ line: i + 1, label: label.trim(), kind: 'group' });
      }
    }
    // A tab button picked by its text: only a line that speaks of tabs, so another widget's .trim() === 'Checks' is not read as one.
    if (/role=\\?"?tab|\.tabs\b/.test(l)) {
      for (const m of l.matchAll(/\.trim\(\)\s*===\s*(['"])([^'"]+)\1/g)) {
        if (!defined.tabs.has(m[2])) found.push({ line: i + 1, label: m[2], kind: 'tab' });
      }
    }
  });
  return found;
}

/**
 * Stale labels in demos other than the explainer's, found when this guard was added (bw-jtmm) and left for
 * follow-up beads ("file|label"). Remove an entry when its demo is fixed; never add one for a new stale label.
 */
const KNOWN_STALE = new Set([
  'daleSection3.demo.ts|Dispatch',
  'daleSection3.demo.ts|Needs you',
  'daleSection3.demo.ts|Answer',
  'daleSection3.demo.ts|Ready to merge',
  'daleSections02.demo.ts|Dispatch',
]);

function checkDir(dir) {
  const defined = definedLabels();
  const out = [];
  for (const f of fs.readdirSync(dir).filter((n) => /\.demo\.ts$/.test(n)).sort()) {
    for (const s of scan(fs.readFileSync(path.join(dir, f), 'utf8'), defined)) {
      if (!KNOWN_STALE.has(`${f}|${s.label}`)) out.push({ file: f, ...s });
    }
  }
  return out;
}

if (require.main === module) {
  const dir = path.resolve(process.argv[2] || path.join(root, 'src', 'test', 'demo'));
  const bad = checkDir(dir);
  for (const b of bad) console.error(`${b.file}:${b.line}: "${b.label}" is not a defined ${b.kind} label; import it from the source`);
  process.exit(bad.length ? 1 : 0);
}

module.exports = { definedLabels, scan, checkDir };
