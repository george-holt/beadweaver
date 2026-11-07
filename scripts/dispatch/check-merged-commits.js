#!/usr/bin/env node
'use strict';

/*
 * R8 of docs/design/main-authority.md (bw-mjzh.1): every closed bead's `merged_commit` must be an ancestor of the
 * integration ref `refs/beadweaver/<main>`, so adopting the ref invalidates no recorded land. Read-only against the
 * bead store and the repo.
 *
 * Usage: node scripts/dispatch/check-merged-commits.js [--repo <path>] [--main <branch>, default: the repo's main branch] [--bootstrap]
 *
 * --bootstrap creates the ref when it is missing (one fetch of origin/<main>, local <main> without an origin),
 * the same seeding src/dispatch/landedRef.ts does at activation; without it a missing ref is an error.
 *
 * Prints one line of counts and one line per bead that is not an ancestor (or whose commit is unknown to the
 * clone). Exit 0 when every closed bead's merged_commit is on the ref, 1 when any is not, 2 on a usage or
 * environment error.
 */

const { execFileSync } = require('child_process');
const { runBd } = require('../../kit/hooks/lib/bd-common');
const { resolveMainBranch } = require('../../kit/hooks/lib/main-branch');

function parseArgs(argv) {
  const out = { repo: process.cwd(), main: /** @type {string | undefined} */ (undefined), bootstrap: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') out.repo = argv[++i];
    else if (a === '--main') out.main = argv[++i];
    else if (a === '--bootstrap') out.bootstrap = true;
    else throw new Error(`check-merged-commits: unknown argument ${a}`);
  }
  return out;
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitOk(repo, args) {
  try {
    git(repo, args);
    return true;
  } catch {
    return false;
  }
}

function readRef(repo, ref) {
  try {
    return git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    return undefined;
  }
}

function bootstrap(repo, ref, main) {
  let seed;
  if (gitOk(repo, ['remote', 'get-url', 'origin'])) {
    git(repo, ['fetch', 'origin', main]);
    seed = git(repo, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']);
  } else {
    seed = git(repo, ['rev-parse', '--verify', `refs/heads/${main}^{commit}`]);
  }
  git(repo, ['update-ref', ref, seed, '0000000000000000000000000000000000000000']);
  return seed;
}

/** Closed beads carrying a merged_commit, as `{id, commit}`. */
function closedMerged(repo) {
  const { out } = runBd(['list', '--all', '--status', 'closed', '--has-metadata-key', 'merged_commit', '--limit', '0', '--brief', '--json', '-C', repo], { maxBuffer: 256 * 1024 * 1024 });
  const parsed = JSON.parse(out || '[]');
  return (Array.isArray(parsed) ? parsed : [])
    .filter((b) => b && b.status === 'closed' && typeof b.metadata?.merged_commit === 'string' && b.metadata.merged_commit !== '')
    .map((b) => ({ id: b.id, commit: b.metadata.merged_commit }));
}

/**
 * Splits `beads` into those whose commit is an ancestor of `ref` and the rest; `unknown` are the rest whose
 * commit this clone does not have at all.
 */
function classify(repo, ref, beads) {
  const onRef = [];
  const missing = [];
  for (const b of beads) {
    if (!gitOk(repo, ['cat-file', '-e', `${b.commit}^{commit}`])) {
      missing.push({ ...b, why: 'commit unknown to this clone' });
    } else if (gitOk(repo, ['merge-base', '--is-ancestor', b.commit, ref])) {
      onRef.push(b);
    } else {
      missing.push({ ...b, why: 'not an ancestor of the ref' });
    }
  }
  return { onRef, missing };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  args.main ??= resolveMainBranch(args.repo) ?? 'main'; // the repo's own default branch (bw-ktag), not a literal main
  const ref = `refs/beadweaver/${args.main}`;
  let tip = readRef(args.repo, ref);
  if (tip === undefined) {
    if (!args.bootstrap) {
      console.error(`check-merged-commits: ${ref} does not exist; rerun with --bootstrap to create it`);
      process.exit(2);
    }
    tip = bootstrap(args.repo, ref, args.main);
    console.log(`bootstrapped ${ref} at ${tip}`);
  }
  const beads = closedMerged(args.repo);
  const { onRef, missing } = classify(args.repo, ref, beads);
  console.log(`${ref} at ${tip}: ${beads.length} closed bead(s) with a merged_commit, ${onRef.length} on the ref, ${missing.length} not`);
  for (const m of missing) console.log(`  ${m.id} ${m.commit} ${m.why}`);
  process.exit(missing.length === 0 ? 0 : 1);
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(`check-merged-commits: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}

module.exports = { classify, closedMerged };
