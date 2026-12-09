'use strict';

/*
 * The short summary an agent sees in place of a recognised check command's output (bw-mzwa,
 * docs/design/checks.md "Session capture"): counts, each failed test with its message, and the path of the
 * full log. Read from the command's complete output, in whichever runner dialect it is: node:test (spec or
 * TAP), mocha, jest, pytest, tsc. Anything else falls back to the lines that look like failures.
 *
 * Pure text in, text out: no fs, no process. The wrapper (scripts/session-run.js) passes the log's text and
 * the facts it measured (exit code, duration, log path).
 */

const MAX_FAILURES = 20;
const MAX_MESSAGE = 200;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const stripAnsi = (s) => s.replace(ANSI, '');

function clip(text) {
  const one = String(text).replace(/\s+/g, ' ').trim();
  return one.length > MAX_MESSAGE ? `${one.slice(0, MAX_MESSAGE - 1)}…` : one;
}

const num = (m) => (m ? Number(m[1]) : undefined);

/** node:test: TAP (`# pass 3`, `not ok 2 - name` + a YAML block) or the spec reporter (`ℹ pass 3`, `✖ name`). */
function nodeTest(lines) {
  const text = lines.join('\n');
  const pass = num(/^\s*(?:#|ℹ)\s+pass\s+(\d+)\s*$/m.exec(text));
  const fail = num(/^\s*(?:#|ℹ)\s+fail\s+(\d+)\s*$/m.exec(text));
  if (pass === undefined && fail === undefined) return null;
  const skipped = num(/^\s*(?:#|ℹ)\s+skipped\s+(\d+)\s*$/m.exec(text));
  const failures = [];
  const tapAt = lines.map((l, i) => (/^\s*not ok \d+ - /.test(l) ? i : -1)).filter((i) => i >= 0);
  if (tapAt.length > 0) {
    for (const i of tapAt) {
      const name = lines[i].replace(/^\s*not ok \d+ - /, '').replace(/\s+#.*$/, '');
      let message = '';
      for (let j = i + 1; j < lines.length && !/^\s*(?:not )?ok \d+ - /.test(lines[j]); j += 1) {
        const m = /^\s*error:\s*(.*)$/.exec(lines[j]);
        if (m) {
          message = m[1].replace(/^['"]|['"]$/g, '');
          break;
        }
      }
      failures.push({ name, message });
    }
  } else {
    // Spec reporter: the "failing tests:" block repeats each failure with its message under it.
    const from = lines.findIndex((l) => /^✖ failing tests:/.test(l));
    const scan = from >= 0 ? lines.slice(from + 1) : lines;
    for (let i = 0; i < scan.length; i += 1) {
      const m = /^\s*✖ (.+?)(?: \([\d.]+m?s\))?$/.exec(scan[i]);
      if (!m) continue;
      let message = '';
      for (let j = i + 1; j < scan.length && /^\s{2,}\S/.test(scan[j]); j += 1) {
        if (/^\s*(?:✖|✔|﹣)\s/.test(scan[j])) break;
        message = scan[j].trim();
        break;
      }
      if (!failures.some((f) => f.name === m[1])) failures.push({ name: m[1], message });
    }
  }
  return { passed: pass, failed: fail ?? failures.length, skipped, failures };
}

/** mocha: `  12 passing (3s)`, `  1 failing`, then `  1) suite\n       test:\n     Error: msg`. */
function mocha(lines) {
  const text = lines.join('\n');
  const passed = num(/^\s*(\d+) passing\b/m.exec(text));
  const failed = num(/^\s*(\d+) failing\b/m.exec(text));
  if (passed === undefined && failed === undefined) return null;
  const skipped = num(/^\s*(\d+) pending\b/m.exec(text));
  const failures = [];
  const from = lines.findIndex((l) => /^\s*\d+ failing\b/.test(l));
  if (from >= 0) {
    for (let i = from + 1; i < lines.length; i += 1) {
      if (!/^\s{2}\d+\) /.test(lines[i])) continue;
      const parts = [lines[i].replace(/^\s*\d+\) /, '').trim()];
      let message = '';
      for (let j = i + 1; j < lines.length && !/^\s{2}\d+\) /.test(lines[j]); j += 1) {
        const t = lines[j].trim();
        if (!t) continue;
        if (/^(?:Assertion)?Error\b|^\w*Error\b/.test(t) || /:$/.test(t) === false) {
          message = t;
          break;
        }
        parts.push(t.replace(/:$/, ''));
      }
      failures.push({ name: parts.join(' '), message });
    }
  }
  return { passed, failed: failed ?? 0, skipped, failures };
}

/** jest: `Tests:       1 failed, 11 passed, 12 total`, `● suite › test` blocks. */
function jest(lines) {
  const line = lines.find((l) => /^Tests:\s/.test(l));
  if (!line) return null;
  const failed = num(/(\d+) failed/.exec(line)) ?? 0;
  const passed = num(/(\d+) passed/.exec(line));
  const skipped = num(/(\d+) skipped/.exec(line));
  const failures = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*● (.+)$/.exec(lines[i]);
    if (!m || /Console|Test suite failed to run/.test(m[1])) continue;
    let message = '';
    for (let j = i + 1; j < lines.length && !/^\s*● /.test(lines[j]); j += 1) {
      if (lines[j].trim()) {
        message = lines[j].trim();
        break;
      }
    }
    if (!failures.some((f) => f.name === m[1])) failures.push({ name: m[1], message });
  }
  return { passed, failed, skipped, failures };
}

/** pytest: `=== 1 failed, 11 passed in 0.5s ===` and `FAILED path::name - message`. */
function pytest(lines) {
  const line = [...lines].reverse().find((l) => /^=+ .*\b(?:passed|failed|error|errors)\b.* in [\d.]+s/.test(l));
  if (!line) return null;
  const failed = (num(/(\d+) failed/.exec(line)) ?? 0) + (num(/(\d+) errors?/.exec(line)) ?? 0);
  const passed = num(/(\d+) passed/.exec(line));
  const skipped = num(/(\d+) skipped/.exec(line));
  const failures = lines
    .map((l) => /^(?:FAILED|ERROR) (\S+?)(?: - (.*))?$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ name: m[1], message: m[2] || '' }));
  return { passed, failed, skipped, failures };
}

/** tsc: `file.ts(3,5): error TS2322: message`. */
function tsc(lines) {
  const errors = lines.map((l) => /^(.+?\(\d+,\d+\)|[^\s:]+:\d+:\d+)\s*[:-]\s*error (TS\d+): (.*)$/.exec(l)).filter(Boolean);
  if (errors.length === 0) return null;
  return {
    failed: errors.length,
    unit: 'type errors',
    failures: errors.map((m) => ({ name: `${m[1]} ${m[2]}`, message: m[3] })),
  };
}

/** The last resort: lines that look like a failure, so a failing unknown runner still shows something. */
function generic(lines) {
  const failures = lines
    .filter((l) => /^\s*(?:not ok|FAIL(?:ED)?\b|✗|✖|×|Error:|error:)/.test(l))
    .map((l) => ({ name: l.trim(), message: '' }));
  return { failed: failures.length, failures, generic: true };
}

const READERS = [nodeTest, mocha, jest, pytest, tsc];

/**
 * Parses a run's output into counts and failures; never null (an unreadable output gives the generic reading).
 * Returns { passed?, failed, skipped?, unit?, failures: [{name, message}], generic? }.
 */
function readResults(output) {
  const lines = stripAnsi(String(output)).split(/\r?\n/);
  for (const reader of READERS) {
    const r = reader(lines);
    if (r) return r;
  }
  return generic(lines);
}

/**
 * The text printed in place of the command's output.
 *   [beadweaver] <command>: exit 1 after 3.2 s; 11 passed, 1 failed
 *     FAILED name: message
 *   [beadweaver] full log: <path> (<lines> lines)
 * The log line is last, so an agent that pipes this through `tail -n 1` still gets the path.
 */
function summarise({ output, exit, ms, command, logPath }) {
  const text = String(output);
  const lineCount = text === '' ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length;
  const r = readResults(text);
  const parts = [];
  if (r.passed !== undefined) parts.push(`${r.passed} passed`);
  if (r.failed || r.passed !== undefined) parts.push(`${r.failed} ${r.unit === 'type errors' ? 'type errors' : 'failed'}`);
  if (r.skipped) parts.push(`${r.skipped} skipped`);
  const seconds = ms === undefined ? '' : ` after ${(ms / 1000).toFixed(1)} s`;
  const counts = parts.length ? `; ${parts.join(', ')}` : '';
  const head = command ? `${clip(command).slice(0, 80)}: ` : '';
  const out = [`[beadweaver] ${head}exit ${exit}${seconds}${counts}`];
  const shown = r.failures.slice(0, MAX_FAILURES);
  for (const f of shown) out.push(`  FAILED ${clip(f.name)}${f.message ? `: ${clip(f.message)}` : ''}`);
  if (r.failures.length > shown.length) out.push(`  ... and ${r.failures.length - shown.length} more failed (see the log)`);
  if (exit !== 0 && r.failures.length === 0) out.push('  (no failed test could be read from the output; the log has it all)');
  out.push(`[beadweaver] full log: ${logPath} (${lineCount} lines)`);
  return out.join('\n');
}

module.exports = { summarise, readResults, MAX_FAILURES, MAX_MESSAGE };
