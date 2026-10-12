'use strict';
/**
 * Loaded into every mocha process and worker for the integration tier (bw-qhru.6, via `mocha --require`).
 * Outside the extension host there is no real 'vscode' module on disk, so `require('vscode')` already throws
 * MODULE_NOT_FOUND; this turns that into a message naming the file, so a dependency on vscode creeping into an
 * integration suite is caught with a clear reason instead of a generic "Cannot find module" buried in a stack.
 */
const Module = require('module');

const originalLoad = Module._load;
Module._load = function guardedLoad(request, parent, isMain) {
  if (request === 'vscode') {
    const file = (parent && parent.filename) || '<unknown file>';
    throw new Error(`integration tests run without VS Code: ${file} loads vscode`);
  }
  return originalLoad.call(this, request, parent, isMain);
};
