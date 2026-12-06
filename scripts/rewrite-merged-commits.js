#!/usr/bin/env node
'use strict';

/*
 * Points every merged bead at its commit in the public history (bw-vbsy.9).
 *
 *   node scripts/rewrite-merged-commits.js --repo <repo with the bead store> --map <commit-map.txt> [--apply]
 *
 * The history rewrite (scripts/public-history.js, bw-vbsy.7) changes every commit id and writes commit-map.txt:
 * "<old id> <new id>" per line (git filter-repo's own table, header line allowed). For each bead carrying a
 * `merged_commit` this writes the new id under `merged_commit` and keeps the old id under `merged_commit_old`, so
 * the readers that take `merged_commit` as an id in the repo's history (the kit's close guard,
 * scripts/dispatch/check-merged-commits.js, scripts/metrics) keep working unchanged: they read the same key and now
 * find a commit that exists. Nothing reads `merged_commit_old`; it is the record of what the bead said before the cut.
 *
 * A bead whose commit is not in the table, or which the rewrite dropped (new id all zeros), is LISTED and left as
 * it is: never guessed.
 *
 * Without --apply nothing is written: it reports the counts and the list. Run that against a copy of the store first
 * (a clone of the source repo, or `cp -r` of the working repo's .beads), then rerun with --apply on the live one as
 * the step in the cut. Rerunning is safe: a bead already rewritten (its `merged_commit_old` maps to its current
 * `merged_commit`) is counted as done and not touched again.
 *
 * Exit 0 when every bead with a merged_commit is, or was just made, rewritten; 1 when any is listed; 2 on usage error.
 */

const fs = require('fs');
const { runBd } = require('../kit/hooks/lib/bd-common');

const OLD_KEY = 'merged_commit_old';
const ZERO = /^0+$/;

/** Parses filter-repo's commit-map text into a Map of old id -> new id (lowercase). */
function parseCommitMap(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{7,64})\s+([0-9a-f]{7,64})\s*$/i.exec(line.trim());
    if (m) map.set(m[1].toLowerCase(), m[2].toLowerCase());
  }
  return map;
}

/** Every bead (any status) carrying a merged_commit, as `{id, commit, old}`. */
function beadsWithMergedCommit(repo) {
  const { out } = runBd(['list', '--all', '--has-metadata-key', 'merged_commit', '--limit', '0', '--json', '-C', repo], { maxBuffer: 512 * 1024 * 1024 });
  const parsed = JSON.parse(out || '[]');
  return (Array.isArray(parsed) ? parsed : [])
    .filter((b) => b && typeof b.metadata?.merged_commit === 'string' && b.metadata.merged_commit !== '')
    .map((b) => ({ id: b.id, commit: b.metadata.merged_commit.toLowerCase(), old: typeof b.metadata[OLD_KEY] === 'string' ? b.metadata[OLD_KEY].toLowerCase() : undefined }));
}

/** The table's entry for `commit`: exact id, else the one id it is an unambiguous prefix of. */
function lookup(map, commit) {
  if (map.has(commit)) return { oldId: commit, newId: map.get(commit) };
  const hits = [...map.keys()].filter((k) => k.startsWith(commit));
  return hits.length === 1 ? { oldId: hits[0], newId: map.get(hits[0]) } : undefined;
}

/**
 * Decides, without writing, what to do with each bead: `rewrite` ({id, oldId, newId}), `done` (already rewritten)
 * or `listed` ({id, commit, why}).
 */
function plan(beads, map) {
  const out = { rewrite: [], done: [], listed: [] };
  for (const b of beads) {
    if (b.old !== undefined && lookup(map, b.old)?.newId === b.commit) {
      out.done.push(b);
      continue;
    }
    const hit = lookup(map, b.commit);
    if (hit === undefined) {
      const ambiguous = [...map.keys()].filter((k) => k.startsWith(b.commit)).length > 1;
      out.listed.push({ id: b.id, commit: b.commit, why: ambiguous ? 'abbreviated id matches more than one commit in the table' : 'commit not in the table' });
    } else if (ZERO.test(hit.newId)) {
      out.listed.push({ id: b.id, commit: b.commit, why: 'commit dropped by the rewrite' });
    } else {
      out.rewrite.push({ id: b.id, oldId: hit.oldId, newId: hit.newId });
    }
  }
  return out;
}

function writeOne(repo, r) {
  runBd(['update', r.id, '--set-metadata', `merged_commit=${r.newId}`, '--set-metadata', `${OLD_KEY}=${r.oldId}`, '-C', repo]);
}

/** Runs it. `apply` false is a dry run. Returns the counts and the listed beads. */
function rewriteMergedCommits({ repo, map, apply = false }) {
  const beads = beadsWithMergedCommit(repo);
  const p = plan(beads, map);
  const failed = [];
  if (apply) {
    for (const r of p.rewrite) {
      try {
        writeOne(repo, r);
      } catch (e) {
        failed.push({ id: r.id, commit: r.oldId, why: `bd update failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` });
      }
    }
  }
  const rewritten = apply ? p.rewrite.length - failed.length : 0;
  return {
    total: beads.length,
    rewritten,
    wouldRewrite: apply ? 0 : p.rewrite.length,
    alreadyDone: p.done.length,
    listed: [...p.listed, ...failed],
  };
}

function parseArgs(argv) {
  const out = { repo: process.cwd(), map: undefined, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') out.repo = argv[++i];
    else if (a === '--map') out.map = argv[++i];
    else if (a === '--apply') out.apply = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!out.map) throw new Error('--map <commit-map.txt> is required');
  return out;
}

function main(argv) {
  const args = parseArgs(argv);
  const map = parseCommitMap(fs.readFileSync(args.map, 'utf8'));
  if (map.size === 0) throw new Error(`${args.map} holds no old/new commit pairs`);
  const r = rewriteMergedCommits({ repo: args.repo, map, apply: args.apply });
  const did = args.apply ? `${r.rewritten} rewritten` : `${r.wouldRewrite} would be rewritten (dry run, nothing written)`;
  console.log(`${r.total} bead(s) with a merged_commit: ${did}, ${r.alreadyDone} already rewritten, ${r.listed.length} listed`);
  for (const l of r.listed) console.log(`  ${l.id} ${l.commit} ${l.why}`);
  process.exit(r.listed.length === 0 ? 0 : 1);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`rewrite-merged-commits: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}

module.exports = { parseCommitMap, plan, rewriteMergedCommits, OLD_KEY };
