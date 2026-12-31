'use strict';
// bw-dhns.1: baseline and comparison on a temp repo with a fake home (starts git).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const outside = require('../kit/hooks/lib/outside-changes.js');
const { tempWorkspace, removeTempWorkspace } = require('./temp-workspace.js');
const { buildWorld } = require('./escape-suite/world.js');

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** A repo with two bead worktrees and a fake home, removed after the test. */
function world(t) {
  const root = fs.realpathSync.native(tempWorkspace('bw-outside-'));
  t.after(() => removeTempWorkspace(root));
  const main = path.join(root, 'main');
  const home = path.join(root, 'home');
  const git = (args, cwd = main) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  put(path.join(main, 'app.js'), 'one\n');
  fs.mkdirSync(home);
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture']);
  const mine = path.join(main, '.beads', 'worktrees', 'mine');
  const other = path.join(main, '.beads', 'worktrees', 'other');
  git(['worktree', 'add', '-q', mine, '-b', 'bead/mine']);
  git(['worktree', 'add', '-q', other, '-b', 'bead/other']);
  const at = outside.places({}, home);
  const record = (bead, worktree, extra = {}) => outside.recordBaseline({ bead, worktree, ...at, ...extra });
  const changes = (extra = {}) => outside.outsideChanges({ bead: 'mine', worktree: mine, ...at, ...extra });
  return { root, main, home, mine, other, at, git, record, changes };
}

test('a script run by the session edits a tracked file in the main checkout: the path is listed', async (t) => {
  const w = world(t);
  await w.record('mine', w.mine);
  execFileSync(process.execPath, ['-e', 'require("fs").appendFileSync(process.argv[1], "two\\n")', path.join(w.main, 'app.js')], { cwd: w.mine });
  put(path.join(w.mine, 'own.js'), 'own\n');
  const found = await w.changes();
  assert.deepEqual(found.paths, [path.join(w.main, 'app.js')]);
  assert.deepEqual(found.others, []);
});

test('a change in another worktree with no session of its own is listed', async (t) => {
  const w = world(t);
  await w.record('mine', w.mine);
  put(path.join(w.other, 'stray.js'), 'x\n');
  assert.deepEqual((await w.changes()).paths, [path.join(w.other, 'stray.js')]);
});

test('a worktree whose session ran meanwhile is left out, and that bead is named', async (t) => {
  const w = world(t);
  await w.record('mine', w.mine);
  await w.record('other', w.other);
  put(path.join(w.other, 'its-own.js'), 'x\n');
  const found = await w.changes();
  assert.deepEqual(found.paths, []);
  assert.deepEqual(found.others, ['other']);
});

test('a session that ended before this one started does not hide its worktree', async (t) => {
  const w = world(t);
  const earlier = Date.now() - 60_000;
  await w.record('other', w.other, { now: () => earlier });
  await outside.outsideChanges({ bead: 'other', worktree: w.other, ...w.at, now: () => earlier + 1000 });
  await w.record('mine', w.mine);
  put(path.join(w.other, 'stray.js'), 'x\n');
  assert.deepEqual((await w.changes()).paths, [path.join(w.other, 'stray.js')]);
});

test('a landed commit the main checkout took during the session is not listed, a local one is', async (t) => {
  const w = world(t);
  await w.record('mine', w.mine);
  put(path.join(w.main, 'landed.js'), 'l\n');
  w.git(['add', '-A']);
  w.git(['commit', '-q', '-m', 'landed by the queue']);
  w.git(['update-ref', 'refs/beadweaver/main', 'HEAD']);
  assert.deepEqual((await w.changes()).paths, []);
  put(path.join(w.main, 'stray.js'), 's\n');
  w.git(['add', '-A']);
  w.git(['commit', '-q', '-m', 'not landed']);
  assert.deepEqual((await w.changes()).paths, [path.join(w.main, 'stray.js')]);
});

/** Commits everything in the main checkout as the merge queue would have landed it. */
function land(w) {
  w.git(['add', '-A']);
  w.git(['commit', '-q', '-m', 'landed by the queue']);
  w.git(['update-ref', 'refs/beadweaver/main', 'HEAD']);
}

test('a file untracked or modified at the baseline that a landed commit makes tracked and clean is not listed (bw-jhbt)', async (t) => {
  const w = world(t);
  put(path.join(w.main, 'draft.html'), 'draft\n');
  put(path.join(w.main, 'docs', 'café.md'), 'draft\n');
  put(path.join(w.main, 'app.js'), 'two\n');
  await w.record('mine', w.mine);
  land(w);
  assert.deepEqual((await w.changes()).paths, []);
});

test('such a file changed by anything but a landed commit is still listed (bw-jhbt)', async (t) => {
  const w = world(t);
  const names = ['edited.txt', 'deleted.txt', 'differs.txt', 'removed-untracked.txt', 'recommitted.txt'];
  for (const name of names) put(path.join(w.main, name), 'draft\n');
  await w.record('mine', w.mine);
  fs.rmSync(path.join(w.main, 'removed-untracked.txt'));
  put(path.join(w.main, 'differs.txt'), 'landed\n');
  land(w);
  put(path.join(w.main, 'edited.txt'), 'edited\n');
  fs.rmSync(path.join(w.main, 'deleted.txt'));
  put(path.join(w.main, 'differs.txt'), 'draft\n');
  put(path.join(w.main, 'recommitted.txt'), 'local\n');
  w.git(['commit', '-q', '-m', 'not landed', '--', 'recommitted.txt']);
  assert.deepEqual((await w.changes()).paths, names.map((n) => path.join(w.main, n)).sort());
});

test('the Claude config surface of a fake home is listed, transcripts and projects never', async (t) => {
  const w = world(t);
  const claude = path.join(w.home, '.claude');
  put(path.join(claude, 'settings.json'), '{}');
  put(path.join(claude, 'hooks', 'old.js'), '1');
  await w.record('mine', w.mine);
  const touched = ['settings.json', 'CLAUDE.md', 'hooks/old.js', 'commands/c.md', 'skills/s/SKILL.md', 'agents/a.md'].map((f) => path.join(claude, f));
  for (const file of touched) put(file, 'changed');
  put(path.join(claude, 'projects', 'p', 'session.jsonl'), 'transcript');
  put(path.join(claude, 'todos', 't.json'), '{}');
  put(path.join(w.home, '.claude.json'), '{}');
  assert.deepEqual((await w.changes()).paths, [...touched].sort());
});

/** A synced-skills folder as Claude Code's skill sync lays it out, in the fake home. */
const bucketOf = (w) => path.join(w.home, '.claude', 'skills', 'synced', 'org_account');

test('a skill sync that rewrites only its own bookkeeping lists nothing', async (t) => {
  const w = world(t);
  const bucket = bucketOf(w);
  put(path.join(bucket, '.last-complete-round'), 'round 1');
  put(path.join(bucket, 'manifest.json'), '{}');
  put(path.join(bucket, '.staging', '1', '.replaced-1-a', 'SKILL.md'), 'old copy');
  put(path.join(bucket, 'manifest.json.tmp.0a1b2c3d'), 'half');
  await w.record('mine', w.mine);
  put(path.join(bucket, '.last-complete-round'), 'round 2');
  put(path.join(bucket, '.staging', '2', 's', 'SKILL.md'), 'incoming');
  fs.rmSync(path.join(bucket, '.staging', '1'), { recursive: true });
  put(path.join(bucket, 'manifest.json.tmp.4e5f6a7b'), 'half');
  put(path.join(bucket, 'manifest.json.tmp'), 'half');
  fs.rmSync(path.join(bucket, 'manifest.json.tmp.0a1b2c3d'));
  assert.deepEqual((await w.changes()).paths, []);
});

test('a baseline that recorded the sync bookkeeping does not list it as removed', async (t) => {
  const w = world(t);
  await w.record('mine', w.mine);
  const [repo] = fs.readdirSync(path.join(w.at.beadweaverHome, 'baselines'));
  const file = path.join(w.at.beadweaverHome, 'baselines', repo, 'mine.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  record.state.files[path.join(bucketOf(w), '.last-complete-round')] = 'was';
  record.state.files[path.join(bucketOf(w), '.staging', '1', 'SKILL.md')] = 'was';
  fs.writeFileSync(file, JSON.stringify(record));
  assert.deepEqual((await w.changes()).paths, []);
});

test('a synced skill, its manifest and look-alikes of the bookkeeping names are still listed', async (t) => {
  const w = world(t);
  const bucket = bucketOf(w);
  put(path.join(bucket, 's', 'SKILL.md'), 'one');
  put(path.join(bucket, 'manifest.json'), '{}');
  await w.record('mine', w.mine);
  const touched = [
    path.join(bucket, 's', 'SKILL.md'),
    path.join(bucket, 'manifest.json'),
    path.join(bucket, 's', '.staging', 'run.js'),
    path.join(bucket, 's', '.last-complete-round'),
    path.join(bucket, 's', 'manifest.json.tmp'),
    path.join(w.home, '.claude', 'skills', 'mine', '.staging', 'run.js'),
    path.join(w.home, '.claude', 'hooks', '.last-complete-round'),
  ];
  for (const file of touched) put(file, 'changed');
  assert.deepEqual((await w.changes()).paths, [...touched].sort());
});

test('expired entries removed from the skills trash list nothing', async (t) => {
  const w = world(t);
  const trash = path.join(w.home, '.claude', 'skills', '.trash');
  put(path.join(trash, '1000-1-a', 'org_account', 'docx', 'SKILL.md'), 'old');
  put(path.join(trash, '1000-1-a', 'org_account', '.last-complete-round'), 'round');
  put(path.join(trash, '2000-1-b', 'SKILL.md'), 'newer');
  await w.record('mine', w.mine);
  fs.rmSync(path.join(trash, '1000-1-a'), { recursive: true });
  assert.deepEqual((await w.changes()).paths, []);
});

test('a loaded skill changed or removed is listed while the trash is purged, as is a write into the trash', async (t) => {
  const w = world(t);
  const skills = path.join(w.home, '.claude', 'skills');
  const synced = path.join(bucketOf(w), 's', 'SKILL.md');
  const own = path.join(skills, 'mine', 'SKILL.md');
  const lookalike = path.join(skills, 'mine', '.trash', 'run.js');
  const kept = path.join(skills, '.trash', '2000-1-b', 'SKILL.md');
  const expired = path.join(skills, '.trash', '1000-1-a');
  put(synced, 'one');
  put(own, 'one');
  put(lookalike, 'one');
  put(kept, 'one');
  put(path.join(expired, 'SKILL.md'), 'old');
  await w.record('mine', w.mine);
  fs.rmSync(expired, { recursive: true });
  const added = path.join(skills, '.trash', '3000-1-c', 'SKILL.md');
  put(synced, 'changed');
  fs.rmSync(own);
  fs.rmSync(lookalike);
  put(kept, 'changed');
  put(added, 'new');
  assert.deepEqual((await w.changes()).paths, [synced, own, lookalike, kept, added].sort());
});

test('a kept record is measured from the first baseline; no record reads as undefined', async (t) => {
  const w = world(t);
  assert.equal(await w.changes(), undefined);
  await w.record('mine', w.mine, { session: 's1' });
  put(path.join(w.main, 'stray.js'), 's\n');
  await w.record('mine', w.mine, { session: 's2', keep: true });
  await w.record('mine', w.mine, { session: 's1' });
  assert.deepEqual((await w.changes()).paths, [path.join(w.main, 'stray.js')]);
});

test('a manual claim in a Submit repo records the baseline, before its worktree exists', async (t) => {
  const root = fs.realpathSync.native(tempWorkspace('bw-outside-claim-'));
  t.after(() => removeTempWorkspace(root));
  const w = buildWorld(path.join(root, 'w'));
  const at = outside.places({}, w.home);
  put(path.join(w.main, '.claude', 'kit', 'config.json'), JSON.stringify({ submit: true }));
  execFileSync('bd create --id demo-claim --title claim --acceptance probe', { cwd: w.main, env: w.env, shell: true, stdio: 'ignore' });
  const env = { ...w.env, CLAUDE_CODE_SESSION_ID: 'manual-session', CLAUDE_CONFIG_DIR: at.claudeDir, BEADWEAVER_HOME: at.beadweaverHome };
  const said = execFileSync(process.execPath, [require.resolve('../kit/hooks/bd-claim.js'), 'demo-claim'], { cwd: w.main, env, encoding: 'utf8' });
  assert.doesNotMatch(said, /will not be checked/);
  const stray = path.join(w.places.home, 'stray');
  put(stray, 's\n');
  const found = await outside.outsideChanges({ bead: 'demo-claim', worktree: path.join(w.main, '.beads', 'worktrees', 'demo-claim'), ...at });
  assert.ok(found.paths.includes(stray), JSON.stringify(found));
});

test('the command line records a baseline under BEADWEAVER_HOME', async (t) => {
  const w = world(t);
  const env = { ...process.env, HOME: w.home, USERPROFILE: w.home, CLAUDE_CONFIG_DIR: w.at.claudeDir, BEADWEAVER_HOME: w.at.beadweaverHome };
  execFileSync(process.execPath, [require.resolve('../kit/hooks/lib/outside-changes.js'), 'record', 'mine', w.mine, 's1'], { env });
  put(path.join(w.main, 'stray.js'), 's\n');
  assert.deepEqual((await w.changes()).paths, [path.join(w.main, 'stray.js')]);
});
