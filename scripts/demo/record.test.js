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
