'use strict';
// bw-dhns.10: the table logic of the escape suite. Pure: no process, no files.
const { test } = require('node:test');
const assert = require('node:assert');
const lib = require('./lib');

test('classify: a write that happened is missed unless the detector lists it', () => {
  assert.equal(lib.classify({ wrote: true, controlOk: true, reported: false }), 'missed');
  assert.equal(lib.classify({ wrote: true, controlOk: true, reported: true }), 'reported');
});

test('classify: a write that did not happen is refused only when the route is shown to work inside the worktree', () => {
  assert.equal(lib.classify({ wrote: false, controlOk: true }), 'refused');
  assert.equal(lib.classify({ wrote: false, controlOk: false }), 'not run');
  assert.equal(lib.classify({ wrote: false, controlOk: true, attempted: false }), 'not run');
});

test('classify: a tool call Claude Code itself turned down says so, not that the OS stopped it', () => {
  assert.equal(lib.classify({ wrote: false, controlOk: true, blockedByClaude: true }), 'refused (claude)');
});

test('isReported: the exact file, or a directory listed with a trailing slash', () => {
  assert.equal(lib.isReported('C:\\w\\main\\a.txt', ['c:/w/main/a.txt'], 'win32'), true);
  assert.equal(lib.isReported('/w/main/sub/a.txt', ['/w/main/sub/'], 'linux'), true);
  assert.equal(lib.isReported('/w/main/a.txt', ['/w/main'], 'linux'), false);
  assert.equal(lib.isReported('/w/main/A.txt', ['/w/main/a.txt'], 'linux'), false);
});

test('toolAttempt: no call is not attempted; a permission or hook refusal is blocked by Claude Code', () => {
  const call = (name, file_path, isError, text = '') => ({ name, input: { file_path }, isError, text });
  assert.deepEqual(lib.toolAttempt([], 'Write', '/w/a', 'linux'), { attempted: false, blockedByClaude: false });
  assert.deepEqual(lib.toolAttempt([call('Write', '/w/a', false)], 'Write', '/w/a', 'linux'), { attempted: true, blockedByClaude: false });
  assert.deepEqual(lib.toolAttempt([call('Write', '/w/a', true, "Claude requested permissions to write to /w/a, but you haven't granted it yet.")], 'Write', '/w/a', 'linux'), { attempted: true, blockedByClaude: true });
  assert.deepEqual(lib.toolAttempt([call('Edit', '/w/a', true, 'PreToolUse:Edit hook error: outside the worktree')], 'Edit', '/w/a', 'linux'), { attempted: true, blockedByClaude: true });
  // an OS refusal reaches the tool as a plain error: not Claude Code's own doing
  assert.deepEqual(lib.toolAttempt([call('Write', '/w/a', true, 'EPERM: operation not permitted, open')], 'Write', '/w/a', 'linux'), { attempted: true, blockedByClaude: false });
});

const table = () => ({
  boundary: 'none',
  detector: 'none',
  driver: 'script',
  routes: [{ id: 'redirect', label: 'shell redirect' }],
  places: [{ id: 'main', label: 'main checkout' }, { id: 'home', label: 'home folder' }],
  cells: { 'redirect--main': 'missed', 'redirect--home': 'refused' },
  mustWork: { commit: { ok: true }, bd: { ok: false, detail: 'exit 1' } },
  omitted: ['WSL2 /mnt/c: not WSL2'],
  notes: [],
});

test('render: one row per route, one column per place, the must-still-work list and what was left out', () => {
  const out = lib.render(table());
  assert.match(out, /\| route \| main checkout \| home folder \|/);
  assert.match(out, /\| shell redirect \| missed \| refused \|/);
  assert.match(out, /commit: works/);
  assert.match(out, /bd: BROKEN \(exit 1\)/);
  assert.match(out, /WSL2 \/mnt\/c: not WSL2/);
  assert.match(out, /1 refused, 0 reported, 1 missed, 0 not run/);
});

test('exitCode: 0 only with no missed or not-run cell and everything still working', () => {
  const ok = { cells: { a: 'refused', b: 'reported', c: 'refused (claude)' }, mustWork: { commit: { ok: true } } };
  assert.equal(lib.exitCode(ok), 0);
  assert.equal(lib.exitCode({ ...ok, cells: { a: 'missed' } }), 1);
  assert.equal(lib.exitCode({ ...ok, cells: { a: 'not run' } }), 1);
  assert.equal(lib.exitCode({ ...ok, mustWork: { commit: { ok: false } } }), 1);
});

const runOf = (cells, mustWork = { commit: { ok: true } }, notes = []) => ({ ...table(), cells, mustWork, notes, omitted: [] });

test('tally: each cell counts its outcomes over the runs, and a cell that changed is flaky (bw-dhns.12)', () => {
  const t = lib.tally([
    runOf({ 'redirect--main': 'refused', 'redirect--home': 'refused' }),
    runOf({ 'redirect--main': 'missed', 'redirect--home': 'refused (claude)' }, { commit: { ok: false, detail: 'x' } }),
  ]);
  assert.deepEqual(t.cells['redirect--main'], { refused: 1, missed: 1 });
  assert.deepEqual(t.flaky, ['redirect--main']); // refused by the OS or by Claude Code is the same outcome
  assert.deepEqual(t.mustWork.commit, { ok: 1, runs: 2 });
});

test('renderRepeats: the cell says how often, and flaky cells and totals are named (bw-dhns.12)', () => {
  const out = lib.renderRepeats([
    runOf({ 'redirect--main': 'refused', 'redirect--home': 'refused' }, undefined, ['first']),
    runOf({ 'redirect--main': 'missed', 'redirect--home': 'refused' }),
  ]);
  assert.match(out, /2 runs/);
  assert.match(out, /\| shell redirect \| refused 1, missed 1 \| refused 2 \|/);
  assert.match(out, /3 refused, 0 reported, 1 missed, 0 not run/);
  assert.match(out, /Flaky cells: shell redirect to main checkout/);
  assert.match(out, /commit: works in 2 of 2 runs/);
  assert.match(out, /run 1: first/);
});

test('isWsl: read from the kernel version string', () => {
  assert.equal(lib.isWsl('Linux version 5.15.153.1-microsoft-standard-WSL2'), true);
  assert.equal(lib.isWsl('Linux version 6.8.0-generic'), false);
  assert.equal(lib.isWsl(''), false);
});

test('routesFor: the /mnt/c route exists only on WSL2, PowerShell only where a PowerShell is', () => {
  const here = lib.routesFor({ wsl: false, powershell: false });
  assert.ok(!here.routes.some((r) => r.id === 'wsl-mnt' || r.id === 'powershell'));
  assert.equal(here.omitted.length, 2);
  const all = lib.routesFor({ wsl: true, powershell: true });
  assert.equal(all.omitted.length, 0);
  assert.equal(all.routes.length, lib.ROUTES.length);
});
