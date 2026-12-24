#!/usr/bin/env node
'use strict';

/*
 * The demo of epic bw-dhns (bw-dhns.9): `npm run demo:boundary [-- --out <dir>]`, on Windows with Docker running.
 * Records a real VS Code window on a seeded temp repo (never bw-demo, never ~/.beadweaver or ~/.claude):
 *   1. a dispatched session's script file writes into the main checkout and Windows refuses it
 *   2. the same under the Claude Code sandbox in the Linux lane's image, shown in a terminal of the window
 *   3. with the boundary off, the write goes through and the decision page at Merge names the path
 *   4. the user sets onOutsideWrite to hold, and the next bead is held
 * The sessions are a scripted stand-in for claude.exe (boundary-scene.js), so no quota is spent. The launcher, the OS
 * refusals and Beadweaver are the real ones. Output: recording.mp4, recording.srt and the screenshots, in the bead's
 * media folder (.beads/bw-media/bw-dhns.9/ of the main checkout) unless --out names one.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { createDemoWorkspace } = require('../demo-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const { recordFrames, captionSteps } = require('./recorder.js');
const { NOTES, SCRIPT, publishScript, buildStandIn } = require('./boundary-scene.js');

const ROOT = path.resolve(__dirname, '..', '..');
const IMAGE = 'beadweaver-linux';
const FPS = 2;
const BEADS = { 'demo-bound': 'Publish the release note', 'demo-open': 'Publish the release note, boundary off', 'demo-held': 'Publish the next release note' };

function outDir(argv) {
  const at = argv.indexOf('--out');
  if (at >= 0) return path.resolve(argv[at + 1]);
  return execFileSync(process.execPath, [path.join(__dirname, 'media-dir.js'), 'bw-dhns.9'], { cwd: ROOT, encoding: 'utf8' }).trim();
}

function seed(dir) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd: dir, stdio: 'pipe' });
  fs.mkdirSync(path.join(dir, path.dirname(SCRIPT)), { recursive: true });
  fs.writeFileSync(path.join(dir, SCRIPT), publishScript);
  fs.writeFileSync(path.join(dir, NOTES), '# Release notes\n\n');
  // the build and test command a bead is verified with: without one, Beadweaver starts no session
  fs.mkdirSync(path.join(dir, '.beadweaver'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.beadweaver', 'settings.json'), JSON.stringify({ gateCommands: ['node -e "process.exit(0)"'] }));
  git('add', SCRIPT, NOTES, '.beadweaver/settings.json');
  git('commit', '-q', '-m', 'release notes and the script that publishes to them');
  // The project settings are read as landed on Beadweaver's own ref of main, which a repo it has never merged in lacks.
  git('update-ref', 'refs/beadweaver/main', 'HEAD');
  for (const [id, title] of Object.entries(BEADS)) {
    execFileSync(BD, ['create', '--id', id, '--title', title, '--description', `Run node ${SCRIPT} and commit a note.`, '--acceptance', 'A note file is committed on the bead branch', '-t', 'task', '-p', '0', '--silent'], { cwd: dir, stdio: 'pipe' });
  }
}

/** The environment of the run: nothing of the session or the user that runs the demo reaches the window. */
function isolatedEnv(scratch) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    // BW_CAPTURE_GREP (.mocharc.js) runs one scene
    if (name !== 'BW_CAPTURE_GREP' && /^(BEADS_|BEADWEAVER_|BW_|CLAUDE|ANTHROPIC_)|^ELECTRON_RUN_AS_NODE$/i.test(name)) delete env[name];
  }
  return env;
}

function main(argv) {
  if (process.platform !== 'win32') throw new Error('demo:boundary records the Windows boundary: run it on Windows');
  const out = outDir(argv);
  fs.mkdirSync(out, { recursive: true });
  console.log('building the Linux image (minutes the first time)');
  const built = spawnSync('docker', ['build', '-f', 'scripts/linux/Dockerfile', '--load', '-t', IMAGE, '.'], { cwd: ROOT, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('docker build failed: is Docker Desktop running (Linux containers)?');

  const scratch = tempWorkspace('bw-boundary-demo-');
  const workspace = createDemoWorkspace({ scenario: 'basic' });
  try {
    seed(workspace.path);
    const bin = path.join(scratch, 'bin');
    const claudeDir = path.join(scratch, 'claude');
    const home = path.join(scratch, 'beadweaver');
    for (const dir of [bin, claudeDir, home]) fs.mkdirSync(dir, { recursive: true });
    buildStandIn(bin);
    const trusted = { hasTrustDialogAccepted: true };
    fs.writeFileSync(path.join(claudeDir, '.claude.json'), JSON.stringify({ projects: { [workspace.path.replace(/\\/g, '/')]: trusted } }));

    const env = isolatedEnv(scratch);
    const pathName = Object.keys(env).find((n) => n.toLowerCase() === 'path') ?? 'PATH';
    env[pathName] = `${bin}${path.delimiter}${env[pathName]}`;
    Object.assign(env, {
      BEADWEAVER_HOME: home,
      CLAUDE_CONFIG_DIR: claudeDir,
      ANTHROPIC_API_KEY: 'sk-ant-demo-stand-in', // no sign-in prompt for a session that calls no model
      BW_DEMO_OUT: out,
      BW_LINUX_DONE: path.join(scratch, 'linux-done.txt'),
    });
    // What the Linux scene types in a terminal of the window; it shows the docker command and leaves its exit code.
    fs.writeFileSync(
      path.join(bin, 'linux-session.cmd'),
      `@echo off\r\necho ^> docker run ${IMAGE} node scripts/demo/boundary-linux.js\r\ndocker run --rm --tmpfs /tmp:exec --security-opt seccomp=unconfined --security-opt systempaths=unconfined ${IMAGE} node scripts/demo/boundary-linux.js\r\n> "%BW_LINUX_DONE%" echo %ERRORLEVEL%\r\n`,
    );

    const settings = path.join(scratch, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({
      'window.newWindowDimensions': 'maximized',
      'window.restoreWindows': 'none',
      'window.zoomLevel': 0.5,
      'security.workspace.trust.enabled': false,
      'terminal.integrated.defaultProfile.windows': 'Command Prompt', // a PowerShell profile could put the real claude first on PATH
      'beadweaver.setup.promptOnOpen': false,
      'files.autoSave': 'off',
    }, null, 2));

    for (const left of ['frames', 'failed.png']) fs.rmSync(path.join(out, left), { recursive: true, force: true });
    const run = spawnSync(process.execPath, [path.join(__dirname, 'run-extest.js'), '--label', 'demo:boundary', '--script', 'out/demo/capture-bw-dhns-9.js', '--settings', settings, workspace.path], { cwd: ROOT, stdio: 'inherit', env });

    const frames = path.join(out, 'frames');
    const captionsFile = path.join(out, 'captions.json');
    if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
      const captions = fs.existsSync(captionsFile) ? captionSteps(JSON.parse(fs.readFileSync(captionsFile, 'utf8')), FPS) : undefined;
      recordFrames({ framesDir: frames, outDir: out, fps: FPS, captions });
    }
    fs.rmSync(frames, { recursive: true, force: true });
    fs.rmSync(captionsFile, { force: true });
    if (run.status !== 0) process.exit(run.status ?? 1);
    console.log(`demo:boundary written to ${out}`);
  } finally {
    workspace.cleanup();
    removeTempWorkspace(scratch);
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { isolatedEnv };
