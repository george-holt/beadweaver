'use strict';
// Run: node --test scripts/metrics/validation.test.js
// bw-tfwx.15: the validation report (`report.js --validation`): what the loop costs and what it catches.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validationReport, renderValidation, runValidationCli } = require('./validation.js');

const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, kind: 'validation', ...o });
const requested = (at, validation, extra = {}) => ev({ at, edge: 'requested', validation, ...extra });
const result = (at, validation, state, extra = {}) => ev({ at, edge: 'result', validation, state, ...extra });
const stop = (at, validation, why) => ev({ at, edge: 'stop', validation, stop: why, detail: 'x' });
const run = (validation, requestedBy, bead, start, minutes, state = 'passed') => ({
  id: `${validation}-${bead}-${start}`,
  check: 'verify',
  source: requestedBy,
  validation,
  requestedBy,
  beads: [bead],
  state,
  startedAt: start,
  endedAt: new Date(Date.parse(start) + minutes * 60000).toISOString(),
});
const landed = (id, handoffAt, closedAt, meta = {}) => ({ id, status: 'closed', closed_at: closedAt, metadata: { merged_commit: 'abc', handoff_at: handoffAt, ...meta } });

const D = '2026-12-10T10:00:00.000Z';
const at = (m) => new Date(Date.parse(D) + m * 60000).toISOString();

/** Two landed beads and one still open, with a small loop each. */
function data() {
  return {
    beads: [
      landed('bw-a', at(0), at(120)),
      landed('bw-b', at(0), at(60)),
      { id: 'bw-c', status: 'open', metadata: {} },
      { id: 'bw-r', status: 'open', issue_type: 'bug', metadata: { culprit_bead: 'bw-a', red_main_tier: 'unit', red_main_test: 't' } },
    ],
    comments: {
      'bw-a': [
        requested(at(1), 'unit'),
        result(at(3), 'unit', 'failed', { causes: ['boom <n>'], durationMs: 120000 }),
        requested(at(5), 'unit'),
        result(at(6), 'unit', 'passed', { reused: true }),
        requested(at(7), 'lint'),
        result(at(8), 'lint', 'passed', { durationMs: 60000 }),
        stop(at(9), 'unit', 'rounds-spent'),
      ],
      'bw-b': [
        requested(at(1), 'unit'),
        result(at(3), 'unit', 'failed', { causes: ['boom <n>', 'other'], durationMs: 180000 }),
        requested(at(4), 'unit'),
        result(at(5), 'unit', 'refused', { detail: 'no' }),
      ],
      'bw-c': [requested(at(1), 'lint'), result(at(2), 'lint', 'passed', { durationMs: 60000 }), stop(at(3), 'lint', 'budget-used')],
    },
    runs: [run('unit', 'verify', 'bw-a', at(20), 10), run('lint', 'verify', 'bw-a', at(31), 2), run('unit', 'queue', 'bw-b', at(40), 6, 'failed')],
  };
}

test('per validation: requests by who asked, the share met by reuse, minutes run, failures caught, optional requests that found nothing', () => {
  const r = validationReport(data());
  const unit = r.validations.find((v) => v.validation === 'unit');
  assert.deepStrictEqual(unit.asked, { agent: 3, queue: 1, verify: 1 }); // a refused request is not a served one
  assert.strictEqual(unit.reused, 1);
  assert.strictEqual(unit.minutes, 2 + 3 + 10 + 6);
  assert.strictEqual(unit.caught, 3); // two agent failures and the queue's failed run
  const lint = r.validations.find((v) => v.validation === 'lint');
  assert.deepStrictEqual(lint.asked, { agent: 2, verify: 1 });
  // bw-a's lint was also run by verify, so the agent's ask was not optional; bw-c's lint was, and found nothing
  assert.strictEqual(lint.optionalNothing, 1);
  assert.strictEqual(unit.optionalNothing, 0);
  const text = renderValidation(r);
  assert.match(text, /^validation\s+asked\s+reused\s+minutes\s+caught\s+optional found nothing/m);
  assert.match(text, /^unit\s+agent:3 queue:1 verify:1\s+20%\s+21\.0\s+3\s+0/m);
});

test('time from handoff to merged, validation minutes per landed bead and failures that reached the target', () => {
  const r = validationReport(data());
  assert.strictEqual(r.landed, 2);
  assert.strictEqual(r.handoffToMergedHours, 1.5); // median of 2 h and 1 h
  // landed beads' minutes: bw-a 2 + 10 + 2 + 1 = 15, bw-b 3 + 6 = 9; bw-c is not landed
  assert.strictEqual(r.minutesPerLanded, 12);
  assert.strictEqual(r.reachedTarget, 1);
  const text = renderValidation(r);
  assert.match(text, /handoff to merged \(median\): 1\.5 h/);
  assert.match(text, /validation minutes per landed bead: 12\.0/);
  assert.match(text, /failures that reached the target after merge: 1/);
});

test('causes by how many beads they hit, and the loop stop reasons', () => {
  const r = validationReport(data());
  assert.deepStrictEqual(r.causes[0], { cause: 'boom <n>', beads: 2 });
  assert.deepStrictEqual(r.causes[1], { cause: 'other', beads: 1 });
  assert.deepStrictEqual(r.stops, [
    { stop: 'budget-used', count: 1, beads: 1 },
    { stop: 'rounds-spent', count: 1, beads: 1 },
  ]);
  const text = renderValidation(r);
  assert.match(text, /^2 beads\s+boom <n>/m);
  assert.match(text, /^rounds-spent\s+1/m);
});

test('a period with no requests prints "no validation requests", never zeros', () => {
  assert.strictEqual(renderValidation(validationReport({ beads: [], comments: {}, runs: [] })), 'no validation requests\n');
  const d = data();
  // everything is before the period asked for
  const r = validationReport({ ...d, since: '2027-01-01T00:00:00.000Z' });
  const text = renderValidation(r);
  assert.strictEqual(text, 'no validation requests\n');
  assert.doesNotMatch(text, /\b0\b/);
});

test('the command prints the report for beads, journal and runs read from files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validation-report-'));
  const d = data();
  const file = (name, body) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, JSON.stringify(body));
    return p;
  };
  let out = '';
  const code = runValidationCli(['--validation', '--beads-json', file('b.json', d.beads), '--comments-json', file('c.json', d.comments), '--runs-json', file('r.json', d.runs)], (s) => (out += s));
  assert.strictEqual(code, 0);
  assert.match(out, /^unit\s+agent:3 queue:1 verify:1/m);
  fs.rmSync(dir, { recursive: true, force: true });
});
