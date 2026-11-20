#!/usr/bin/env node
'use strict';
/**
 * Criteria language (bw-cwtp.1, epic bw-cwtp; docs/design/criteria-language.md): the measurable half of the
 * readable-acceptance-criteria rubric. Per criterion: words, file paths named, code identifiers named, and
 * whether it makes a claim about something a user sees or does.
 *
 *   node scripts/metrics/criteria-language.js [--last N] [--until YYYY-MM-DD] [--file issues.jsonl] [--json]
 *
 * Beads: the newest N by `created_at` (ties by id, so input order never matters; default 100), optionally only
 * those created on or before `--until`, which pins the set so a later run reproduces an earlier one. Source is
 * `bd list --all --json --limit 0`, or `--file` (an issues.jsonl export, or a JSON array; docs/testing.md: tests
 * and fixtures use a file, never the live store).
 *
 * Criteria split with the kit's `criteriaOf` (kit/hooks/lib/handoff.js, the rule src/dispatch/verify.ts shares):
 * the rewrite format must stay one line per criterion, so its numbers do not shift.
 *
 * The counts are heuristics, deliberately simple and fixed so a rerun gives the same numbers; they measure
 * change over time, not truth about one criterion (the rubric does that).
 */
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const { criteriaOf } = require('../../kit/hooks/lib/handoff.js');

const PATH_RE = /(?:[\w.-]+\/)+[\w.-]+|\b[\w-]+\.(?:ts|tsx|js|mjs|json|jsonl|md|html|css|yml|yaml|sh)\b/g;
const CAMEL_RE = /\b[a-z][a-z0-9]*[A-Z]\w*\b/g;
const SNAKE_RE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const TICKED_RE = /`([A-Za-z_][\w.]*(?:\(\))?)`/g;
// A person as the subject of something seen or done ("the user sees", "an engineer can click"), or what is on their screen.
const USER_RE = /\b(?:users?|engineers?|pms?|reader|people|someone)\s+(?:\w+\s+)?(?:sees?|can|clicks?|presses|opens?|reads?|picks?|types?|gets?|finds?|knows?)\b|\bon (?:the |their )?screen\b|\bvisible to (?:the )?user\b/i;

/** One criterion's measures. A path or identifier named twice counts once. */
function measureCriterion(text) {
  const paths = new Set((text.match(PATH_RE) || []).map((p) => p.replace(/\.+$/, '')));
  // Identifiers are looked for outside the paths, so `verify.ts` or `a_b/c.ts` is not also an identifier.
  const rest = text.replace(PATH_RE, ' ');
  const ids = new Set([...(rest.match(CAMEL_RE) || []), ...(rest.match(SNAKE_RE) || [])]);
  for (const m of rest.matchAll(TICKED_RE)) ids.add(m[1].replace(/\(\)$/, ''));
  return {
    words: text.split(/\s+/).filter(Boolean).length,
    paths: paths.size,
    identifiers: ids.size,
    userFacing: USER_RE.test(text),
  };
}

/** The newest `n` beads (by created_at, then id), only those created on or before `until` (YYYY-MM-DD) if given. */
function selectLast(beads, n, until) {
  const cut = until ? `${until}￿` : undefined;
  return beads
    .filter((b) => cut === undefined || String(b.created_at || '') <= cut)
    .sort((a, b) => {
      const ca = String(a.created_at || '');
      const cb = String(b.created_at || '');
      return ca === cb ? (a.id < b.id ? -1 : 1) : ca < cb ? 1 : -1;
    })
    .slice(0, n);
}

function summarize(beads) {
  const words = [];
  let withPath = 0;
  let withIdentifier = 0;
  let userFacing = 0;
  for (const bead of beads) {
    for (const text of criteriaOf(bead.acceptance_criteria)) {
      const m = measureCriterion(text);
      words.push(m.words);
      if (m.paths > 0) withPath++;
      if (m.identifiers > 0) withIdentifier++;
      if (m.userFacing) userFacing++;
    }
  }
  words.sort((a, b) => a - b);
  const mid = words.length >> 1;
  const medianWords = words.length === 0 ? 0 : words.length % 2 ? words[mid] : Math.floor((words[mid - 1] + words[mid]) / 2);
  return { beads: beads.length, criteria: words.length, medianWords, withPath, withIdentifier, userFacing };
}

function render(s) {
  return `${s.beads} beads, ${s.criteria} criteria, median ${s.medianWords} words; ${s.withPath} name a file path, ${s.withIdentifier} a code identifier, ${s.userFacing} say what a user sees or does.\n`;
}

function loadBeads(file) {
  if (file) {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw.startsWith('[') ? JSON.parse(raw) : raw.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  }
  const r = spawnSync('bd', ['list', '--all', '--json', '--limit', '0'], { encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`bd list failed: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout || '[]');
}

function main(argv) {
  const args = argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const last = Number(opt('--last') ?? 100);
  if (!Number.isInteger(last) || last < 1) {
    console.error('usage: node scripts/metrics/criteria-language.js [--last N] [--until YYYY-MM-DD] [--file issues.jsonl] [--json]');
    return 2;
  }
  const summary = summarize(selectLast(loadBeads(opt('--file')), last, opt('--until')));
  process.stdout.write(args.includes('--json') ? `${JSON.stringify(summary)}\n` : render(summary));
  return 0;
}

if (require.main === module) process.exit(main(process.argv));

module.exports = { criteriaOf, measureCriterion, selectLast, summarize, render };
