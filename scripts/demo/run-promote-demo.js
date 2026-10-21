#!/usr/bin/env node
'use strict';

/*
 * The "promote, the gap and a rollback, from the user point of view" demo (bw-jhhv.5).
 *
 *   npm run demo:promote
 *
 * Builds a throwaway fixture repo and a fixture `BEADWEAVER_HOME` (never a real repo or the real
 * ~/.beadweaver, per docs/testing.md and the "Tool and workpiece" decision), with a stubbed `code`
 * CLI on PATH (logs its arguments, installs nothing), then drives the real `scripts/promote/promote.js`
 * CLI against that fixture and a real VS Code Extension Development Host window (vscode-extension-tester)
 * opened on the same fixture, through scripts/demo/promote-walkthrough.ts. Writes docs/demos/promote/
 * (screenshots, walkthrough.md, recording.mp4 with captions).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { recordFrames, captionSteps } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PROMOTE_JS = path.join(ROOT, 'scripts', 'promote', 'promote.js');

const FIXTURE_PUBLISHER = 'bw-demo-pub';
const FIXTURE_NAME = 'fixture';

// Same shape promote.js's own test fixture uses (scripts/promote/promote.test.js): instant stand-ins for
// compile/test/package, so the real promote/rollback logic runs end to end without a real build. The
// "vsix" is a copy of the (stamped) package.json, so the code shim below can read the version/sha
// promoteTo built, the same way a real `code --install-extension` would unpack them from a real vsix.
const FIXTURE_PACKAGE_JSON = JSON.stringify(
  {
    name: FIXTURE_NAME,
    publisher: FIXTURE_PUBLISHER,
    version: '0.0.1',
    scripts: {
      compile: 'node -e "process.exit(0)"',
      test: 'node -e "process.exit(0)"',
      package: 'node -e "require(\'fs\').copyFileSync(\'package.json\', \'fixture-0.0.1.vsix\')"',
    },
  },
  null,
  2,
);

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' }).trim();
}

/** Adds the fixture package.json (the thing promote.js builds/tests/packages), commits it as `main`'s tip, and
 * points `refs/remotes/origin/main` at that same commit -- no real remote needed (promote.test.js's own
 * technique), so the tool starts "promoted and up to date" before the walkthrough does anything. */
function stageFixtureRepo(demo) {
  fs.writeFileSync(path.join(demo, 'package.json'), FIXTURE_PACKAGE_JSON);
  git(demo, 'add', 'package.json');
  git(demo, 'commit', '-q', '-m', 'add promote fixture scripts');
  const sha = git(demo, 'rev-parse', 'HEAD');
  git(demo, 'update-ref', 'refs/remotes/origin/main', sha);
  return sha;
}

/**
 * A directory holding a stubbed `code` CLI (promote.js's install step): logs its arguments to
 * `log`, then "installs" by reading the vsix (a copy of the stamped package.json) and writing
 * that same content to `<extensionsDir>/<publisher>.<name>-<version>/package.json` -- promoteTo
 * now refuses to record a promote unless that file carries the sha it built (bw-tmhq AC3).
 */
function codeShimDir(log, extensionsDir) {
  const dir = tempWorkspace('bw-promote-code-');
  const script = path.join(dir, 'install.js');
  fs.writeFileSync(
    script,
    [
      "const fs = require('fs');",
      "const path = require('path');",
      'const args = process.argv.slice(2);',
      `fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');`,
      "const i = args.indexOf('--install-extension');",
      'const vsix = i >= 0 ? args[i + 1] : undefined;',
      'if (vsix && fs.existsSync(vsix)) {',
      "  const pkg = JSON.parse(fs.readFileSync(vsix, 'utf8'));",
      `  const extensionsDir = ${JSON.stringify(extensionsDir)};`,
      "  const prefix = pkg.publisher + '.' + pkg.name + '-';",
      '  for (const name of fs.readdirSync(extensionsDir).filter((n) => n.startsWith(prefix))) {',
      '    fs.rmSync(path.join(extensionsDir, name), { recursive: true, force: true });',
      '  }',
      '  const dest = path.join(extensionsDir, prefix + pkg.version);',
      '  fs.mkdirSync(dest, { recursive: true });',
      "  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg));",
      '}',
    ].join('\n'),
  );
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'code.cmd'), `@echo off\r\nnode "${script}" %*\r\n`);
  } else {
    const file = path.join(dir, 'code');
    fs.writeFileSync(file, `#!/bin/sh\nnode "${script}" "$@"\n`);
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:promote' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'promote');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  const scratch = path.dirname(run.storage);
  const home = path.join(scratch, 'bw-home');
  const log = path.join(scratch, 'code.log');
  const extensionsDir = path.join(scratch, 'extensions');
  fs.mkdirSync(extensionsDir, { recursive: true });
  const shim = codeShimDir(log, extensionsDir);

  stageFixtureRepo(demo);

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/promote-walkthrough.js',
          '--storage', run.storage,
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', 'scripts/demo/code-settings.json',
          '--open_resource', demo,
          '--package_options', JSON.stringify({ packagePath: path.join(scratch, 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        {
          ...process.env,
          BW_DEMO_PATH: demo,
          BW_DEMO_OUT: out,
          BW_DEMO_STORAGE: run.storage,
          // Read by both the extension host (the gap indicator) and the walkthrough's own promote.js calls, so
          // both sides agree on where tool.json lives -- never the real ~/.beadweaver.
          BEADWEAVER_HOME: home,
          BW_PROMOTE_JS: PROMOTE_JS,
          BW_PROMOTE_HOME: home,
          BW_PROMOTE_CODE_SHIM: shim,
          BW_PROMOTE_CODE_LOG: log,
          BW_PROMOTE_EXTENSIONS_DIR: extensionsDir,
          ...resolveScreenEnv(),
        },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    const captionsFile = path.join(out, 'captions.json');
    const captions = fs.existsSync(captionsFile) ? captionSteps(JSON.parse(fs.readFileSync(captionsFile, 'utf8')).steps, 2) : undefined;
    const { cues } = recordFrames({ framesDir: frames, outDir: out, fps: 2, captions });
    fs.rmSync(captionsFile, { force: true });
    if (cues) console.log(`captions: ${cues} cue(s) in recording.mp4 and recording.srt`);
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  const resultsFile = path.join(out, 'results.json');
  if (fs.existsSync(resultsFile)) {
    const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
    if (results.failed.length > 0) {
      throw new Error(`${results.failed.length} live check(s) did not hold:\n  - ${results.failed.join('\n  - ')}`);
    }
  }
  console.log(`Promote demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Promote demo failed:', err);
  process.exit(1);
});
