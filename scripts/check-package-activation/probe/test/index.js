'use strict';

// Loaded via --extensionTestsPath into this probe's own Extension Development Host (run.js); `vscode` is only
// resolvable from inside that host, never from plain node, so this activation assertion cannot live in run.js
// itself.
const path = require('node:path');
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

  // bw-etns: bw-jeuj's fix made the Agent SDK require() lazy so a missing module degrades activation to
  // "No reading" instead of crashing it -- but that also meant nothing here caught the module actually being
  // absent from the shipped VSIX. Assert it resolves for real, from the installed extension's own files, not
  // from this repo's node_modules (extensionDevelopmentPath is PROBE_DIR, not ROOT, so there is nothing of
  // this repo's own node_modules on this host's module resolution path to accidentally satisfy it).
  const sdkPath = path.join(ext.extensionUri.fsPath, 'vendor', 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
  let sdk;
  try {
    sdk = require(sdkPath);
  } catch (err) {
    throw new Error(`@anthropic-ai/claude-agent-sdk did not resolve from the installed VSIX at ${sdkPath}: ${err.message}`);
  }
  if (typeof sdk.query !== 'function') {
    throw new Error(`@anthropic-ai/claude-agent-sdk resolved from ${sdkPath} but did not export a query() function`);
  }
};
