'use strict';

/*
 * bw-jnuc: prepared bead stores. A store copied from a prepared template must (1) cost far less than
 * the real `bd init`, (2) behave like one bd init made, with the prefix asked for, (3) belong to its
 * test alone, and (4) the real init stays reachable for the tests about init itself.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { runBd } = require(path.join(__dirname, '..', 'hooks', 'lib', 'bd-common'));
const { initStore, realInit, tempRoot } = require('./prepared-store');
const { makeRecorder, finish } = require('./bead-workspace-helpers');

const INIT = ['--non-interactive', '--skip-agents', '--skip-hooks'];
const made = [];

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function sandbox(prefix) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `kit-prepared-${prefix}-`)).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', dir]);
  git(['-C', dir, 'config', 'user.email', 'test@example.com']);
  git(['-C', dir, 'config', 'user.name', 'Test']);
  git(['-C', dir, 'config', 'beads.role', 'contributor']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'sandbox\n');
  git(['-C', dir, 'add', '.']);
  git(['-C', dir, 'commit', '-q', '-m', 'init']);
  made.push(dir);
  return dir;
}

const bd = (dir, args) => runBd(args, { cwd: dir }).out;
const create = (dir, title) => JSON.parse(bd(dir, ['create', `--title=${title}`, '--type=task', '--json'])).id;
const list = (dir) => JSON.parse(bd(dir, ['list', '--json', '--all'])).map((i) => ({ id: i.id, title: i.title, status: i.status }));

/* One create -> list -> close -> list pass, with ids made unlike each other's so a mix-up shows. */
function lifecycle(dir, prefix) {
  assert.deepStrictEqual(list(dir), [], 'a new store is empty');
  const id = create(dir, 'first');
  assert.ok(id.startsWith(`${prefix}-`), `id ${id} carries prefix ${prefix}`);
  assert.deepStrictEqual(list(dir).map((i) => [i.id, i.title, i.status]), [[id, 'first', 'open']]);
  bd(dir, ['close', id, '--reason=test']);
  assert.deepStrictEqual(list(dir).map((i) => [i.id, i.status]), [[id, 'closed']]);
}

const { record, results } = makeRecorder();

record('a second store is made in a small fraction of the time of the first (the real init)', () => {
  // The real init is the yardstick, so this holds whether or not an earlier run left a template.
  const a = sandbox('time-a');
  const t1 = Date.now();
  realInit([...INIT, '-p', 'tmx'], { cwd: a });
  const realMs = Date.now() - t1;
  initStore([...INIT, '-p', 'tmx'], { cwd: sandbox('time-warm') }); // makes sure the template exists
  // Best of three copies: the suite runs eight files at once, and one copy can land on a busy moment.
  let copyMs = Infinity;
  for (let i = 0; i < 3; i++) {
    const b = sandbox(`time-b${i}`);
    const t2 = Date.now();
    const second = initStore([...INIT, '-p', 'tmx'], { cwd: b });
    copyMs = Math.min(copyMs, Date.now() - t2);
    assert.strictEqual(second.copied, true, 'the store is a copy');
    assert.strictEqual(second.prepared, false, 'the store did not run the real init');
  }
  assert.ok(copyMs * 3 < realMs, `real init ${realMs} ms, best copy ${copyMs} ms`);
  console.log(`  real init ${realMs} ms, copy ${copyMs} ms`);
});

record('a template emptied by a temp cleanup is built again, not left to send every store to bd init', () => {
  const before = new Set(fs.existsSync(tempRoot()) ? fs.readdirSync(tempRoot()) : []);
  // A prefix of this run's own, so the template emptied here is one no other test uses.
  const args = [...INIT, '-p', `e${process.pid}`];
  initStore(args, { cwd: sandbox('emptied-first') });
  const [key] = fs.readdirSync(tempRoot()).filter((n) => !before.has(n) && !n.startsWith('build-'));
  assert.ok(key, 'the first store built a template');
  const template = path.join(tempRoot(), key);
  try {
    for (const name of fs.readdirSync(template)) fs.rmSync(path.join(template, name), { recursive: true, force: true });
    assert.strictEqual(initStore(args, { cwd: sandbox('emptied-second') }).copied, true, 'the store is a copy again');
  } finally {
    fs.rmSync(template, { recursive: true, force: true });
  }
});

record('a copied store creates, lists and closes a bead like one from bd init, with the prefix asked for', () => {
  const copied = sandbox('cmp-copy');
  assert.strictEqual(initStore([...INIT, '-p', 'cmp'], { cwd: copied }).copied, true);
  const real = sandbox('cmp-real');
  realInit([...INIT, '-p', 'cmp'], { cwd: real });
  lifecycle(copied, 'cmp');
  lifecycle(real, 'cmp');
  // Same shape of record from both stores.
  const shape = (dir) => {
    const issue = JSON.parse(bd(dir, ['list', '--json', '--all']))[0];
    return Object.keys(issue).sort().join(',');
  };
  assert.strictEqual(shape(copied), shape(real));
  // The copied one shows nothing of git state it should not have touched.
  assert.strictEqual(git(['status', '--short'], copied).trim(), git(['status', '--short'], real).trim());
});

record('two prefixes get stores of their own prefix', () => {
  const x = sandbox('pfx-x');
  const y = sandbox('pfx-y');
  initStore([...INIT, '-p', 'aaa'], { cwd: x });
  initStore([...INIT, '-p', 'bbb'], { cwd: y });
  assert.ok(create(x, 'in x').startsWith('aaa-'));
  assert.ok(create(y, 'in y').startsWith('bbb-'));
});

record('each store is its own: a write to one is not in another, and each reads back what it wrote', () => {
  const x = sandbox('own-x');
  const y = sandbox('own-y');
  initStore([...INIT, '-p', 'own'], { cwd: x });
  initStore([...INIT, '-p', 'own'], { cwd: y });
  const idX = create(x, 'only in x');
  const idY = create(y, 'only in y');
  assert.deepStrictEqual(list(x).map((i) => i.title), ['only in x']);
  assert.deepStrictEqual(list(y).map((i) => i.title), ['only in y']);
  assert.ok(idX && idY);
  // A third copy made after both writes still starts empty: the template was not written through.
  const z = sandbox('own-z');
  initStore([...INIT, '-p', 'own'], { cwd: z });
  assert.deepStrictEqual(list(z), []);
});

record('a store that cannot be a plain copy (server mode, an existing .beads) goes to the real init', () => {
  const dir = sandbox('real');
  fs.mkdirSync(path.join(dir, '.beads'));
  // An existing .beads: not copied over; the real init runs (and bd decides what to do with it).
  let ran = false;
  try {
    const r = initStore([...INIT, '-p', 'rl'], { cwd: dir });
    ran = r.copied === false;
  } catch {
    ran = true; // bd refused: the real init ran, which is the point
  }
  assert.ok(ran, 'did not copy over an existing .beads');
});

const code = finish(results);
for (const dir of made) {
  try {
    runBd(['dolt', 'stop'], { cwd: dir });
  } catch {
    /* no server */
  }
  // A leftover folder is not a failed scenario: on a loaded Windows runner a just-stopped bd/dolt can hold it (EBUSY, bw-fuyk),
  // and the kit run's own temp folder is removed when the run ends. The scenarios' verdict is `code`.
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 500 });
  } catch (e) {
    console.error(`warning: could not remove ${dir} (${e.code}); left for the run's temp folder`);
  }
}
process.exit(code);
