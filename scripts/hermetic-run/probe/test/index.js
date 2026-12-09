'use strict';

// Loaded via --extensionTestsPath into the probe's Extension Development Host (../../run.js), with the fresh repo as the
// open folder and only the packaged VSIX installed. `vscode` resolves only inside that host. The result is written to
// BW_HERMETIC_RESULT (a JSON file) so run.js can put each fact in the report; a thrown error fails the stage.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');

exports.run = async function run() {
  const out = process.env.BW_HERMETIC_RESULT;
  const facts = {};
  const ext = vscode.extensions.getExtension('george-holt.beadweaver');
  if (!ext) throw new Error('beadweaver is not among the installed extensions: was the VSIX installed into the isolated extensions directory?');
  facts.extensionPath = ext.extensionUri.fsPath;
  await ext.activate();
  if (!ext.isActive) throw new Error('beadweaver.activate() returned but isActive is still false');

  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) throw new Error('the host opened no workspace folder');
  facts.workspace = folder;
  facts.homedir = os.homedir();
  if (process.env.BW_HERMETIC_HOME && path.resolve(facts.homedir) !== path.resolve(process.env.BW_HERMETIC_HOME)) {
    throw new Error(`os.homedir() is ${facts.homedir}, not the isolated home ${process.env.BW_HERMETIC_HOME}`);
  }
  if (process.env.BW_HERMETIC_FORBIDDEN && ext.extensionUri.fsPath.toLowerCase().startsWith(process.env.BW_HERMETIC_FORBIDDEN.toLowerCase())) {
    throw new Error(`the extension loaded from ${ext.extensionUri.fsPath}, inside the Beadweaver checkout`);
  }

  // Give the cockpit's first reconcile and view providers a moment, then see which of the extension's commands exist.
  await new Promise((r) => setTimeout(r, 4000));
  const commands = await vscode.commands.getCommands(true);
  facts.commands = commands.filter((c) => c.startsWith('beadweaver.')).length;
  if (facts.commands === 0) throw new Error('no beadweaver.* command is registered after activation');

  // Activation alone adds nothing to the repo's tracked or untracked files (setup is a separate, explicit step).
  const { execFileSync } = require('node:child_process');
  facts.status = execFileSync('git', ['status', '--porcelain'], { cwd: folder, encoding: 'utf8' }).trim();
  if (out) fs.writeFileSync(out, JSON.stringify(facts, null, 2));
};
