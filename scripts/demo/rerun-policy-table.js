#!/usr/bin/env node
'use strict';

/*
 * The before/after table of the rerun-policy demo (bw-unfy.9), generated from a runs.jsonl
 * (scripts/test-log.js's shared log): the lines the demo's real merge queue wrote.
 *
 *   node scripts/demo/rerun-policy-table.js <runs.jsonl> [--write <README.md>]
 *
 * Three kinds of line are read, none of them guessed at:
 *   - a `demo-landing` line per bead: { scene, variant: 'before'|'after', bead, readyAt, mergedAt };
 *   - the gate runs the queue started, tagged with the beads they covered (`tag.beads`, a batch lists several);
 *   - a skipped rerun (`rerunSkipped`, durationMs 0): nothing ran, the line says why.
 * Per scene and variant: rerun time (the summed durationMs of the distinct runs that covered its beads), the
 * number of gate runs and skipped reruns, and merge latency (Ready to merge -> Merged: first readyAt to last mergedAt).
 */

const fs = require('node:fs');

function readLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* one bad line never blanks the table */
    }
  }
  return out;
}

/** Rows keyed by scene, each with a `before` and `after` cell (undefined when the scene has no such variant). */
function summarise(lines) {
  const landing = lines.filter((l) => l.tier === 'demo-landing');
  const cells = new Map(); // `${scene}/${variant}` -> cell
  const sceneOf = new Map(); // bead -> key
  for (const l of landing) {
    const key = `${l.scene}/${l.variant}`;
    sceneOf.set(l.bead, key);
    const c = cells.get(key) ?? { scene: l.scene, title: l.title, variant: l.variant, beads: 0, rerunMs: 0, gateRuns: 0, skipped: 0, first: Infinity, last: -Infinity };
    c.beads += 1;
    c.first = Math.min(c.first, Date.parse(l.readyAt));
    c.last = Math.max(c.last, Date.parse(l.mergedAt));
    cells.set(key, c);
  }
  for (const l of lines) {
    if (l.tier === 'demo-landing') continue;
    // appendRun spreads the run tag, so a line carries `beads` at its top level (`tag.beads` only in a hand-written one).
    const key = (l.beads ?? l.tag?.beads ?? []).map((b) => sceneOf.get(b)).find((k) => k !== undefined);
    if (key === undefined) continue;
    const c = cells.get(key);
    if (l.rerunSkipped !== undefined) c.skipped += 1;
    else {
      c.gateRuns += 1;
      c.rerunMs += l.durationMs;
    }
  }
  const scenes = new Map();
  for (const c of cells.values()) {
    const row = scenes.get(c.scene) ?? { scene: c.scene, title: c.title };
    row[c.variant] = { beads: c.beads, rerunMs: c.rerunMs, gateRuns: c.gateRuns, skipped: c.skipped, latencyMs: c.last - c.first };
    scenes.set(c.scene, row);
  }
  return [...scenes.values()].sort((a, b) => String(a.scene).localeCompare(String(b.scene)));
}

function fmt(ms) {
  if (ms === undefined) return 'n/a';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

const runs = (c) => (c === undefined ? 'n/a' : `${c.gateRuns} run${c.gateRuns === 1 ? '' : 's'}${c.skipped ? `, ${c.skipped} skipped` : ''}`);

function render(rows) {
  const head = ['| Scene | Rerun time before | Rerun time after | Gate runs before | Gate runs after | Merge latency before | Merge latency after |', '| --- | --- | --- | --- | --- | --- | --- |'];
  const body = rows.map(
    (r) => `| ${r.scene}. ${r.title} | ${fmt(r.before?.rerunMs)} | ${fmt(r.after?.rerunMs)} | ${runs(r.before)} | ${runs(r.after)} | ${fmt(r.before?.latencyMs)} | ${fmt(r.after?.latencyMs)} |`,
  );
  return [...head, ...body].join('\n');
}

function main(argv) {
  const file = argv[0];
  if (!file) throw new Error('usage: rerun-policy-table.js <runs.jsonl> [--write <README.md>]');
  const table = render(summarise(readLines(fs.readFileSync(file, 'utf8'))));
  const w = argv.indexOf('--write');
  if (w === -1) {
    console.log(table);
    return;
  }
  const target = argv[w + 1];
  const text = fs.readFileSync(target, 'utf8');
  const start = '<!-- table:start -->';
  const end = '<!-- table:end -->';
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  if (a === -1 || b === -1) throw new Error(`${target} has no ${start} ... ${end} block`);
  fs.writeFileSync(target, `${text.slice(0, a + start.length)}\n${table}\n${text.slice(b)}`);
  console.log(`table written into ${target}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { readLines, summarise, render, fmt };
