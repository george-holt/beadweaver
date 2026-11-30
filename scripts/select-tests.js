#!/usr/bin/env node
'use strict';
/**
 * bw-qhkb.4: which integration tests can a change affect?
 *
 *   node scripts/select-tests.js [--json] [--since <ref>] [<changed file> ...]
 *
 * With no files and no --since, the changed set is `git diff --name-only main...HEAD` plus uncommitted changes.
 * Prints each selected test file with the reason it was picked, or `everything` when a changed file could not be
 * placed. Verify and the merge queue call `select` (bw-qhkb.5); exit 0 always (it is a selector, not a check).
 *
 * The tiers it selects from (paths relative to the repo root, forward slashes):
 *   host (bw-qhkb.5) src/test/suite/**.test.ts that load vscode, found by the compiled walk (unit-vscode-walk.js);
 *                  needs out/ built, else every change that is not prose selects everything
 *   git-bd         src/test/integration/**.test.ts and src/test/contracts/**.test.ts
 *   kit            kit/test/test-*.js
 *   tooling        scripts/**.test.js
 *
 * Rules, in order, for each changed file:
 *   1. docs, film, media and prose (docs/, video/, film/, media/, images/, *.md, LICENSE): selects nothing.
 *   2. A test file in one of the three tiers selects itself (a deleted one is skipped: there is nothing to run).
 *   3. Shared test helpers (src/test/ outside integration/ and contracts/, other than demo/bench/spike, which no
 *      integration test imports): selects everything.
 *   4. kit/ (not a kit test): selects every kit test, by path prefix.
 *   5. Any other code file in the import graph (src, webview, scripts, kit .ts/.js): selects each test that reaches
 *      it through relative imports/requires, plus the test file beside a changed scripts/ file (scripts/x.js ->
 *      scripts/x.test.js). A code file that is in no test's reach selects nothing.
 *   6. Anything else (package.json, lockfile, tsconfig*, esbuild.js, an unknown top-level file, or a code file
 *      missing from the graph): selects everything. Fail safe.
 * The core (`selectTests`) is pure: it takes the changed list, the test universe and the import graph.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

const PROSE_RE = /^(docs|video|film|media|images)\/|\.md$|^LICENSE$/;
const SUITE_TEST_RE = /^src\/test\/suite\/.*\.test\.ts$/;
const INTEGRATION_TEST_RE = /^src\/test\/(integration|contracts)\/.*\.test\.ts$/;
const KIT_TEST_RE = /^kit\/test\/test-[^/]*\.js$/;
const TOOLING_TEST_RE = /^scripts\/.*\.test\.js$/;
const CODE_RE = /\.(ts|tsx|js|mjs|cjs)$/;

/** `host` only for a suite file in `hostFiles`; a vscode-free suite file is a unit test, which `npm test` always runs. */
function tierOf(file, hostFiles = []) {
  if (SUITE_TEST_RE.test(file)) return hostFiles.includes(file) ? 'host' : 'unit';
  if (INTEGRATION_TEST_RE.test(file)) return 'integration';
  if (KIT_TEST_RE.test(file)) return 'kit';
  if (TOOLING_TEST_RE.test(file)) return 'tooling';
  return null;
}

function isSharedTestHelper(file) {
  if (!file.startsWith('src/test/')) return false;
  if (/^src\/test\/(demo|bench|spike)\//.test(file)) return false;
  if (INTEGRATION_TEST_RE.test(file)) return false;
  return true;
}

/**
 * Pure. `changed`: repo-relative paths. `universe`: `{ integration, kit, tooling }` arrays of test paths.
 * `deps`: `{ [file]: string[] }`, direct relative imports of every file in the graph (repo-relative).
 * `exists(file)`: whether a changed path still exists (default true). `universe.host` (optional) lists the suite files
 * that need vscode; `hostUnknown` says they could not be told (out/ not built), so anything not prose selects everything.
 * Returns `{ everything: boolean, everythingBecause: string[], selected: [{ file, tier, reasons: string[] }] }`.
 */
function selectTests({ changed, universe, deps, exists = () => true, hostUnknown = false }) {
  const host = universe.host || [];
  const all = [
    ...host.map((file) => ({ file, tier: 'host' })),
    ...universe.integration.map((file) => ({ file, tier: 'integration' })),
    ...universe.kit.map((file) => ({ file, tier: 'kit' })),
    ...universe.tooling.map((file) => ({ file, tier: 'tooling' })),
  ];
  const picked = new Map(); // file -> { file, tier, reasons }
  const everythingBecause = [];
  const pick = (t, reason) => {
    const row = picked.get(t.file) || { file: t.file, tier: t.tier, reasons: [] };
    if (!row.reasons.includes(reason)) row.reasons.push(reason);
    picked.set(t.file, row);
  };

  // reach[test] = Map(dep file -> chain from the test to it), computed lazily once.
  const reachCache = new Map();
  const reach = (test) => {
    if (reachCache.has(test)) return reachCache.get(test);
    const seen = new Map([[test, [test]]]);
    const queue = [test];
    while (queue.length) {
      const f = queue.shift();
      for (const d of deps[f] || []) {
        if (!seen.has(d)) {
          seen.set(d, [...seen.get(f), d]);
          queue.push(d);
        }
      }
    }
    reachCache.set(test, seen);
    return seen;
  };

  for (const file of changed) {
    if (PROSE_RE.test(file)) continue;
    if (hostUnknown) {
      everythingBecause.push(`${file}: out/ is not built, so host tests cannot be told from unit tests`);
      continue;
    }
    const tier = tierOf(file, host);
    if (tier) {
      if (tier !== 'unit' && exists(file)) pick({ file, tier }, 'changed test file');
      continue;
    }
    if (isSharedTestHelper(file)) {
      everythingBecause.push(`${file}: shared test helper`);
      continue;
    }
    if (!CODE_RE.test(file) && !file.startsWith('kit/')) {
      everythingBecause.push(`${file}: not placeable (config, lockfile or unknown file)`);
      continue;
    }
    if (file.startsWith('kit/')) {
      for (const t of all.filter((x) => x.tier === 'kit')) pick(t, `${file}: kit/ change selects every kit test`);
    }
    const inGraph = Object.prototype.hasOwnProperty.call(deps, file);
    if (!inGraph && !file.startsWith('kit/')) {
      everythingBecause.push(`${file}: code file missing from the import graph`);
      continue;
    }
    const beside = file.startsWith('scripts/') ? file.replace(/\.js$/, '.test.js') : null;
    for (const t of all) {
      if (t.file === beside && beside !== file) pick(t, `${file}: its test file beside it`);
      const chain = reach(t.file).get(file);
      if (chain && t.file !== file) pick(t, `${file}: reached via ${chain.join(' -> ')}`);
    }
  }

  if (everythingBecause.length) {
    const reasons = everythingBecause.map((r) => `everything: ${r}`);
    return { everything: true, everythingBecause, selected: all.map((t) => ({ ...t, reasons })) };
  }
  return { everything: false, everythingBecause: [], selected: [...picked.values()].sort((a, b) => a.file.localeCompare(b.file)) };
}

// ---- disk layer -----------------------------------------------------------------------------------------------

const SPEC_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])(\.{1,2}\/[^'"]*|\.{1,2})\1/g;
const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', '.git', '.vscode-test', 'coverage', '.beads']);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (CODE_RE.test(e.name)) out.push(p);
  }
  return out;
}

function resolveSpec(fromFile, spec, known) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const stripped = base.replace(/\.(js|mjs|cjs)$/, '');
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${stripped}.ts`, `${stripped}.tsx`, `${base}/index.ts`, `${base}/index.js`]) {
    if (known.has(c)) return c;
  }
  return null;
}

/** The tooling test files `scripts/script-test-tiers.json` under `root` lists as unit; none when it has no such file. */
function toolingUnit(root) {
  try {
    return new Set(JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'script-test-tiers.json'), 'utf8')).unit || []);
  } catch {
    return new Set();
  }
}

/** Reads src/, webview/, scripts/ and kit/ under `root` into `{ universe, deps }` for selectTests. */
function buildGraph(root = ROOT) {
  const toRel = (p) => path.relative(root, p).split(path.sep).join('/');
  const files = ['src', 'webview', 'scripts', 'kit'].flatMap((d) => walk(path.join(root, d))).map(toRel).sort();
  const known = new Set(files);
  const deps = {};
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const out = new Set();
    for (const m of src.matchAll(SPEC_RE)) {
      const d = resolveSpec(f, m[2], known);
      if (d && d !== f) out.add(d);
    }
    deps[f] = [...out];
  }
  const unitTooling = toolingUnit(root);
  const universe = {
    host: [],
    integration: files.filter((f) => INTEGRATION_TEST_RE.test(f)),
    kit: files.filter((f) => KIT_TEST_RE.test(f)),
    // Only the tooling files that start processes (bw-qhkb.3): the unit-listed ones already ran in `npm test`.
    tooling: files.filter((f) => TOOLING_TEST_RE.test(f) && !unitTooling.has(f)),
  };
  let hostUnknown = false;
  try {
    // The compiled walk says which suite files load vscode (bw-nxhe); `src/test/suite/x.test.ts` <- `out/test/suite/x.test.js`.
    const needs = require('./unit-vscode-walk.js').classify(path.join(root, 'out')).needs;
    universe.host = needs.map((r) => `src/${r.file.replace(/\.js$/, '.ts')}`).filter((f) => SUITE_TEST_RE.test(f) && known.has(f));
  } catch {
    hostUnknown = true;
  }
  return { universe, deps, hostUnknown };
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').map((l) => l.trim()).filter(Boolean);
}

function changedFromGit(root = ROOT, since = 'main') {
  const set = new Set([...git(root, ['diff', '--name-only', `${since}...HEAD`]), ...git(root, ['diff', '--name-only', 'HEAD']), ...git(root, ['ls-files', '--others', '--exclude-standard'])]);
  return [...set].sort();
}

function select({ changed, root = ROOT }) {
  const { universe, deps, hostUnknown } = buildGraph(root);
  return { ...selectTests({ changed, universe, deps, hostUnknown, exists: (f) => fs.existsSync(path.join(root, f)) }), counts: { host: universe.host.length, integration: universe.integration.length, kit: universe.kit.length, tooling: universe.tooling.length } };
}

function format(result) {
  if (result.selected.length === 0) return 'no integration, kit or tooling tests selected';
  const lines = [result.everything ? `everything (${result.selected.length} test files): ${result.everythingBecause.join('; ')}` : `${result.selected.length} test file(s) selected`];
  if (!result.everything) for (const r of result.selected) lines.push(`  [${r.tier}] ${r.file}`, ...r.reasons.map((x) => `      because ${x}`));
  return lines.join('\n');
}

function main(argv) {
  const json = argv.includes('--json');
  const si = argv.indexOf('--since');
  const since = si >= 0 ? argv[si + 1] : 'main';
  const files = argv.filter((a, i) => !a.startsWith('--') && !(si >= 0 && i === si + 1));
  const changed = files.length ? files.map((f) => f.replace(/\\/g, '/')) : changedFromGit(ROOT, since);
  const result = select({ changed });
  console.log(json ? JSON.stringify({ changed, ...result }, null, 2) : format(result));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { selectTests, buildGraph, select, changedFromGit, format };
