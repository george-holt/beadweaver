'use strict';

// The Dale cut's section 3 (bw-dbjw.6): the farewell bead's session asks live, then commits a farewell() that says
// "Bye" rather than "Goodbye", and the verify gate's check catches it; the README bead passes and is merged.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s3 = require('./section3');
const { sessionOutput } = require('../fake-session');
const { plan } = require('../fake-claude');

function inTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dale-s3-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the gate check fails a farewell() that does not say Goodbye, naming what it got', () => {
  inTemp((dir) => {
    fs.writeFileSync(path.join(dir, 'farewell.py'), s3.BROKEN_FAREWELL);
    const r = s3.checkFarewell(dir);
    assert.strictEqual(r.ok, false);
    assert.match(r.lines.join('\n'), /FAILED test_farewell: farewell\("Ada"\) returned "Bye, Ada!", expected "Goodbye, Ada!"/);
  });
});

test('the gate check passes a correct farewell(), and a change with no farewell.py (the README bead)', () => {
  inTemp((dir) => {
    assert.strictEqual(s3.checkFarewell(dir).ok, true);
    fs.writeFileSync(path.join(dir, 'farewell.py'), 'def farewell(name):\n    return f"Goodbye, {name}!"\n');
    const r = s3.checkFarewell(dir);
    assert.strictEqual(r.ok, true);
    assert.match(r.lines.join('\n'), /1 passed/);
  });
});

test("BW_FAKE_OUTPUT replaces a bead's scripted file with the one it names; other beads keep scripted/<id>.md", () => {
  const env = { BW_FAKE_OUTPUT: JSON.stringify(s3.sessionOutputs('demo-farewell.1')) };
  assert.deepStrictEqual(sessionOutput('demo-farewell.1', { title: 't' }, env), { rel: 'farewell.py', content: s3.BROKEN_FAREWELL, also: [] });
  assert.strictEqual(sessionOutput('demo-farewell.3', { title: 't' }, env).rel, path.join('scripted', 'demo-farewell.3.md'));
});

test('events.json: both beads dispatched, the farewell bead fails verify, the README bead passes and is the one merged', () => {
  const ids = { askBead: 'a', mergeBead: 'm' };
  const good = [
    { t: 1, kind: 'dispatched', beadId: 'a' },
    { t: 1, kind: 'running', beadId: 'a' },
    { t: 2, kind: 'dispatched', beadId: 'm' },
    { t: 9, kind: 'verify-fail', beadId: 'a' },
    { t: 10, kind: 'verify-pass', beadId: 'm' },
    { t: 20, kind: 'merged', beadId: 'm' },
  ];
  assert.deepStrictEqual(s3.checkSection3Events(good, ids), []);
  const failures = s3.checkSection3Events(
    [good[0], { t: 10, kind: 'verify-pass', beadId: 'a' }, { t: 20, kind: 'merged', beadId: 'a' }],
    ids,
  ).join('; ');
  assert.match(failures, /2 dispatched/);
  assert.match(failures, /verify-pass .* m/);
  assert.match(failures, /merged .* m/);
  assert.match(failures, /verify-fail .* a/);
  assert.match(s3.checkSection3Events([...good, { t: 30, kind: 'verify-pass', beadId: 'a' }], ids).join(), /exactly one verify-pass/);
});

test("the farewell bead's question is one single-select ask fake-claude raises live on its launch", () => {
  const env = s3.sessionEnv({ askBead: 'demo-farewell.1', lingers: { 'demo-farewell.3': 12 } });
  const p = plan(['-p', '/bw-dispatch demo-farewell.1'], env, '/x');
  assert.strictEqual(p.liveAsk.toolUseId, s3.TOOL_USE_ID);
  const [q] = p.liveAsk.input.questions;
  assert.strictEqual(q.multiSelect, false);
  assert.ok(q.options.some((o) => o.label === s3.ANSWER), `the scripted answer "${s3.ANSWER}" is one of the options`);
  assert.deepStrictEqual(plan(['-p', '/bw-dispatch demo-farewell.3'], env, '/x').argv, ['demo-farewell.3', '--linger', '12']);
});
