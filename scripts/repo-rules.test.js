'use strict';
// Run: node --test scripts/repo-rules.test.js  (bw-fmsy)
//
// Repo rules that only read files or the tracked-file list, so they run in the unit run at every Verify (a unit file starts no
// process, scripts/script-test-guard.js). Each lived in a file that is integration because other tests in it start git or node;
// they went red on main 8 times between 8 and 12 Dec 2026 (script tiers 3, vsix 1, tree media 1, assertion-free 1, bare mkdtemp 1,
// plus the files-on-disk twin) because the integration tier runs late. Each rule is a pure function of its inputs; a second test
// per rule feeds it the escape that was seen and checks it reports it, so a rule that cannot fail cannot pass quietly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readTiers, listedFiles } = require('./script-test-tiers.js');
const { trackedFilesOfThisRepo, REPO_ROOT } = require('./tracked-files.js');
const { check } = require('./check-tree-media.js');
const { scanSource, listTests } = require('./check-test-assertions.js');

const tracked = () => trackedFilesOfThisRepo();
const trackedScriptTests = () => tracked().filter((f) => /^scripts\/(.*\/)?[^/]*\.test\.js$/.test(f)).sort();

// ---- scripts/script-test-tiers.test.js (3 escapes) ----

/** Problems with the two lists against the tracked tooling test files; empty when every file is in exactly one list. */
function tierProblems({ unit, integration }, files) {
  const problems = [];
  const both = unit.filter((f) => integration.includes(f));
  if (both.length) problems.push(`in both lists: ${both.join(', ')}`);
  if (new Set(unit).size !== unit.length) problems.push('a file is listed twice in unit');
  if (new Set(integration).size !== integration.length) problems.push('a file is listed twice in integration');
  const listed = [...unit, ...integration].sort();
  const missing = files.filter((f) => !listed.includes(f));
  const stale = listed.filter((f) => !files.includes(f));
  if (missing.length) problems.push(`tooling test files in neither list (add them to scripts/script-test-tiers.json, or run node scripts/sort-script-tests.js --write): ${missing.join(', ')}`);
  if (stale.length) problems.push(`listed but not tracked by git: ${stale.join(', ')}`);
  return problems;
}

test('script tiers: unit and integration are disjoint and together are exactly the tracked scripts/**/*.test.js', () => {
  assert.deepEqual(tierProblems(readTiers(), trackedScriptTests()), []);
});

test('script tiers: the files on disk are the tracked files (no untracked test file hides from both lists)', () => {
  assert.deepEqual(listedFiles(), trackedScriptTests());
});

test('reproduce: a test file in neither list, in both, listed twice or no longer tracked is reported', () => {
  const files = ['scripts/a.test.js', 'scripts/b.test.js'];
  assert.deepEqual(tierProblems({ unit: ['scripts/a.test.js'], integration: ['scripts/b.test.js'] }, files), []);
  assert.match(tierProblems({ unit: ['scripts/a.test.js'], integration: [] }, files).join('\n'), /in neither list.*scripts\/b\.test\.js/);
  assert.match(tierProblems({ unit: ['scripts/a.test.js'], integration: ['scripts/a.test.js', 'scripts/b.test.js'] }, files).join('\n'), /in both lists: scripts\/a\.test\.js/);
  assert.match(tierProblems({ unit: ['scripts/a.test.js', 'scripts/a.test.js'], integration: ['scripts/b.test.js'] }, files).join('\n'), /listed twice in unit/);
  assert.match(tierProblems({ unit: ['scripts/a.test.js', 'scripts/gone.test.js'], integration: ['scripts/b.test.js'] }, files).join('\n'), /not tracked by git: scripts\/gone\.test\.js/);
});

// ---- scripts/dispatch/handoff.test.js: the vsix carries what its scripts require (1 escape) ----

/**
 * The files some packaged script requires at runtime that `.vscodeignore` does not un-ignore. `source(file)` is a file's text, or
 * null when it does not exist (an optional require, guarded by the caller).
 */
function missingFromVsix(ignoreText, source) {
  const ignoreLines = ignoreText.split(/\r?\n/);
  const packaged = new Set(ignoreLines.filter((l) => /^!(kit|scripts)\/[^*]+\.js$/.test(l)).map((l) => l.slice(1)));
  // A folder un-ignored whole (!dist/**, bw-rgpp): scripts/set-gate-commands.js requires dist/set-gate-commands.js, which ships.
  const wholeDirs = ignoreLines.filter((l) => /^![^*]+\/\*\*$/.test(l)).map((l) => l.slice(1, -2));
  assert.ok(wholeDirs.includes('dist/'), 'the whole-folder un-ignore lines were not parsed');
  const isPackaged = (f) => packaged.has(f) || wholeDirs.some((d) => f.startsWith(d));
  assert.ok(packaged.has('kit/hooks/lib/handoff.js'), 'the un-ignore lines were not parsed');
  // merge-gate.js ships as plugin/hooks/merge-gate.js (scripts/kit/build-plugin.js), at the same depth, so its requires resolve the same way.
  const queue = [...packaged, 'scripts/dispatch/merge-gate.js'];
  const seen = new Set(queue);
  const missing = [];
  while (queue.length) {
    const file = queue.shift();
    const text = source(file);
    assert.notEqual(text, null, `${file} is un-ignored in .vscodeignore but does not exist`);
    const specs = [...text.matchAll(/require\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)].map((m) => m[1]);
    // kit/scripts/bw-phase.js's form: require(path.join(__dirname, '..', 'hooks', 'lib', 'local-events'))
    for (const m of text.matchAll(/require\(\s*path\.join\(\s*__dirname\s*,([^)]+)\)\s*\)/g)) {
      specs.push(`./${[...m[1].matchAll(/'([^']+)'/g)].map((s) => s[1]).join('/')}`);
    }
    for (const spec of specs) {
      const resolved = path.posix.join(path.posix.dirname(file), spec);
      const dep = /\.(js|cjs|json)$/.test(resolved) ? resolved : `${resolved}.js`;
      if (seen.has(dep)) continue;
      seen.add(dep);
      if (source(dep) === null) continue; // optional, guarded by the caller
      // plugin/hooks/handoff.js is the copy of scripts/dispatch/handoff.js merge-gate.js requires; plugin/** is packaged whole.
      if (!isPackaged(dep)) missing.push(`${file} requires ${dep}`);
      queue.push(dep);
    }
  }
  return missing;
}

const readIfThere = (f) => {
  try {
    return fs.readFileSync(path.join(REPO_ROOT, f), 'utf8');
  } catch {
    return null;
  }
};

test('vsix: carries every file its un-ignored kit/ and scripts/ scripts require, transitively (bw-rzjp)', () => {
  const missing = missingFromVsix(fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8'), readIfThere);
  assert.deepEqual(missing, [], 'required at runtime but not un-ignored in .vscodeignore');
});

test('reproduce: a required file that .vscodeignore does not un-ignore is reported', () => {
  const ignore = ['!dist/**', '!kit/hooks/lib/handoff.js', '!kit/hooks/new-hook.js'].join('\n');
  const files = {
    'kit/hooks/lib/handoff.js': 'module.exports = {};',
    'kit/hooks/new-hook.js': "const h = require('./lib/handoff'); const x = require('./lib/added-later');",
    'kit/hooks/lib/added-later.js': 'module.exports = {};',
    'scripts/dispatch/merge-gate.js': '',
  };
  assert.deepEqual(missingFromVsix(ignore, (f) => files[f] ?? null), ['kit/hooks/new-hook.js requires kit/hooks/lib/added-later.js']);
  assert.deepEqual(missingFromVsix(`${ignore}\n!kit/hooks/lib/added-later.js`, (f) => files[f] ?? null), []);
});

// ---- scripts/check-tree-media.test.js: this repo has no stray or dead media (1 escape) ----

test('tree media: this repo: no tracked media outside the allowed folders unless a page or test names it, and no dead image link', () => {
  const { stray, dead } = check(tracked(), (f) => readIfThere(f) ?? '');
  assert.deepEqual(stray, [], `stray media:\n${stray.join('\n')}`);
  assert.deepEqual(dead, [], `dead links:\n${dead.map((d) => `${d.file}: ${d.link}`).join('\n')}`);
});

test('reproduce: a tracked picture no page names, and a page linking one that is not tracked, are reported', () => {
  const tree = { 'docs/demos/bw-abcd/shot.png': '', 'docs/design/a.md': '![x](gone.png)' };
  const { stray, dead } = check(Object.keys(tree), (f) => tree[f]);
  assert.deepEqual(stray, ['docs/demos/bw-abcd/shot.png']);
  assert.deepEqual(dead.map((d) => d.link), ['gone.png']);
});

// ---- scripts/check-test-assertions.test.js: the real src/test suite has no assertion-free test (1 escape) ----

/** `file:line: name` for every test in `files` ({file, text}) with no assertion. */
const assertionFree = (files) => files.flatMap((f) => scanSource(f.file, f.text)).map((v) => `${v.file}:${v.line}: ${v.name}`);

test('assertions: the real src/test suite has no assertion-free test (bw-jztx.2 fixed the hits)', () => {
  const files = listTests(path.join(REPO_ROOT, 'src', 'test'));
  assert.ok(files.length > 100, 'found the test files');
  assert.deepEqual(assertionFree(files.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }))), []);
});

test('reproduce: a test with no assertion is reported', () => {
  const text = "suite('s', () => {\n  test('checks nothing', () => {\n    const x = 1 + 1;\n  });\n  test('checks one', () => {\n    assert.strictEqual(1, 1);\n  });\n});\n";
  assert.deepEqual(assertionFree([{ file: 'x.test.ts', text }]), ['x.test.ts:2: checks nothing']);
});

// ---- scripts/temp-workspace.test.js: no runner makes a bw-* temp folder with a bare mkdtemp (1 escape) ----

const HELPER = path.join(__dirname, 'temp-workspace.js');
const BARE_MKDTEMP = /mkdtemp(Sync)?\(.*['"`]bw-/;

/** `file:line` of each line in `files` ({file, text}) that makes a bw-* folder with a bare mkdtemp. */
const bareMkdtemps = (files) => files.flatMap((f) => f.text.split(/\r?\n/).flatMap((line, i) => (BARE_MKDTEMP.test(line) ? [`${f.file}:${i + 1}`] : [])));

test('temp workspace: no runner script creates a bw-* temp folder with a bare mkdtemp', () => {
  const find = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : find(p);
    return e.name.endsWith('.js') && !e.name.endsWith('.test.js') && p !== HELPER ? [p] : [];
  });
  const runners = find(__dirname);
  assert.ok(runners.length > 50, 'found the runner scripts');
  const bare = bareMkdtemps(runners.map((file) => ({ file: path.relative(__dirname, file), text: fs.readFileSync(file, 'utf8') })));
  assert.deepEqual(bare, [], 'use tempWorkspace() from scripts/temp-workspace.js');
});

test('reproduce: a bare mkdtemp of a bw-* folder is reported; tempWorkspace and other prefixes are not', () => {
  const text = ["const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-'));", "const e = tempWorkspace('bw-demo-');", "const f = fs.mkdtempSync(path.join(os.tmpdir(), 'other-'));"].join('\n');
  assert.deepEqual(bareMkdtemps([{ file: 'demo/run.js', text }]), ['demo/run.js:1']);
});
