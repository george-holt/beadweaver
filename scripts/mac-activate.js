'use strict';
// bw-bygh: keep the VS Code under test the frontmost app on macOS.
//
// @vscode/test-electron starts the Electron binary directly, from a process with no window of its own. On the hosted macOS
// runner the window it opens is then never the active one (`vscode.window.state.focused` stays false), and the Dispatch webview
// never reports `ready`, `showTextDocument` and quick picks time out: about 60 of the suite's tests. Asking Launch Services to
// activate the app every few seconds is what a user's click on its Dock icon does. Only macOS runs it; elsewhere it is a no-op.
const { execFile } = require('child_process');

/** The `.app` folder an executable path sits in, or undefined when it is not inside one. */
function appBundleOf(executablePath) {
  const m = /^(.*?\.app)(?:[\\/]|$)/.exec(String(executablePath));
  return m ? m[1] : undefined;
}

/** Starts activating the app every `everyMs`; returns a function that stops it. A no-op off macOS or outside a bundle. */
function keepFrontmost(executablePath, { platform = process.platform, everyMs = 10000, run = execFile } = {}) {
  const bundle = appBundleOf(executablePath);
  if (platform !== 'darwin' || !bundle) return () => undefined;
  const activate = () => {
    try {
      run('/usr/bin/open', ['-a', bundle], () => undefined);
    } catch {
      // diagnostics-grade: a failed activation leaves the run as it was
    }
  };
  activate();
  const timer = setInterval(activate, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { appBundleOf, keepFrontmost };
