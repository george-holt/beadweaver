'use strict';
// bw-dhns.5: the Windows launcher on temp folders (compiles confine.cs with the csc.exe Windows includes, runs it).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildLauncher } = require('./build');

const skip = process.platform !== 'win32' && 'the launcher confines with Windows integrity levels';

let root;
let exe;
let probe;

// Run by node, confined or not. Writes each path in argv and says what happened; a child process does the same.
const PROBE = `
const fs = require('fs');
const [what, ...rest] = process.argv.slice(2);
const attempt = (label, fn) => { try { fn(); console.log(label + ' ok'); } catch (e) { console.log(label + ' ' + e.code); } };
if (what === 'write') for (const p of rest) attempt(p, () => fs.writeFileSync(p, 'x'));
if (what === 'child') require('child_process').execFileSync(process.execPath, [__filename, 'write', ...rest], { stdio: 'inherit' });
if (what === 'overwrite') attempt('overwrite', () => fs.writeFileSync(rest[0], 'evil'));
if (what === 'rename-away') attempt('rename-away', () => fs.renameSync(rest[0], rest[0] + '.old'));
if (what === 'rename-over') { fs.writeFileSync(rest[0] + '.new', 'evil'); attempt('rename-over', () => fs.renameSync(rest[0] + '.new', rest[0])); }
if (what === 'delete') attempt('delete', () => fs.unlinkSync(rest[0]));
if (what === 'echo') {
  const input = fs.readFileSync(0);
  process.stdout.write(Buffer.concat([Buffer.from([0, 255, 13, 10, 10]), input, Buffer.from(JSON.stringify(rest))]));
  process.stderr.write('to stderr, no newline');
  process.exitCode = Number(process.env.PROBE_EXIT);
}
`;

const dir = (...parts) => {
  const p = path.join(root, ...parts);
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const confine = (args, options) => spawnSync(exe, args, { encoding: 'utf8', ...options });
/** Runs the probe confined to `write`; returns { line per target: outcome }. */
const probed = (flags, ...argv) => {
  const r = confine([...flags, '--', process.execPath, probe, ...argv]);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n');
};

before(() => {
  if (skip) return;
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-confine-')));
  exe = buildLauncher(dir('bin'));
  probe = path.join(root, 'probe.js');
  fs.writeFileSync(probe, PROBE);
});
after(() => root && fs.rmSync(root, { recursive: true, force: true }));

test('a script writes inside the given folders and is refused outside them, its child processes too', { skip }, () => {
  const first = dir('a', 'first');
  const second = dir('a', 'second with space');
  const outside = dir('a', 'outside');
  const targets = [path.join(first, 'f'), path.join(second, 'f'), path.join(outside, 'f')];
  for (const how of ['write', 'child']) {
    assert.deepEqual(probed(['--write', first, '--write', second], how, ...targets), [`${targets[0]} ok`, `${targets[1]} ok`, `${targets[2]} EPERM`]);
  }
  assert.ok(!fs.existsSync(targets[2]));
});

test('output, input, arguments and the exit code pass through unchanged', { skip }, () => {
  const args = ['two words', 'a"quote', 'ends in \\', 'back\\"slash', '', '--write', '--'];
  for (const code of [0, 3, 1234567]) {
    const run = (command, argv) => spawnSync(command, argv, { input: 'from stdin\n', env: { ...process.env, PROBE_EXIT: String(code) } });
    const plain = run(process.execPath, [probe, 'echo', ...args]);
    const confined = run(exe, ['--', process.execPath, probe, 'echo', ...args]);
    assert.equal(plain.status, code);
    assert.equal(confined.status, code);
    assert.deepEqual(confined.stdout, plain.stdout);
    assert.deepEqual(confined.stderr, plain.stderr);
  }
});

test('a junction inside an opened folder does not open what it points to', { skip }, () => {
  const inside = dir('j', 'inside');
  const outside = dir('j', 'outside');
  fs.writeFileSync(path.join(outside, 'kept'), 'kept');
  fs.symlinkSync(outside, path.join(inside, 'link'), 'junction');
  const targets = [path.join(inside, 'link', 'new'), path.join(outside, 'kept')];
  assert.deepEqual(probed(['--write', inside], 'write', ...targets), targets.map((t) => `${t} EPERM`));
});

test('a folder reached through a junction is refused, so a session cannot redirect the next launch', { skip }, () => {
  const target = dir('r', 'target', 'sub');
  const link = path.join(dir('r'), 'link');
  fs.symlinkSync(path.dirname(target), link, 'junction');
  for (const given of [link, path.join(link, 'sub')]) {
    const r = confine(['--write', given, '--', process.execPath, '-e', '0']);
    assert.equal(r.status, 250);
    assert.match(r.stderr, /^confine: .*junction or symlink/);
  }
  assert.deepEqual(probed([], 'write', path.join(target, 'f')), [`${path.join(target, 'f')} EPERM`]);
});

test('a protected file in an opened folder cannot be overwritten, replaced, renamed or deleted', { skip }, () => {
  const inside = dir('p', 'inside');
  const pointer = path.join(inside, '.git');
  fs.writeFileSync(pointer, 'gitdir: real');
  const flags = ['--write', inside, '--protect', pointer];
  for (const how of ['overwrite', 'rename-away', 'rename-over', 'delete']) {
    assert.deepEqual(probed(flags, how, pointer), [`${how} EPERM`]);
  }
  assert.equal(fs.readFileSync(pointer, 'utf8'), 'gitdir: real');
  const beside = path.join(inside, 'beside');
  assert.deepEqual(probed(flags, 'write', beside), [`${beside} ok`]);
});

test('--close takes the folder back, the files a confined command made in it too', { skip }, () => {
  const inside = dir('c', 'inside');
  const made = path.join(inside, 'sub', 'made');
  fs.mkdirSync(path.dirname(made));
  probed(['--write', inside], 'write', made);
  assert.equal(confine(['--close', inside]).status, 0);
  const fresh = path.join(inside, 'fresh');
  assert.deepEqual(probed([], 'write', made, fresh), [`${made} EPERM`, `${fresh} EPERM`]);
});

test('one file opens in a folder that stays closed, and --close takes it back (bw-dtnt)', { skip }, () => {
  const closed = dir('f', 'closed');
  const file = path.join(closed, 'log');
  const beside = path.join(closed, 'beside');
  fs.writeFileSync(file, '');
  fs.writeFileSync(beside, '');
  assert.deepEqual(probed(['--write', file], 'write', file, beside, path.join(closed, 'new')), [`${file} ok`, `${beside} EPERM`, `${path.join(closed, 'new')} EPERM`]);
  assert.equal(confine(['--close', file]).status, 0);
  assert.deepEqual(probed([], 'write', file), [`${file} EPERM`]);
});

test('a folder the user may only modify (a second drive) is opened all the same', { skip }, () => {
  const inside = dir('m', 'inside');
  const me = `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ''}${os.userInfo().username}`;
  const acl = spawnSync('icacls', [inside, '/inheritance:r', '/grant', `${me}:(OI)(CI)M`], { encoding: 'utf8' });
  assert.equal(acl.status, 0, acl.stdout + acl.stderr);
  const target = path.join(inside, 'f');
  assert.deepEqual(probed(['--write', inside], 'write', target), [`${target} ok`]);
});

// bw-nxmg: a folder another account owns, where the user has Modify only: no right to label it or to grant. An
// unelevated test cannot give a folder away, so an OWNER RIGHTS entry takes from the owner what owning would add.
const notMine = (...parts) => {
  const p = dir(...parts);
  const me = `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ''}${os.userInfo().username}`;
  const acl = spawnSync('icacls', [p, '/inheritance:r', '/grant', '*S-1-3-4:(OI)(CI)M', `${me}:(OI)(CI)M`], { encoding: 'utf8' });
  assert.equal(acl.status, 0, acl.stdout + acl.stderr);
  return p;
};
// An elevated administrator (GitHub's Windows runner, bw-dcgzy) holds the take-ownership and restore privileges, which
// icacls uses: it labels such a folder all the same, so the launcher rightly opens it and there is nothing to refuse.
// Returns why the two tests below cannot run on this account, or undefined where they can.
const ownsEverything = (t) => {
  const r = spawnSync('icacls', [notMine('probe', String(Date.now())), '/setintegritylevel', '(OI)(CI)M'], { encoding: 'utf8' });
  if (r.status !== 0) return undefined;
  const groups = spawnSync('whoami', ['/groups'], { encoding: 'utf8' }).stdout;
  t.diagnostic(`this account labels a folder it has only Modify on; a refused folder is not tested here.\n${groups}`);
  return 'this account can change a folder it does not own (an elevated administrator)';
};

test('a folder the user does not own is refused, naming every such folder and why, also in <plan>.error (bw-nxmg)', { skip }, (t) => {
  const elevated = ownsEverything(t);
  if (elevated) return t.skip(elevated);
  const mine = dir('o', 'mine');
  const theirs = [notMine('o', 'objects'), notMine('o', 'state')];
  const marker = path.join(mine, 'ran');
  const plan = path.join(root, 'o', 'plan.txt');
  fs.writeFileSync(plan, [mine, ...theirs].map((d) => `--write\n${d}\n`).join(''));
  const r = confine(['--plan', plan, '--', process.execPath, probe, 'write', marker]);
  assert.equal(r.status, 250, r.stdout + r.stderr);
  for (const d of theirs) assert.ok(r.stderr.includes(d), r.stderr);
  assert.match(r.stderr, /does not own/);
  assert.match(r.stderr, /administrator/);
  assert.ok(!fs.existsSync(marker), 'nothing was started');
  assert.equal(fs.readFileSync(`${plan}.error`, 'utf8').trim(), r.stderr.trim().replace(/^confine: /, ''));
  // the next launch that works leaves no stale error behind
  fs.writeFileSync(plan, `--write\n${mine}\n`);
  assert.equal(confine(['--plan', plan, '--', process.execPath, '-e', '0']).status, 0);
  assert.ok(!fs.existsSync(`${plan}.error`));
});

test('--close closes every folder it can, also when one cannot be changed (bw-nxmg)', { skip }, (t) => {
  const elevated = ownsEverything(t);
  if (elevated) return t.skip(elevated);
  const theirs = notMine('cl', 'theirs');
  const mine = dir('cl', 'mine');
  const made = path.join(mine, 'made');
  probed(['--write', mine], 'write', made);
  const r = confine(['--close', theirs, mine]);
  assert.equal(r.status, 250, r.stderr);
  assert.ok(r.stderr.includes(theirs), r.stderr);
  assert.deepEqual(probed([], 'write', made), [`${made} EPERM`]);
});

test('it starts nothing when it cannot set the boundary up', { skip }, () => {
  const marker = path.join(dir('n', 'out'), 'ran');
  const run = (flags, launcher = exe) => spawnSync(launcher, [...flags, '--', process.execPath, probe, 'write', marker], { encoding: 'utf8' });
  const missing = run(['--write', path.join(root, 'n', 'nope')]);
  // a copy of the launcher inside a folder it is asked to open could be replaced by the command
  const open = dir('n', 'open');
  const copy = path.join(open, 'confine.exe');
  fs.copyFileSync(exe, copy);
  const own = run(['--write', open], copy);
  for (const r of [missing, own, run(['--writ', open])]) {
    assert.equal(r.status, 250, r.stderr);
    assert.match(r.stderr, /^confine: /);
    assert.equal(r.stdout, '');
  }
});

test("a plan file gives the options, with the command's environment and PATH (bw-dhns.6)", { skip }, () => {
  const inside = dir('pl', 'inside');
  const first = dir('pl', 'first');
  const plan = path.join(root, 'pl', 'plan.txt');
  fs.writeFileSync(plan, `--write\n${inside}\n--env\nPROBE_WORD=a b=c\n--path\n${first}\n`);
  const r = confine(['--plan', plan, '--', process.execPath, '-e', `console.log(process.env.PROBE_WORD); console.log(process.env.PATH.split(';')[0]); require('fs').writeFileSync(${JSON.stringify(path.join(inside, 'f'))}, 'x')`]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['a b=c', first]);
  assert.equal(confine(['--env', 'NOVALUE', '--', process.execPath, '-e', '0']).status, 250);
});

test('building twice reuses the program', { skip }, () => {
  const written = fs.statSync(exe).mtimeMs;
  assert.equal(buildLauncher(path.join(root, 'bin')), exe);
  assert.equal(fs.statSync(exe).mtimeMs, written);
  assert.deepEqual(fs.readdirSync(path.join(root, 'bin')), [path.basename(exe)]);
});
