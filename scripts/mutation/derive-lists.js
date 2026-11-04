'use strict';
/**
 * Derives the Stryker mutate and spec lists at run time (bw-jztx.17), replacing the hand-kept lists that
 * went stale within days of being written (bw-jztx.4: 79 of 223 test files and 10 source modules missing).
 *
 *   node scripts/mutation/derive-lists.js            # compile out/, probe, write .stryker-lists.json
 *   node scripts/mutation/derive-lists.js --no-probe # list only; does not run the tests (fast, for inspection)
 *
 * Rules, all read from the compiled output in out/ (what plain mocha would actually load):
 *  - mutate: every src/**.ts module outside src/test/ whose compiled JS has no top-level require("vscode"),
 *    minus MUTATE_EXCLUDE (modules whose functions are stringified into webview page script).
 *  - spec: every out/test/suite/**.test.js with no top-level require("vscode") that then passes, as one
 *    file, under plain mocha with scripts/mutation/mocha-setup.js (the seal and the process guard).
 *    A file that fails for any reason is left out; SPEC_EXCLUDE names files that pass plain mocha but
 *    cannot run instrumented, with the reason.
 *
 * "Top-level" is a require at column 0, which is where tsc puts import statements. A require inside a
 * function body is indented, so a lazy `await import('../snapshot')` does not count: the file loads.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

/** Modules not mutated, with why. Paths are relative to src/ with forward slashes. */
const MUTATE_EXCLUDE = {
  'views/zoom.ts': 'its functions are stringified into webview page script, where Stryker helpers do not exist',
  'views/issuesListModel.ts': 'its functions are stringified into webview page script, where Stryker helpers do not exist',
};

/** Test files left out although they may pass plain mocha. Paths are relative to out/test/suite/. */
const SPEC_EXCLUDE = {
  'dispatch/retiredLabels.test.js': 'greps src/*.ts text that instrumentation rewrites',
  'mochaTimeout.test.js': "asserts the harness's 30 s timeout, which Stryker's mocha runner turns off",
};

/** Tests excluded by title (mocha --grep, negative lookahead); shared by every config. */
const GREP_EXCLUDE = [
  'falls back to the bare specifier when nothing is vendored', // spawns the real claude SDK process (bw-jztx.4 follow-up 6)
  'edgeQuality: gallery fixtures', // never finishes instrumented (bw-jztx.4 follow-up 9)
  'R3b acts the same whichever read path served the list', // needs SnapshotSource, which imports vscode (bw-jztx.5)
];
const GREP = `^(?!.*(${GREP_EXCLUDE.join('|')}))`;

const LISTS_FILE = '.stryker-lists.json';

function walk(dir, keep) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, keep);
    return keep(p) ? [p] : [];
  });
}

const rel = (from, p) => path.relative(from, p).split(path.sep).join('/');

/** True when the compiled file requires "vscode" at top level (column 0), so plain node cannot load it. */
function requiresVscode(compiledFile) {
  if (!fs.existsSync(compiledFile)) return false;
  return /^[^\s/].*require\((["'])vscode\1\)/m.test(fs.readFileSync(compiledFile, 'utf8'));
}

/** vscode-free src modules (relative to the root, e.g. "src/dispatch/store.ts"). Needs out/ compiled. */
function deriveMutate(root) {
  const src = path.join(root, 'src');
  const out = path.join(root, 'out');
  return walk(src, (p) => p.endsWith('.ts') && !p.endsWith('.d.ts'))
    .map((p) => rel(src, p))
    .filter((r) => !r.startsWith('test/') && !(r in MUTATE_EXCLUDE))
    .filter((r) => {
      const compiled = path.join(out, r.replace(/\.ts$/, '.js'));
      return fs.existsSync(compiled) && !requiresVscode(compiled);
    })
    .sort()
    .map((r) => `src/${r}`);
}

/** Candidate test files (relative to out/test/suite/): compiled, not excluded, no top-level vscode require. */
function deriveSpecCandidates(root) {
  const suite = path.join(root, 'out', 'test', 'suite');
  return walk(suite, (p) => p.endsWith('.test.js'))
    .filter((p) => !requiresVscode(p))
    .map((p) => rel(suite, p))
    .filter((r) => !(r in SPEC_EXCLUDE))
    .sort();
}

/** Runs one test file under plain mocha with the mutation setup. Resolves true when it exits 0. */
function probeOne(root, file, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const mocha = require.resolve('mocha/bin/mocha.js', { paths: [root] });
    const child = spawn(
      process.execPath,
      [mocha, '--exit', '--ui', 'tdd', '--require', path.join(root, 'scripts/mutation/mocha-setup.js'), '--grep', GREP, file],
      { cwd: root, stdio: 'ignore', windowsHide: true },
    );
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * The spec list: candidates that pass. `probe` is injectable so the test can drive this without mocha.
 * Returns { spec, failed } with spec as out/test/suite/... paths relative to the root.
 */
async function deriveSpec(root, { probe = probeOne, concurrency = Math.min(4, os.cpus().length) } = {}) {
  const candidates = deriveSpecCandidates(root);
  const results = await mapLimit(candidates, concurrency, (r) => probe(root, `out/test/suite/${r}`));
  const spec = candidates.filter((_, i) => results[i]).map((r) => `out/test/suite/${r}`);
  const failed = candidates.filter((_, i) => !results[i]).map((r) => `out/test/suite/${r}`);
  return { spec, failed };
}

function readLists(root) {
  const file = path.join(root, LISTS_FILE);
  if (!fs.existsSync(file)) {
    throw new Error(`${LISTS_FILE} is missing: run \`node scripts/mutation/derive-lists.js\` (the test:mutation:* npm scripts do) first`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** The Stryker settings shared by the full and dispatch configs; each passes its own mutate filter and report name. */
function strykerConfig(root, { comment, mutateFilter, report, extra = {} }) {
  const lists = readLists(root);
  return {
    $schema: './node_modules/@stryker-mutator/core/schema/stryker-schema.json',
    _comment: comment,
    packageManager: 'npm',
    testRunner: 'mocha',
    mutate: lists.mutate.filter(mutateFilter),
    ignorePatterns: ['/out', '/video', '/reports', '/.beads', '/coverage', '/test-results'],
    buildCommand: 'npx tsc -p tsconfig.json --outDir out',
    mochaOptions: { spec: lists.spec, ui: 'tdd', require: ['scripts/mutation/mocha-setup.js'], grep: GREP },
    coverageAnalysis: 'perTest',
    concurrency: 4,
    timeoutMS: 10000,
    dryRunTimeoutMinutes: 30,
    tempDirName: '.stryker-tmp',
    cleanTempDir: 'always',
    reporters: ['clear-text', 'progress', 'json'],
    jsonReporter: { fileName: `reports/mutation/${report}.json` },
    clearTextReporter: { allowColor: false, logTests: false, reportMutants: false },
    ...extra,
  };
}

/** Compile, derive, probe, write .stryker-lists.json. Also builds dist/build-identity.json when absent. */
async function prepare(root, { probe = true, log = console.log } = {}) {
  const { spawnSync } = require('node:child_process');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
  };
  if (!fs.existsSync(path.join(root, 'dist', 'build-identity.json'))) {
    log('dist/build-identity.json missing: node esbuild.js');
    run(process.execPath, ['esbuild.js']);
  }
  log('compiling out/: tsc -p tsconfig.json');
  run('npx', ['tsc', '-p', 'tsconfig.json']);
  const mutate = deriveMutate(root);
  let spec;
  let failed = [];
  if (probe) {
    log('probing test files under plain mocha...');
    ({ spec, failed } = await deriveSpec(root));
  } else {
    spec = deriveSpecCandidates(root).map((r) => `out/test/suite/${r}`);
  }
  fs.writeFileSync(path.join(root, LISTS_FILE), `${JSON.stringify({ mutate, spec, failed }, null, 2)}\n`);
  log(`${mutate.length} modules to mutate, ${spec.length} test files in spec, ${failed.length} candidates failed plain mocha`);
  for (const f of failed) log(`  not in spec: ${f}`);
  return { mutate, spec, failed };
}

module.exports = {
  GREP,
  LISTS_FILE,
  MUTATE_EXCLUDE,
  SPEC_EXCLUDE,
  requiresVscode,
  deriveMutate,
  deriveSpecCandidates,
  deriveSpec,
  probeOne,
  readLists,
  strykerConfig,
  prepare,
};

if (require.main === module) {
  prepare(path.resolve(__dirname, '../..'), { probe: !process.argv.includes('--no-probe') }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
