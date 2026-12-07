#!/usr/bin/env node
'use strict';

/*
 * Runs the Marketplace README screenshots (bw-phvr, scripts/demo/capture-marketplace.ts) in two phases:
 *   staged  the staged "complex" scenario's static states (sidebar, Dispatch, bead panel, decision screen, walkthrough);
 *   live    an unstaged scenario in which a piece started from the cockpit runs a scripted `claude`
 *           (scripts/demo/fake-claude.js, first on PATH), asks its question in its own terminal the way a Lite session
 *           does since bw-eptd.7 (BW_FAKE_TERMINAL_ASK, scripts/demo/terminal-ask.js), is answered there, hands off and
 *           reaches Ready to merge with evidence.
 * Not `--capture`: that mode writes its own settings, whose sessionCommand is the silent fake-session.js. A staged
 * Running piece with no session would also hold the launcher's serialized queue (see capture-marketplace.ts).
 *
 *   npm run compile:demo && node scripts/demo/run-marketplace-capture.js [--out docs/images/marketplace] [--phase staged|live]
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempWorkspace } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** Every bead id the demo scenarios seed: the scripted `claude` only asks for the ids it is given. */
function seededIds() {
  const ids = new Set();
  const complex = fs.readFileSync(path.join(ROOT, 'scripts', 'seed-bw-demo-complex.js'), 'utf8');
  for (const m of complex.matchAll(/\badd\('([a-z0-9]+)'/g)) ids.add(`demo-${m[1]}`);
  const basic = fs.readFileSync(path.join(ROOT, 'scripts', 'seed-bw-demo.js'), 'utf8');
  for (const m of basic.matchAll(/\bdemo-[a-z0-9]+/g)) ids.add(m[0]);
  return [...ids];
}

/** The User settings of the run: no sessionCommand, so a session is the default `claude` (the scripted one on PATH). */
function settings() {
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'security.workspace.trust.enabled': false,
    'beadweaver.setup.promptOnOpen': false,
    // The scripted `claude` by absolute path, not by name on PATH: a terminal may resolve `claude` to the real one.
    'beadweaver.lite.sessionCommand': `node "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js').replace(/\\/g, '/')}" {permissions} --session-id {session} "/bw-dispatch {id}"`,
    // The promo harness's values (promo/harness.js profileSettings).
    'beadweaver.lite.verifyCommands': ['node -e "process.exit(0)"'],
    'beadweaver.lite.maxSessions': 5,
    'window.dialogStyle': 'custom',
    'workbench.startupEditor': 'none',
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'chat.titleBar.signIn.enabled': false,
    ...(process.platform === 'win32' ? { 'terminal.integrated.defaultProfile.windows': 'PowerShell' } : {}),
  };
}

function main(argv) {
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'docs/images/marketplace';
  const dir = tempWorkspace('bw-marketplace-');
  const settingsFile = path.join(dir, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify(settings(), null, 2));

  const shim = tempWorkspace('bw-marketplace-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(shim, 'claude.cmd'), `@echo off\r\nnode "${js}" %*\r\n`);
  const ids = seededIds().join(',');
  // The extension reads its gate commands and session cap from the project file in BEADWEAVER_HOME, not from the User
  // settings (src/extension.ts verifyCommands; the same arrangement as scripts/demo/dale/sections.js seedSection3). The
  // workspace folder is named bw-demo. A home of its own keeps the run out of the person's ~/.beadweaver.
  const home = path.join(dir, 'beadweaver-home');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', 'bw-demo.json'), JSON.stringify({ gateCommands: ['node -e "process.exit(0)"'], sessionCap: 5 }, null, 2));
  const env = {
    ...process.env,
    BEADWEAVER_HOME: home,
    PATH: shim + path.delimiter + process.env.PATH,
    CLAUDE_CONFIG_DIR: path.join(dir, 'claude-config'),
    BW_FAKE_TERMINAL_ASK: ids,
    BW_FAKE_TERMINAL_ASK_AFTER: '5',
    BW_FAKE_TERMINAL_ASK_INPUT: JSON.stringify({
      questions: [
        {
          question: 'Should the greeting be chosen with a command-line flag or an environment variable?',
          header: 'Option style',
          multiSelect: false,
          options: [
            { label: 'A flag', description: 'Explicit on every run: python greet.py --lang fr.' },
            { label: 'An environment variable', description: 'Set once per shell: GREET_LANG=fr.' },
          ],
        },
      ],
    }),
    BW_FAKE_STAYS: ids,
  };

  const only = argv.includes('--phase') ? argv[argv.indexOf('--phase') + 1] : undefined;
  let status = 0;
  for (const phase of ['staged', 'live']) {
    if (only && only !== phase) continue;
    const r = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'demo', 'run-extest.js'), '--label', `demo:marketplace-${phase}`, '--script', 'out/demo/capture-marketplace.js', '--settings', settingsFile, '--scenario', 'complex', ...(phase === 'staged' ? ['--stage'] : []), '--out', out],
      { stdio: 'inherit', cwd: ROOT, env: { ...env, BW_MARKETPLACE_PHASE: phase } },
    );
    status = status || (r.status ?? 1);
  }
  return status;
}

process.exit(main(process.argv.slice(2)));
