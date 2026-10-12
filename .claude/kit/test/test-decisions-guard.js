#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-decisions-guard.js (bw-tvqe.3): the decision-log guard.
 *
 *   node kit/test/test-decisions-guard.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const GUARD = path.join(HOOKS_DIR, 'bd-decisions-guard.js');

const COMPLETE = (title) =>
  [
    `## ${title} (2026-10-11, bw-xxxx)`,
    '',
    '**Rule.** One sentence.',
    '**Why.** The reason that is not in the code or spec.',
    '**Rejected.** The alternatives, and why not.',
    '**Kind.** contract',
    '**Applies to.** The kit.',
    '**Revisit if.** Never.',
    '',
  ].join('\n');

function run(input, env = {}) {
  try {
    const out = execFileSync('node', [GUARD], {
      encoding: 'utf8',
      input: JSON.stringify(input),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

function runLint(file) {
  try {
    const out = execFileSync('node', [GUARD, '--lint', file], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function assertAllowed(result, why) {
  assert.strictEqual(result.stdout, '', `expected no denial (${why}), got: ${result.stdout}`);
}

function assertDenied(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a denial, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'deny');
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e.stack || e.message });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

let dir;
function setup() {
  dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'decisions-guard-')).replace(/\\/g, '/');
}
function teardown() {
  fs.rmSync(dir, { recursive: true, force: true });
}

function writeConfig(config) {
  fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify(config));
}

function main() {
  setup();
  try {
    record('1. a Write of a complete entry to the log is allowed', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'decisions.md');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: COMPLETE('Title') }, cwd: dir });
      assertAllowed(r, 'complete entry');
    });

    record('2. an entry missing Kind is denied, naming Kind', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'decisions.md');
      const bad = COMPLETE('Title').replace('**Kind.** contract\n', '');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: bad }, cwd: dir });
      const reason = assertDenied(r);
      assert.match(reason, /Kind/);
    });

    record('3. an entry whose Kind is not one of the three is denied', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'decisions.md');
      const bad = COMPLETE('Title').replace('**Kind.** contract', '**Kind.** vibes');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: bad }, cwd: dir });
      const reason = assertDenied(r);
      assert.match(reason, /Kind must be one of/);
    });

    record('4. an Edit to a file matching decisions.archive is denied', () => {
      writeConfig({ decisions: { log: 'decisions.md', archive: ['archive/**'], maxEntries: 40 } });
      const file = path.join(dir, 'archive', 'old.md');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'a', new_string: 'b' }, cwd: dir });
      const reason = assertDenied(r);
      assert.match(reason, /archive/i);
    });

    record('5. an Edit to a file that is not the log is not touched by this hook', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'README.md');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'a', new_string: 'b' }, cwd: dir });
      assertAllowed(r, 'not the log');
    });

    record('6a. the PostToolUse note does not appear at exactly maxEntries', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 2 } });
      const file = path.join(dir, 'decisions.md');
      fs.writeFileSync(file, COMPLETE('One') + COMPLETE('Two'));
      const r = run({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'x', new_string: 'x' }, cwd: dir });
      assert.ok(!r.stdout.includes('Decision log note'), `expected no note, got: ${r.stdout}`);
    });

    record('6b. the PostToolUse note appears once entries exceed maxEntries', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 2 } });
      const file = path.join(dir, 'decisions.md');
      fs.writeFileSync(file, COMPLETE('One') + COMPLETE('Two') + COMPLETE('Three'));
      const r = run({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'x', new_string: 'x' }, cwd: dir });
      assert.match(r.stdout, /Decision log note/);
      assert.match(r.stdout, /3 entries/);
    });

    record('7. with no kit config, the default log path docs/decisions.md is guarded', () => {
      const sub = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'decisions-guard-noconf-')).replace(/\\/g, '/');
      try {
        const file = path.join(sub, 'docs', 'decisions.md');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const bad = COMPLETE('Title').replace('**Kind.** contract\n', '');
        const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: bad }, cwd: sub });
        const reason = assertDenied(r);
        assert.match(reason, /Kind/);
      } finally {
        fs.rmSync(sub, { recursive: true, force: true });
      }
    });

    record('8a. --lint exits 0 on a well-formed file', () => {
      const file = path.join(dir, 'lint-good.md');
      fs.writeFileSync(file, COMPLETE('One') + COMPLETE('Two'));
      const r = runLint(file);
      assert.strictEqual(r.code, 0, r.stdout);
    });

    record('8b. --lint exits non-zero on a malformed file, naming the problem', () => {
      const file = path.join(dir, 'lint-bad.md');
      fs.writeFileSync(file, COMPLETE('One') + COMPLETE('Two').replace('**Kind.** contract', '**Kind.** vibes'));
      const r = runLint(file);
      assert.notStrictEqual(r.code, 0);
      assert.match(r.stdout, /Kind must be one of/);
    });

    record('8c. --lint ignores a plain level-2 heading with no (date, bead) suffix -- a section label, not an entry', () => {
      const file = path.join(dir, 'lint-sections.md');
      fs.writeFileSync(file, '# Decisions\n\n## Contract\n\n' + COMPLETE('One') + '## See also\n\nSome prose.\n');
      const r = runLint(file);
      assert.strictEqual(r.code, 0, r.stdout);
    });

    record('9. an Edit whose old_string the file does not actually contain is allowed, not crashed on', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'decisions.md');
      fs.writeFileSync(file, COMPLETE('One'));
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'not actually present', new_string: 'x' }, cwd: dir });
      assertAllowed(r, 'unsimulatable edit');
    });

    record('10. a non-Edit/Write tool call is never evaluated', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: dir });
      assertAllowed(r, 'non-Edit/Write');
    });

    record('11. amending an entry (same heading, new body) is validated; an untouched entry elsewhere in the same write is not re-validated', () => {
      writeConfig({ decisions: { log: 'decisions.md', maxEntries: 40 } });
      const file = path.join(dir, 'decisions.md');
      const untouchedBad = COMPLETE('Untouched').replace('**Kind.** contract\n', ''); // already on disk, already malformed
      fs.writeFileSync(file, untouchedBad + COMPLETE('Amend me'));
      const amended = untouchedBad + COMPLETE('Amend me').replace('One sentence.', 'A different sentence, superseded 2026-10-12.');
      const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: amended }, cwd: dir });
      assertAllowed(r, 'only the changed entry is checked, and it is complete');
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

main();
