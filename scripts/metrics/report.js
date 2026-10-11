#!/usr/bin/env node
'use strict';
/**
 * Weekly attention report (bw-vayz.5): manual (/bead) and dispatched beads side by side, per ISO week.
 *
 *   npm run metrics -- <repo>...
 *
 * Reads each repo's store (`bd list --all --json`; `bd comments` only for beads with comment_count > 0),
 * the bw-event comments (docs/design/conventions.md "Event log") and the transcript windows of
 * scripts/metrics/transcripts.js. Read-only. Prints aggregates only: no transcript text, bead title,
 * description or comment text.
 *
 * Definitions. Path: dispatched when the bead has dispatch_sling or dispatch_session metadata or a sling
 * event, else manual. Week: of closed_at for a landed (closed) bead; an unlanded bead sits in the week of
 * its sling event, else started_at, else created_at. Per-bead columns (touches, denials, cost) average
 * over the landed beads that have transcript windows. Counts (unprompted, stuck, releases, verify fails)
 * are week totals over landed beads. Touches: manual = human turns; dispatched = verb events plus human
 * turns. Unprompted = verb events with prompted:false; stuck = unprompted + reconcile events. Releases =
 * windows closed by bd-session-release. Land rate (dispatched) = landed / all dispatched beads of the week.
 * Hours: from the sling event (dispatched) or started_at to the first state:needs-merge event, and to
 * closed_at; medians. A column with nothing to compute from prints "no data"; a "~" after a cost marks
 * an approximate transcript split.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readFiles } = require('./transcripts.js');

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state']);
const NO_DATA = 'no data';
const COLUMNS = ['week', 'path', 'landed', 'touches/bead', 'unprompted', 'stuck', 'releases', 'land rate', 'verify fails', 'h to ready', 'h to closed', 'denials/bead', 'cost/bead'];

/** The event a comment carries, or undefined (same rules as parseEvent in src/dispatch/events.ts). */
function parseEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  let b;
  try {
    b = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return undefined;
  if (b.v !== 1 || typeof b.at !== 'string' || typeof b.kind !== 'string' || !KINDS.has(b.kind)) return undefined;
  return b;
}

/** ISO-8601 week of an instant, "YYYY-Www" (UTC). */
function isoWeek(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const year = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const fixed = (n, d) => (n === null ? NO_DATA : n.toFixed(d));

function analyse(bead, comments, wins) {
  const events = (comments || []).flatMap((t) => parseEvent(t) || []).sort((a, b) => a.at.localeCompare(b.at));
  const meta = bead.metadata || {};
  const sling = events.find((e) => e.kind === 'sling');
  const dispatched = !!(meta.dispatch_sling || meta.dispatch_session || sling);
  const landed = bead.status === 'closed' && !!bead.closed_at;
  const winStarts = wins.map((w) => ms(w.startTs)).filter((n) => !Number.isNaN(n));
  const start = ms(sling && sling.at) || ms(bead.started_at) || (winStarts.length ? Math.min(...winStarts) : NaN);
  const ready = events.find((e) => e.kind === 'state' && e.to === 'needs-merge');
  const when = landed ? bead.closed_at : (sling && sling.at) || bead.started_at || bead.created_at;
  const costed = wins.filter((w) => typeof w.costUSD === 'number');
  return {
    dispatched,
    landed,
    week: when ? isoWeek(when) : null,
    events,
    hasWins: wins.length > 0,
    humanTurns: sum(wins.map((w) => w.humanTurns)),
    denials: sum(wins.map((w) => w.hookDenials)),
    releases: wins.filter((w) => w.closedBy === 'bd-session-release').length,
    cost: costed.length ? sum(costed.map((w) => w.costUSD)) : null,
    approx: costed.some((w) => w.costBasis !== 'exact'),
    hToReady: ready && !Number.isNaN(start) ? (ms(ready.at) - start) / 3600000 : null,
    hToClosed: landed && !Number.isNaN(start) ? (ms(bead.closed_at) - start) / 3600000 : null,
  };
}

function summarise(week, pathName, items) {
  const landed = items.filter((i) => i.landed);
  const withWins = landed.filter((i) => i.hasWins);
  const evs = landed.flatMap((i) => i.events);
  const hasEvents = evs.length > 0;
  const disp = pathName === 'dispatched';
  const verbs = evs.filter((e) => e.kind === 'verb');
  const unprompted = verbs.filter((e) => e.prompted === false).length;

  let touches = null;
  if (!disp) touches = withWins.length ? sum(withWins.map((i) => i.humanTurns)) / withWins.length : null;
  else if (hasEvents) touches = (verbs.length + sum(withWins.map((i) => i.humanTurns))) / landed.length;

  const fails = {};
  for (const e of evs) if (e.kind === 'verify') for (const n of e.failed || []) fails[n] = (fails[n] || 0) + 1;
  const failText = Object.keys(fails).sort().map((n) => `${n}:${fails[n]}`).join(' ');
  const costed = withWins.filter((i) => i.cost !== null);
  const cost = mean(costed.map((i) => i.cost));

  return {
    week,
    path: pathName,
    landed: String(landed.length),
    'touches/bead': fixed(touches, 1),
    unprompted: disp && hasEvents ? String(unprompted) : NO_DATA,
    stuck: disp && hasEvents ? String(unprompted + evs.filter((e) => e.kind === 'reconcile').length) : NO_DATA,
    releases: withWins.length ? String(sum(landed.map((i) => i.releases))) : NO_DATA,
    'land rate': disp ? `${Math.round((100 * landed.length) / items.length)}%` : NO_DATA,
    'verify fails': disp && evs.some((e) => e.kind === 'verify') ? failText || 'none' : NO_DATA,
    'h to ready': fixed(median(landed.map((i) => i.hToReady).filter((n) => n !== null)), 1),
    'h to closed': fixed(median(landed.map((i) => i.hToClosed).filter((n) => n !== null)), 1),
    'denials/bead': fixed(mean(withWins.map((i) => i.denials)), 1),
    'cost/bead': cost === null ? NO_DATA : cost.toFixed(2) + (costed.some((i) => i.approx) ? '~' : ''),
  };
}

/** The table for one repo: {beads: bd list rows, comments: {id: [comment text]}, windows: transcript windows}. */
function report({ beads, comments = {}, windows = [] }) {
  const winsOf = new Map();
  for (const w of windows) winsOf.set(w.beadId, (winsOf.get(w.beadId) || []).concat(w));
  const groups = new Map();
  for (const b of beads) {
    const a = analyse(b, comments[b.id], winsOf.get(b.id) || []);
    if (!a.week) continue;
    const key = `${a.week}\t${a.dispatched ? 'dispatched' : 'manual'}`;
    groups.set(key, (groups.get(key) || []).concat(a));
  }
  const rows = [...groups.keys()].sort().map((k) => summarise(...k.split('\t'), groups.get(k)));
  if (!rows.length) return 'no beads\n';
  const width = COLUMNS.map((c) => Math.max(c.length, ...rows.map((r) => r[c].length)));
  const line = (get) => COLUMNS.map((c, i) => get(c).padEnd(width[i])).join('  ').trimEnd();
  return [line((c) => c), ...rows.map((r) => line((c) => r[c]))].join('\n') + '\n';
}

function bd(repo, args) {
  const r = spawnSync('bd', args, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32' /* bd is a .cmd shim there; args are fixed words and bead ids */ });
  if (r.status !== 0) throw new Error(`bd ${args[0]} failed in ${repo}: ${(r.stderr || '').split('\n')[0]}`);
  return JSON.parse(r.stdout);
}

/** Transcript files of a repo: its own project dir plus its worktrees' (the slug of the path is a prefix). */
function transcriptFiles(repo) {
  const root = path.join(os.homedir(), '.claude', 'projects');
  const slug = path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((d) => d.toLowerCase() === slug.toLowerCase() || d.toLowerCase().startsWith(slug.toLowerCase() + '-')) /* drive letter case differs */
    .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(root, d, f)));
}

function loadRepo(repo) {
  const beads = bd(repo, ['list', '--all', '--json', '--limit', '0']);
  const comments = {};
  for (const b of beads) if (b.comment_count > 0) comments[b.id] = bd(repo, ['comments', b.id, '--json']).map((c) => c.text);
  return { beads, comments, windows: readFiles(transcriptFiles(repo)) };
}

if (require.main === module) {
  const repos = process.argv.slice(2);
  if (!repos.length) {
    console.error('usage: npm run metrics -- <repo>...');
    process.exit(2);
  }
  for (const repo of repos) {
    console.log(`${path.resolve(repo)}\n${report(loadRepo(repo))}`);
  }
}

module.exports = { report, parseEvent, isoWeek };
