'use strict';
// Run: node --test scripts/ci-workflow.test.js
// The CI workflow and its setup action are only ever run by GitHub, so a typo in them shows up as a red run
// on the next push (bw-fuyk). This reads both files and checks the mistakes that cost a run: invalid YAML, a job with no
// time limit, a continue-on-error that is not tied to the matrix OS, a matrix that stops at the first red OS,
// and a Dolt checksum that is not a sha256. It cannot tell whether GitHub accepts an expression (actionlint does).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const workflow = yaml.load(read('.github/workflows/ci.yml'));
const jobs = Object.entries(workflow.jobs);

test('the workflow and the setup action are valid YAML with the keys GitHub needs', () => {
  assert.ok(jobs.length > 0, 'the workflow has jobs');
  for (const [name, job] of jobs) assert.ok(job['runs-on'] && job.steps, `${name} has runs-on and steps`);
  const action = yaml.load(read('.github/actions/setup/action.yml'));
  assert.strictEqual(action.runs.using, 'composite');
  for (const step of action.runs.steps) assert.ok(step.run || step.uses, `a setup step is neither run nor uses: ${JSON.stringify(step)}`);
});

test('every job has a time limit, so a hung runner fails in minutes, not six hours', () => {
  for (const [name, job] of jobs) {
    // A number, or the one expression that picks a shorter limit for macOS (bw-mzqx): every number in it is up to 60.
    const limit = job['timeout-minutes'];
    const numbers = typeof limit === 'string' && /^\$\{\{ matrix\.os == '[a-z-]+' && \d+ \|\| \d+ \}\}$/.test(limit) ? limit.match(/\d+/g).map(Number) : [limit];
    assert.ok(numbers.every((n) => Number.isInteger(n) && n <= 60), `${name}: timeout-minutes is a number up to 60`);
  }
});

test('a job that runs on a matrix of operating systems does not stop the others when one is red', () => {
  for (const [name, job] of jobs) {
    if (!job.strategy?.matrix?.os) continue;
    assert.strictEqual(job.strategy['fail-fast'], false, `${name}: fail-fast is false`);
  }
});

test('continue-on-error is decided by the matrix OS, never switched on for every leg', () => {
  for (const [name, job] of jobs) {
    if (!('continue-on-error' in job)) continue;
    assert.match(String(job['continue-on-error']), /matrix\.os/, `${name}: continue-on-error names matrix.os, so Linux stays gating`);
    assert.ok(!/ubuntu/.test(String(job['continue-on-error']).replace(/!=\s*'ubuntu-latest'/, '')), `${name}: the Linux leg is never made non-blocking`);
  }
});

test('every pinned Dolt checksum is a sha256 (64 hex characters)', () => {
  const sums = [...read('.github/actions/setup/action.yml').matchAll(/sum=([0-9a-fA-F]+)/g)].map((m) => m[1]);
  assert.ok(sums.length >= 3, 'one checksum per operating system');
  for (const s of sums) assert.match(s, /^[0-9a-f]{64}$/, `checksum ${s}`);
});
