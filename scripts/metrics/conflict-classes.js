#!/usr/bin/env node
'use strict';
/**
 * Conflict classes (bw-yjdk.6): for each rebase conflict the merge queue logged (event kind `conflict`),
 * which earlier-merged bead did it collide with, and how are the two beads related? The answer decides
 * the fix: across epics -> bw-mafk (wait queue); same epic, unpooled -> /plan-epic's overlap step;
 * same epic, pooled -> a pool:plan-* enforcement bug.
 *
 *   node scripts/metrics/conflict-classes.js <issues.jsonl> [--repo <dir>] [--out <file.json>]
 *
 * The path is required (never the live store; docs/testing.md). `--repo` is the git checkout holding the
 * `merged_commit`s (default: the current directory).
 *
 * Method:
 *  - Merge time of a bead = its `state merged` event, else `closed_at`; only beads with `metadata.merged_commit`.
 *  - For a conflict event at time T on bead B touching files F: candidates are the other merged beads that
 *    merged before T and whose merged_commit diff touches a file in F. The partner is the most recently
 *    merged candidate (the conflict arose against what main last gained). Ties: later `merged_commit` listing order.
 *  - Class of the pair: both have a parent and it is the same -> `same-epic-pooled` when they share a
 *    `pool:plan-*` label, else `same-epic-unpooled`; both have parents that differ -> `across-epics`;
 *    either has no parent -> `no-epic`.
 *  - Unattributable (never guessed): the conflict event has no files, no candidate touched them, or the
 *    bead's commit could not be read from the repo (counted separately as `commitsMissing`).
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseEvent } = require('./harness-baseline.js');

const CLASSES = ['same-epic-pooled', 'same-epic-unpooled', 'across-epics', 'no-epic', 'unattributable'];

/** Direct parent id: a parent-child dependency, else none. */
function parentOf(bead) {
  const dep = (bead.dependencies || []).find((d) => d.type === 'parent-child' && d.issue_id === bead.id);
  return dep ? dep.depends_on_id : null;
}

const poolsOf = (bead) => (bead.labels || []).filter((l) => typeof l === 'string' && l.startsWith('pool:plan-'));

/** Class of a pair of beads. */
function classify(a, b) {
  const pa = parentOf(a);
  const pb = parentOf(b);
  if (!pa || !pb) return 'no-epic';
  if (pa !== pb) return 'across-epics';
  const pools = new Set(poolsOf(a));
  return poolsOf(b).some((p) => pools.has(p)) ? 'same-epic-pooled' : 'same-epic-unpooled';
}

/** Files a commit touched, via git; null when the commit cannot be read. */
function gitFiles(repo, sha) {
  try {
    const out = execFileSync('git', ['-C', repo, 'show', '--name-only', '--format=', sha], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    return out.split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * @param beads parsed issues.jsonl rows
 * @param filesOf (sha) => string[] | null, injectable so tests need no repo
 */
function classifyConflicts(beads, filesOf) {
  const byId = new Map(beads.map((b) => [b.id, b]));
  const merged = [];
  for (const b of beads) {
    const sha = b.metadata && b.metadata.merged_commit;
    if (!sha) continue;
    const events = (b.comments || []).map((c) => parseEvent(c && c.text)).filter(Boolean);
    const ev = events.find((e) => e.kind === 'state' && e.to === 'merged');
    const at = Date.parse(ev ? ev.at : b.closed_at || '');
    if (Number.isNaN(at)) continue;
    merged.push({ bead: b, sha, at, files: null });
  }
  let commitsMissing = 0;
  const filesFor = (m) => {
    if (!m.loaded) {
      m.loaded = true;
      m.files = filesOf(m.sha);
      if (m.files === null) commitsMissing++;
    }
    return m.files || [];
  };

  const rows = [];
  for (const b of beads) {
    for (const c of (b.comments || []).map((x) => parseEvent(x && x.text)).filter((e) => e && e.kind === 'conflict')) {
      const t = Date.parse(c.at);
      const wanted = new Set(c.files || []);
      let best = null;
      if (wanted.size) {
        for (const m of merged) {
          if (m.bead.id === b.id || m.at > t) continue;
          if (best && m.at <= best.at) continue;
          if (filesFor(m).some((f) => wanted.has(f))) best = m;
        }
      }
      rows.push({ bead: b.id, at: c.at, files: [...wanted], partner: best ? best.bead.id : null, class: best ? classify(b, byId.get(best.bead.id)) : 'unattributable' });
    }
  }
  const counts = Object.fromEntries(CLASSES.map((k) => [k, 0]));
  for (const r of rows) counts[r.class]++;
  const dates = rows.map((r) => r.at).sort();
  return { total: rows.length, counts, commitsMissing, window: dates.length ? { first: dates[0], last: dates[dates.length - 1] } : null, rows };
}

function main(argv) {
  const args = argv.slice(2);
  const take = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    return args.splice(i, 2)[1];
  };
  const out = take('--out');
  const repo = take('--repo') || process.cwd();
  if (!args.length) {
    process.stderr.write('usage: node scripts/metrics/conflict-classes.js <issues.jsonl> [--repo dir] [--out file.json]\nThe issues.jsonl path is required; this never reads the live store by default.\n');
    return 2;
  }
  const beads = fs.readFileSync(args[0], 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const r = classifyConflicts(beads, (sha) => gitFiles(repo, sha));
  if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(r, null, 2) + '\n');
  const lines = [`Conflict events: ${r.total}${r.window ? ` (${r.window.first.slice(0, 10)} to ${r.window.last.slice(0, 10)})` : ''}; ${r.commitsMissing} merged commits unreadable`];
  for (const k of CLASSES) lines.push(`${k.padEnd(20)} ${r.counts[k]}`);
  process.stdout.write(lines.join('\n') + '\n');
  if (process.env.BW_VERBOSE) for (const row of r.rows) process.stdout.write(`${row.at} ${row.bead} <- ${row.partner || '?'} ${row.class}\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv));

module.exports = { classify, classifyConflicts, parentOf, CLASSES };
