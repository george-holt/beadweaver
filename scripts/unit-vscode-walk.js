'use strict';
/**
 * bw-keer: which unit-tier test files load the `vscode` module, directly or through what they import?
 *
 * Method (rerun with `npm run compile:tests` then `node scripts/unit-vscode-walk.js`):
 *   1. The unit tier is what src/test/suite/index.ts adds for tier=unit: every `*.test.js` under
 *      out/test/suite/ plus the `*.fake.test.js` files in out/test/contracts/.
 *   2. For each, walk the compiled JS: every relative `require('./x')` is followed (file, .js, /index.js), and a
 *      a require of the vscode module (written so this very comment does not match the walk's own pattern: select-tests.js
 *      requires this file, so verifyWorkspace.ts reaches it and every test that imports that would count as needing vscode, bw-qhkb.5) anywhere in the reached files marks the starting file as needing vscode. Compiled JS is
 *      walked, not TS, so type-only imports (which tsc elides) do not count. A `require` inside a function body
 *      counts too: that is conservative, a lazy require might never run.
 *   3. Node-package requires are not followed (no package under node_modules imports the host's vscode).
 * Prints the counts and the two lists; `--json` prints a machine-readable result. Exit 0 always (it is evidence).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out');

function listTests(out = OUT) {
  const files = [];
  const walk = (dir, accept) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, accept);
      else if (e.name.endsWith('.test.js') && accept(e.name)) files.push(full);
    }
  };
  walk(path.join(out, 'test', 'suite'), () => true);
  walk(path.join(out, 'test', 'contracts'), (n) => n.endsWith('.fake.test.js'));
  return files.sort();
}

const REQUIRE_RE = /\brequire\(\s*(['"])([^'"]+)\1\s*\)/g;
const cache = new Map();

function resolveRel(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, base + '.js', path.join(base, 'index.js')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/**
 * What `file` requires: `{ vscode, deps }`. Read and resolved once per `seen` (one `classify` call), because test
 * selection runs this walk on the extension host: going back to disk for every test that reaches a file made 110,000
 * reads and froze the host for 13 s (bw-jkug).
 */
function requiresOf(file, seen) {
  let info = seen.get(file);
  if (!info) {
    info = { vscode: false, deps: [] };
    const rels = [];
    for (const m of fs.readFileSync(file, 'utf8').matchAll(REQUIRE_RE)) {
      if (m[2] === 'vscode') { info.vscode = true; break; }
      if (m[2].startsWith('.')) rels.push(m[2]);
    }
    if (!info.vscode) info.deps = rels.map((spec) => resolveRel(file, spec)).filter(Boolean);
    seen.set(file, info);
  }
  return info;
}

/** The path (list of files) from `file` to the first file that requires 'vscode', or null. */
function vscodeChain(file, seen, stack = new Set()) {
  if (cache.has(file)) return cache.get(file);
  if (stack.has(file)) return null;
  stack.add(file);
  const info = requiresOf(file, seen);
  let result = info.vscode ? [file] : null;
  if (!result) {
    for (const dep of info.deps) {
      const sub = vscodeChain(dep, seen, stack);
      if (sub) { result = [file, ...sub]; break; }
    }
  }
  stack.delete(file);
  // A null found while inside a cycle may be incomplete; only cache positives and top-level negatives.
  if (result || stack.size === 0) cache.set(file, result);
  return result;
}

const rel = (f) => path.relative(OUT, f).split(path.sep).join('/');

/**
 * bw-nxhe: the split itself. `{ rows, needs, free }`, each row `{ file (relative to out/), abs, needsVscode, via }`.
 * scripts/run-unit-node.js runs `free` under plain node mocha; src/test/suite/index.ts leaves them out of the
 * extension host's unit tier. Both call this, so the two runners cannot disagree about who runs what.
 * Throws when out/ has not been compiled.
 */
function classify(outDir = OUT) {
  if (!fs.existsSync(outDir)) throw new Error('out/ missing: run `npm run compile:tests` first');
  const seen = new Map();
  const rows = listTests(outDir).map((f) => {
    cache.clear(); // a fresh walk per file keeps cycle handling simple and the chain per file exact
    const chain = vscodeChain(f, seen);
    return { file: path.relative(outDir, f).split(path.sep).join('/'), abs: f, needsVscode: !!chain, via: chain ? chain.slice(1).map(rel) : [] };
  });
  return { rows, needs: rows.filter((r) => r.needsVscode), free: rows.filter((r) => !r.needsVscode) };
}

function main() {
  let split;
  try {
    split = classify();
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const { rows, needs, free } = split;
  if (process.argv.includes('--json')) {
    const slim = rows.map(({ abs, ...r }) => r);
    console.log(JSON.stringify({ total: rows.length, needsVscode: needs.length, vscodeFree: free.length, rows: slim }, null, 2));
  } else {
    console.log(`unit-tier test files: ${rows.length}; need vscode: ${needs.length}; vscode-free: ${free.length}`);
    console.log('\nNEED VSCODE (file <- first import chain to a require of vscode):');
    for (const r of needs) console.log(`  ${r.file}${r.via.length ? '  -> ' + r.via.join(' -> ') : '  (direct)'}`);
    console.log('\nVSCODE-FREE:');
    for (const r of free) console.log(`  ${r.file}`);
  }
}

if (require.main === module) main();

module.exports = { classify };
