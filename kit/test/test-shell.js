#!/usr/bin/env node
'use strict';

/*
 * Test suite for lib/shell.js (bw-vzgs.4): the shared shell parser the guards will adopt one
 * at a time (bw-vzgs.5 and siblings). Four parts, matching the bead's acceptance criteria:
 *
 *   1. the twelve audit shapes from the guard audit, asserting the exact argv/redirects shape.
 *   2. `node scripts/kit/vendor-unbash.js --check` exits 0 against the committed vendor files.
 *   3. shell.js works when kit/ is copied to a directory with no node_modules anywhere above it
 *      (the kit ships by copying kit/, never `npm install` -- see POLICY.md "Kit self-protection").
 *   4. cold require() + one parse has a median under 50ms over 5 fresh processes.
 *
 *   node kit/test/test-shell.js
 */

const { execFileSync } = require('node:child_process');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KIT_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(KIT_DIR, '..');
const { parseCommand, isHelpOnly } = require('../hooks/lib/shell');

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

function segmentsOf(command) {
  const parsed = parseCommand(command, 'Bash');
  assert.ok(parsed, `expected ${JSON.stringify(command)} to parse`);
  return parsed.segments;
}

// === 1. The twelve audit shapes =============================================================

record('shape 1a: 2>&1 is a descriptor dup, not a redirect into the following word', () => {
  const [seg] = segmentsOf('echo hello 2>&1 kit/hooks/bd-submit.js');
  assert.deepStrictEqual(seg.argv, ['echo', 'hello', 'kit/hooks/bd-submit.js']);
  assert.deepStrictEqual(seg.redirects, [{ fd: 2, op: '>&', target: '1', raw: '1' }]);
});

record('shape 1b: 2>&1 next to a store path AND a kit script in the same command', () => {
  const [seg] = segmentsOf('bd doctor 2>&1 kit/hooks/bd-store-guard.js');
  assert.deepStrictEqual(seg.argv, ['bd', 'doctor', 'kit/hooks/bd-store-guard.js']);
  assert.deepStrictEqual(seg.redirects, [{ fd: 2, op: '>&', target: '1', raw: '1' }]);
});

record('shape 2: a real redirect into the kit is a distinct Redirect, not swallowed into argv', () => {
  const [seg] = segmentsOf('echo hi > kit/hooks/lib/shell.js');
  assert.deepStrictEqual(seg.argv, ['echo', 'hi']);
  assert.deepStrictEqual(seg.redirects, [{ fd: 1, op: '>', target: 'kit/hooks/lib/shell.js', raw: 'kit/hooks/lib/shell.js' }]);
});

record('shape 3: a heredoc body naming a store verb is excluded from argv and never re-parsed', () => {
  const segs = segmentsOf('cat <<EOF\nbd dolt stop\nEOF');
  assert.strictEqual(segs.length, 1, 'the heredoc body must not produce its own segment');
  assert.deepStrictEqual(segs[0].argv, ['cat']);
  assert.strictEqual(segs[0].redirects.length, 1);
  assert.strictEqual(segs[0].redirects[0].op, '<<');
  assert.strictEqual(segs[0].redirects[0].target, undefined);
});

record('shape 4: quoted && create stays one argv word, not a logical operator split', () => {
  const [seg] = segmentsOf('bd create --title "build && create a widget"');
  assert.deepStrictEqual(seg.argv, ['bd', 'create', '--title', 'build && create a widget']);
});

record('shape 5: --help is recognized by isHelpOnly', () => {
  const [seg] = segmentsOf('bd dolt stop --help');
  assert.deepStrictEqual(seg.argv, ['bd', 'dolt', 'stop', '--help']);
  assert.strictEqual(isHelpOnly(seg.argv), true);
  assert.strictEqual(isHelpOnly(['bd', 'dolt', 'stop']), false);
});

record('shape 6: a leading cd target is reported, then the next segment runs after it', () => {
  const parsed = parseCommand('cd .beads && bd create --id bw-test', 'Bash');
  assert.strictEqual(parsed.cd, '.beads');
  assert.deepStrictEqual(parsed.segments[0].argv, ['cd', '.beads']);
  assert.deepStrictEqual(parsed.segments[1].argv, ['bd', 'create', '--id', 'bw-test']);
});

record('shape 7: a --reason naming another id stays one quoted argv word', () => {
  const [seg] = segmentsOf('bd close bw-vzgs.4 --reason "fixes bw-skdg too"');
  assert.deepStrictEqual(seg.argv, ['bd', 'close', 'bw-vzgs.4', '--reason', 'fixes bw-skdg too']);
});

record("shape 8: a wrapper's test file is a distinct argv path from the wrapper, not a substring match", () => {
  const wrapper = segmentsOf('node kit/hooks/bd-submit.js')[0];
  const testFile = segmentsOf('node kit/test/test-bd-submit.js')[0];
  assert.deepStrictEqual(wrapper.argv, ['node', 'kit/hooks/bd-submit.js']);
  assert.deepStrictEqual(testFile.argv, ['node', 'kit/test/test-bd-submit.js']);
  // The historical bug (bw-dwhu): "test-bd-submit.js".includes("bd-submit.js") is true, so a
  // substring match on the raw command text cannot tell these apart. Exact argv comparison can.
  assert.ok(testFile.argv[1].includes('bd-submit.js'));
  assert.notStrictEqual(wrapper.argv[1], testFile.argv[1]);
});

record('shape 9: $() substitution is recursed into as its own segment', () => {
  const segs = segmentsOf('echo $(bd dolt stop)');
  assert.strictEqual(segs.length, 2);
  // Nested first: bash itself evaluates a substitution before running the command that embeds
  // it, so the inner command's segment comes first. The outer word's own value keeps the
  // substitution's literal text (it cannot be statically reduced to the inner command's output).
  assert.deepStrictEqual(segs[0].argv, ['bd', 'dolt', 'stop']);
  assert.deepStrictEqual(segs[1].argv, ['echo', '$(bd dolt stop)']);
});

record('shape 10: bash -c is re-parsed into its own segment(s)', () => {
  const segs = segmentsOf('bash -c "bd dolt stop"');
  assert.strictEqual(segs.length, 2);
  assert.deepStrictEqual(segs[0].argv, ['bash', '-c', 'bd dolt stop']);
  assert.strictEqual(segs[0].opaque, false);
  assert.deepStrictEqual(segs[1].argv, ['bd', 'dolt', 'stop']);
});

record('shape 11: node -e and eval are marked opaque, never parsed as shell syntax', () => {
  const [nodeE] = segmentsOf('node -e "require(\'child_process\').execSync(\'bd dolt stop\')"');
  assert.strictEqual(nodeE.opaque, true);
  const [evalled] = segmentsOf('eval "bd dolt stop"');
  assert.strictEqual(evalled.opaque, true);
  const [plain] = segmentsOf('node kit/hooks/bd-submit.js');
  assert.strictEqual(plain.opaque, false);
});

record('shape 12: PowerShell input returns null so guards keep their current path for it', () => {
  assert.strictEqual(parseCommand('bd dolt stop', 'PowerShell'), null);
  assert.strictEqual(parseCommand('bd dolt stop', undefined), null);
});

// === 1b. bw-vzgs.5: raw words, nesting, and the text splitter =================================

record('raw keeps a Windows path as typed while argv has what Git Bash will pass', () => {
  const [seg] = segmentsOf(String.raw`Set-Content .claude\kit\x "y z"`);
  assert.deepStrictEqual(seg.argv, ['Set-Content', '.claudekitx', 'y z']);
  assert.deepStrictEqual(seg.raw, ['Set-Content', String.raw`.claude\kit\x`, '"y z"']);
});

record('segments from $(...) and bash -c are marked nested; top-level ones carry their offsets', () => {
  const command = 'cd wt && echo $(pwd) && bash -c "ls"';
  const segs = segmentsOf(command);
  assert.deepStrictEqual(
    segs.map((s) => [s.argv[0], s.nested]),
    [['cd', false], ['pwd', true], ['echo', false], ['bash', false], ['ls', true]]
  );
  assert.strictEqual(command.slice(segs[0].pos, segs[0].end), 'cd wt');
});

const { splitCommandText } = require('../hooks/lib/shell');
const pieces = (command, options) => splitCommandText(command, options).map((p) => p.text);

record('splitCommandText: operators split, quoted ones and a redirect & do not', () => {
  assert.deepStrictEqual(pieces('a && b; c || d | e & f'), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepStrictEqual(pieces(`node x.js 2>&1 | tail -8`), ['node x.js 2>&1', 'tail -8']);
  assert.deepStrictEqual(pieces(`bd create -d "a && b; c | d" && ls`), ['bd create -d "a && b; c | d"', 'ls']);
  assert.deepStrictEqual(pieces(`echo 'x; y' &>log`), [`echo 'x; y' &>log`]);
});

record('splitCommandText: a double-quoted substitution still splits (fail-safe)', () => {
  assert.deepStrictEqual(pieces('echo "$(rm x; ls)"', { substitutions: true }), ['echo "', 'rm x', 'ls)"']);
});

record('splitCommandText: options choose pipes, ||, substitutions and groups; sep names the operator', () => {
  assert.deepStrictEqual(pieces('a | b || c', { pipe: false }), ['a | b', 'c']);
  assert.deepStrictEqual(pieces('a | b || c', { orOr: false }), ['a', 'b', 'c']);
  assert.deepStrictEqual(pieces('a $(b) `c`', { substitutions: true }), ['a', 'b)', 'c']);
  assert.deepStrictEqual(pieces('{ a; } (b)', { groups: true }), ['a', 'b']);
  assert.deepStrictEqual(splitCommandText('cd x && y | z').map((p) => p.sep), ['&&', '|', '']);
});

// === 1c. bw-vzgs.5: no file under kit/hooks/ splits a shell command with a regex ==============

// A .split() whose argument is a regex literal naming a shell operator (&&, |, ;) -- the hand-rolled
// segmentation lib/shell.js replaces. Splitting a path on [\\/] is not command splitting.
const REGEX_SPLIT = /\.split\(\s*\/((?:\\.|\[(?:\\.|[^\]])*\]|[^/\n])+)\/[a-z]*\s*[,)]/g;
const SHELL_OPERATOR = /&&|\\\||;/;

function regexCommandSplits(source) {
  return [...source.matchAll(REGEX_SPLIT)].filter((m) => SHELL_OPERATOR.test(m[1])).map((m) => m[0]);
}

function hookSources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path.relative(path.join(KIT_DIR, 'hooks'), full).replace(/\\/g, '/') === 'lib/vendor') continue;
      out.push(...hookSources(full));
    } else if (/\.(?:c|m)?js$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

record('the regex-split detector flags command splits and not path splits', () => {
  assert.strictEqual(regexCommandSplits('x.split(/&&|;|(?<!&)&(?!&)/)').length, 1);
  assert.strictEqual(regexCommandSplits('text.split(/\\|(?!\\|)/).map(f)').length, 1);
  assert.strictEqual(regexCommandSplits("p.split(/[\\\\/]/).pop()").length, 0);
  assert.strictEqual(regexCommandSplits('raw.split(/\\r?\\n/)').length, 0);
});

record('no file under kit/hooks/ (outside lib/vendor/) splits a shell command with a regex', () => {
  const offenders = hookSources(path.join(KIT_DIR, 'hooks')).flatMap((file) =>
    regexCommandSplits(fs.readFileSync(file, 'utf8')).map((s) => `${path.relative(KIT_DIR, file)}: ${s}`)
  );
  assert.deepStrictEqual(offenders, [], `use lib/shell.js (parseCommand / splitCommandText) instead:\n${offenders.join('\n')}`);
});

// === 2. vendor-unbash.js --check exits 0 against the committed vendor files ==================

record('vendor-unbash --check exits 0 against the committed vendor files', () => {
  const out = execFileSync('node', [path.join(REPO_ROOT, 'scripts', 'kit', 'vendor-unbash.js'), '--check'], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  assert.match(out, /up to date/);
});

// === 3. shell.js works copied into a directory with no node_modules above it ================

const copyDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kit-shell-noNodeModules-'));
fs.cpSync(KIT_DIR, path.join(copyDir, 'kit'), { recursive: true });

record('shell.js requires and parses from a kit/ copy with no node_modules anywhere above it', () => {
  const probe = `
    const { parseCommand } = require(${JSON.stringify(path.join(copyDir, 'kit', 'hooks', 'lib', 'shell.js'))});
    const parsed = parseCommand('echo hello', 'Bash');
    if (!parsed || parsed.segments.length !== 1 || parsed.segments[0].argv[0] !== 'echo') {
      throw new Error('unexpected parse result: ' + JSON.stringify(parsed));
    }
    process.stdout.write('ok');
  `;
  const out = execFileSync('node', ['-e', probe], { encoding: 'utf8', cwd: copyDir });
  assert.strictEqual(out, 'ok');
});

// === 4. cold require + parse has a median under 50ms over 5 runs ============================

record('cold require + parse: median under 50ms over 5 runs', () => {
  const probe = `
    const start = process.hrtime.bigint();
    const { parseCommand } = require(${JSON.stringify(path.join(copyDir, 'kit', 'hooks', 'lib', 'shell.js'))});
    parseCommand('git status && bd create --id bw-test --title "a && b"', 'Bash');
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    process.stdout.write(String(elapsedMs));
  `;
  const timings = [];
  for (let i = 0; i < 5; i++) {
    const out = execFileSync('node', ['-e', probe], { encoding: 'utf8', cwd: copyDir });
    timings.push(Number(out));
  }
  const sorted = [...timings].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  console.log(`  timings (ms): ${timings.map((t) => t.toFixed(2)).join(', ')}; median ${median.toFixed(2)}`);
  assert.ok(median < 50, `median ${median.toFixed(2)}ms was not under 50ms`);
});

fs.rmSync(copyDir, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
if (failed.length > 0) process.exit(1);
