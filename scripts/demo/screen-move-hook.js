'use strict';
/*
 * Shared root mocha hook (bw-zdns): moves the driven window to the project's default (or BW_DEMO_SCREEN-
 * overridden) monitor before any suite's own tests run, so every extest-driven walkthrough gets this for free
 * without wiring moveWindowFromEnv itself. Wired in via scripts/demo/.mocharc.js's `require`, so it runs for
 * capture-cockpit.js, verify-bead-graph.js, verify-show-bead.js, reliability-demo.ts and
 * dispatch-graph-v4-walkthrough.ts. dispatch-layout-walkthrough.ts is the one exception: it already has its own,
 * richer version (it also records window.json's targetRect for its own verification), so this hook would be
 * redundant there -- calling moveWindowFromEnv a second time with the same rect is harmless, but there is no
 * reason to pay for it twice, so that file is left as it is.
 *
 * No-op when BW_DEMO_SCREEN_RECT isn't set (moveWindowFromEnv's own check) -- e.g. a non-Windows platform, or a
 * screen query failure, both already produced a console notice in the launcher (resolveScreenEnv), not here.
 */
const { VSBrowser } = require('vscode-extension-tester');
const { moveWindowFromEnv } = require('./screen-helper.js');

suiteSetup(async function () {
  this.timeout(30_000);
  await VSBrowser.instance.waitForWorkbench();
  moveWindowFromEnv();
});
