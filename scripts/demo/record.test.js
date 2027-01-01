'use strict';
// Run: npm run compile && npm run compile:tests, then node --test scripts/demo/record.test.js
// The recording tests open a real VS Code window on a temp workspace (about a minute). They are skipped, saying why,
// without ffmpeg, a display or the compiled output, and in a tooling run; the other tests need none of those.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { findTool, probeMedia } = require('./recorder.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { mainCheckout } = require('./media-dir.js');

const ROOT = path.resolve(__dirname, '..', '..');
const COMMAND = path.join(__dirname, 'record.js');
const ID = 'bw-rcrd';
const CRITERIA = '1. The page opens.\n2. The heading changes.';

// The webview's own report of its size, so the recording is compared with the panel and not with what the command says.
const PANEL_SIZE = "'own-size ' + document_.defaultView.innerWidth + 'x' + document_.defaultView.innerHeight";
const SAMPLE = `module.exports = {
  panel: { open: 'gates' },
  criteria: [
    { criterion: 2, steps: [{ eval: "(() => { document_.querySelector('h1').textContent = 'Changed'; return 'changed'; })()" }] },
    { criterion: 1, steps: [{ eval: ${JSON.stringify(PANEL_SIZE)} }, { wait: 500 }] },
  ],
};
`;

/** A git repo standing for a bead's checkout, with the sample script in it: the media folder resolves inside it. */
function sampleRepo() {
  const dir = tempWorkspace('bw-record-test-');
  execFileSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(dir, 'sample.js'), SAMPLE);
  return dir;
}

function record(cwd, args, env = process.env) {
  return spawnSync(process.execPath, [COMMAND, ID, 'sample.js', ...args], { cwd, env, encoding: 'utf8', timeout: 8 * 60_000 });
}

const cannotRecord = () => {
  // A tooling run (scripts/run-script-tests.js) does not open windows on the user's screen; run this file by itself.
  if (process.env.BW_RUN_LOG_TIER) return `opens a VS Code window: run node --test scripts/demo/record.test.js`;
  if(!findTool('ffmpeg') || !findTool('ffprobe')) return 'ffmpeg/ffprobe not found';
  if (process.platform === 'linux' && !process.env.DISPLAY) return 'no display';
  for (const built of ['dist/extension.js', 'out/test/demo/cdp.js', 'out/dispatch/demoRecording.js']) {
    if (!fs.existsSync(path.join(ROOT, built))) return `${built} is not built`;
  }
  return false;
};

describe('a recording of a two-criterion script', { skip: cannotRecord() }, () => {
  let repo;
  let run;
  let read;
  before(() => {
    repo = sampleRepo();
    run = record(repo, []);
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    read = require(path.join(ROOT, 'out', 'dispatch', 'demoRecording.js')).readRecording(repo, ID, CRITERIA);
  }, { timeout: 10 * 60_000 });
  after(() => repo && removeTempWorkspace(repo));

  test('AC1: one after recording and two chapters in criterion order, read back by the recording reader', () => {
    assert.equal(read.kind, 'recording', JSON.stringify(read));
    const { after: file, before: earlier, chapters } = read.recording;
    assert.equal(file, 'recording/after.mp4');
    assert.equal(earlier, undefined);
    assert.deepEqual(chapters.map((c) => [c.criterion, c.before]), [[1, false], [2, false]]);
    assert.equal(chapters[0].start, 0);
    assert.equal(chapters[1].start, chapters[0].end);
    const video = probeMedia(findTool('ffprobe'), path.join(repo, '.beads', 'bw-media', ID, file)).video;
    assert.ok(Math.abs(video.duration - chapters[1].end) < 0.11, `video is ${video.duration}s, the last chapter ends at ${chapters[1].end}s`);
  });

  test('AC2: the recording is the panel alone, at its size on screen', () => {
    const [, w, h] = /own-size (\d+)x(\d+)/.exec(run.stdout);
    const [, winW, winH] = /window (\d+)x(\d+)/.exec(run.stdout);
    const video = probeMedia(findTool('ffprobe'), path.join(repo, '.beads', 'bw-media', ID, 'recording', 'after.mp4')).video;
    // H.264 needs even sides, so an odd panel loses its last pixel.
    assert.deepEqual([video.width, video.height], [Number(w) - (Number(w) % 2), Number(h) - (Number(h) % 2)]);
    assert.deepEqual([read.recording.width, read.recording.height], [video.width, video.height]);
    assert.ok(video.width < Number(winW) && video.height < Number(winH), `${video.width}x${video.height} is not smaller than the window ${winW}x${winH}`);
  });
});

describe('the command refuses a workspace that is not isolated', () => {
  let repo;
  before(() => { repo = sampleRepo(); });
  after(() => removeTempWorkspace(repo));

  const places = {
    'bw-demo': path.join(os.homedir(), 'source', 'bw-demo'),
    'the repo root': ROOT,
    '~/.claude': path.join(os.homedir(), '.claude'),
    'the live bead store': path.join(mainCheckout(ROOT), '.beads'),
  };
  for (const [name, dir] of Object.entries(places)) {
    test(`AC3: refuses ${name} and says which`, () => {
      const r = record(repo, ['--workspace', dir]);
      assert.equal(r.status, 1, r.stdout);
      assert.ok(r.stderr.includes(`it is ${name}`), r.stderr);
      assert.ok(!fs.existsSync(path.join(repo, '.beads')), 'nothing is written');
    });
  }

  test('AC3: refuses any other folder outside the temp folder', () => {
    const r = record(repo, ['--workspace', path.join(os.homedir(), 'some-project')]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /not under the temp folder/);
  });
});

// A sample branch: a small extension whose panel is red and says "Old" on main, and green with one more button on the
// bead branch. So what each recording shows is told apart by its colour.
const PAGE = (colour, extra) => `const vscode = require('vscode');
exports.activate = (context) => {
  context.subscriptions.push(vscode.commands.registerCommand('sample.show', () => {
    const panel = vscode.window.createWebviewPanel('sample', 'Sample', vscode.ViewColumn.One, {});
    panel.webview.html = '<body style="background:${colour}"><h1>Sample</h1>${extra}</body>';
  }));
};
`;
const MANIFEST = (scripts) => JSON.stringify({
  name: 'sample', publisher: 'sample', version: '0.0.1', engines: { vscode: '^1.90.0' }, main: './extension.js',
  contributes: { commands: [{ command: 'sample.show', title: 'Show sample' }] },
  ...(scripts ? { scripts } : {}),
});
const CHANGE_SCRIPT = `module.exports = {
  panel: { open: 'sample.show', expect: 'Sample' },
  criteria: [
    { criterion: 1, steps: [{ wait: 500 }] },
    { criterion: 2, steps: [{ click: '#new-button' }, { wait: 500 }] },
  ],
};
`;

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8' });
const worktrees = (dir) => git(dir, 'worktree', 'list').trim();
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bw-start-'));

/** `main` holds `start`'s files, the checked-out bead branch adds `branch`'s on top. Both are { path: content }. */
function branchRepo(start, branch) {
  const dir = tempWorkspace('bw-record-test-');
  const commit = (files, message) => {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', message);
  };
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  commit(start, 'start');
  git(dir, 'checkout', '-q', '-b', 'bead/bw-rcrd');
  commit(branch, 'change');
  return dir;
}

describe('the starting commit helper', () => {
  const made = [];
  const repoOf = (...a) => made[made.push(branchRepo(...a)) - 1];
  after(() => made.forEach(removeTempWorkspace));
  const { startingCommit, atStartingCommit } = require('./at-start.js');

  test('the starting commit is where the branch left main, also after main was merged back into it', () => {
    const repo = repoOf({ 'a.txt': '1' }, { 'b.txt': '2' });
    assert.equal(startingCommit(repo), git(repo, 'rev-parse', 'main').trim());
    git(repo, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(repo, 'c.txt'), '3');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'main moved');
    git(repo, 'update-ref', 'refs/beadweaver/main', 'HEAD');
    git(repo, 'checkout', '-q', 'bead/bw-rcrd');
    git(repo, 'merge', '-q', '--no-edit', 'refs/beadweaver/main');
    // Local main left behind: the landed tree is the newer answer.
    git(repo, 'branch', '-f', 'main', 'main~1');
    assert.equal(startingCommit(repo), git(repo, 'rev-parse', 'refs/beadweaver/main').trim());
  });

  test('AC3: the worktree is gone after the work passed and after it threw, and linked packages are left alone', async () => {
    const repo = repoOf({ 'a.txt': '1', '.gitignore': 'node_modules\n' }, { 'b.txt': '2' });
    fs.mkdirSync(path.join(repo, 'node_modules'));
    fs.writeFileSync(path.join(repo, 'node_modules', 'kept.txt'), 'kept');
    const before = worktrees(repo);
    const temp = leftovers();
    let seen;
    await atStartingCommit(repo, ({ dir }) => {
      seen = [fs.existsSync(path.join(dir, 'a.txt')), fs.existsSync(path.join(dir, 'b.txt')), fs.existsSync(path.join(dir, 'node_modules', 'kept.txt'))];
      assert.notEqual(worktrees(repo), before);
    });
    assert.deepEqual(seen, [true, false, true]);
    assert.equal(worktrees(repo), before);
    await assert.rejects(atStartingCommit(repo, () => { throw new Error('boom'); }), /boom/);
    assert.equal(worktrees(repo), before);
    assert.deepEqual(leftovers(), temp);
    assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'kept.txt')));
  });
});

/** The average colour of one frame of `file`, as [r, g, b]. */
const colourAt = (file, seconds) => [...execFileSync(findTool('ffmpeg'), ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];

describe('a recording of a branch with a visible change', { skip: cannotRecord() }, () => {
  let repo;
  let run;
  let worktreesBefore;
  let tempBefore;
  before(() => {
    repo = branchRepo(
      { '.gitignore': '.beads\n', 'package.json': MANIFEST(), 'extension.js': PAGE('rgb(200,0,0)', ''), 'sample.js': CHANGE_SCRIPT },
      { 'extension.js': PAGE('rgb(0,160,0)', '<button id="new-button">New</button>') },
    );
    worktreesBefore = worktrees(repo);
    tempBefore = leftovers();
    run = record(repo, []);
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  }, { timeout: 10 * 60_000 });
  after(() => repo && removeTempWorkspace(repo));
  const media = (name) => path.join(repo, '.beads', 'bw-media', ID, 'recording', name);
  const read = () => require(path.join(ROOT, 'out', 'dispatch', 'demoRecording.js')).readRecording(repo, ID, CRITERIA);

  test('AC1: a before recording of the starting commit, with the same chapters as the after one', () => {
    const { kind, recording } = read();
    assert.equal(kind, 'recording', JSON.stringify(read()));
    assert.equal(recording.before, 'recording/before.mp4');
    const end = recording.chapters.at(-1).end;
    for (const name of ['before.mp4', 'after.mp4']) {
      const { duration } = probeMedia(findTool('ffprobe'), media(name)).video;
      assert.ok(Math.abs(duration - end) < 0.11, `${name} is ${duration}s, the last chapter ends at ${end}s`);
    }
    const at = recording.chapters[0].end - 0.5;
    const [was, is] = [colourAt(media('before.mp4'), at), colourAt(media('after.mp4'), at)];
    assert.ok(was[0] > 120 && was[1] < 60, `the before frame is not red: ${was}`);
    assert.ok(is[1] > 90 && is[0] < 60, `the after frame is not green: ${is}`);
  });

  test('AC2: a criterion whose steps fail only on the starting commit has no before; the other records', () => {
    assert.deepEqual(read().recording.chapters.map((c) => [c.criterion, c.before]), [[1, true], [2, false]]);
    assert.match(run.stdout, /criterion 2: no before: .*new-button/);
  });

  test('AC3: no worktree or temp folder is left after a run that passed', () => {
    assert.equal(worktrees(repo), worktreesBefore);
    assert.deepEqual(leftovers(), tempBefore);
  });
});

test('AC3: no worktree is left after a run that failed on the starting commit', { skip: cannotRecord(), timeout: 10 * 60_000 }, () => {
  const repo = branchRepo(
    { '.gitignore': '.beads\n', 'package.json': MANIFEST({ compile: 'node missing.js' }), 'extension.js': PAGE('red', ''), 'sample.js': CHANGE_SCRIPT },
    { 'package.json': MANIFEST(), 'extension.js': PAGE('green', '<button id="new-button">New</button>') },
  );
  try {
    const worktreesBefore = worktrees(repo);
    const tempBefore = leftovers();
    const r = record(repo, []);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /building the starting commit/);
    assert.equal(worktrees(repo), worktreesBefore);
    assert.deepEqual(leftovers(), tempBefore);
    assert.ok(!fs.existsSync(path.join(repo, '.beads')), 'nothing is written');
  } finally {
    removeTempWorkspace(repo);
  }
});

test('AC4: without ffmpeg the command stops, says ffmpeg is needed and writes nothing', () => {
  const repo = sampleRepo();
  const empty = tempWorkspace('bw-record-nopath-');
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|localappdata)$/i.test(k)));
    const r = record(repo, [], { ...env, PATH: empty, LOCALAPPDATA: empty });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /ffmpeg is needed/);
    assert.ok(!fs.existsSync(path.join(repo, '.beads')), 'nothing is written');
  } finally {
    removeTempWorkspace(repo);
    removeTempWorkspace(empty);
  }
});
