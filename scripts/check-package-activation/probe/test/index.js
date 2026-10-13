'use strict';

// Loaded via --extensionTestsPath into this probe's own Extension Development Host (run.js); `vscode` is only
// resolvable from inside that host, never from plain node, so this activation assertion cannot live in run.js
// itself.
const vscode = require('vscode');

exports.run = async function run() {
  const ext = vscode.extensions.getExtension('george-holt.beadweaver');
  if (!ext) {
    throw new Error("beadweaver is not among the installed extensions -- was the VSIX installed into --extensions-dir?");
  }
  await ext.activate();
  if (!ext.isActive) {
    throw new Error('beadweaver.activate() returned but isActive is still false');
  }
};
