'use strict';
/**
 * Attributes real-temp writes to the sealed test run (bw-snxn). Loaded into the run's own node processes: the
 * extension host (src/test/suite/index.ts) and `node --test` and its node children (NODE_OPTIONS from
 * scripts/test-env.js). It records every bw-* entry they create directly in the real temp dir (BW_LEAK_ROOT)
 * into BW_LEAK_LOG, one path per line, so the leak check can tell the run's own leaks from the bw-* entries other
 * sessions create there at the same time. It only observes; every call still goes to fs unchanged.
 *
 * Covers mkdtemp, mkdir, writeFile, appendFile, copyFile and cp (sync, callback and promise forms). Not covered:
 * non-node children (git, bd, dolt), other fs calls.
 */
const fs = require('node:fs');
const path = require('node:path');

const win = process.platform === 'win32';
const key = (p) => (win ? p.toLowerCase() : p);

function install({ root = process.env.BW_LEAK_ROOT, log = process.env.BW_LEAK_LOG } = {}) {
  if (!root || !log || fs.__bwLeakHook) return;
  fs.__bwLeakHook = true;
  const rootAbs = path.resolve(root);
  const rootKey = key(rootAbs);
  const { appendFileSync } = fs;
  // The top-level entry under the real temp that `p` lands in, if it is a bw-* one other than a sealed run folder.
  function note(p) {
    try {
      if (typeof p !== 'string' && !(p instanceof URL) && !Buffer.isBuffer(p)) return;
      const abs = path.resolve(p instanceof URL ? require('node:url').fileURLToPath(p) : String(p));
      const rel = path.relative(rootKey, key(abs));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
      const top = abs.slice(rootAbs.length + 1).split(/[\\/]/)[0];
      if (!top.startsWith('bw-') || top.startsWith('bw-sealed-')) return;
      appendFileSync(log, path.join(rootAbs, top) + '\n');
    } catch {}
  }

  // Path arguments noted before the call: (index of the path argument).
  const byArg = { mkdir: 0, writeFile: 0, appendFile: 0, copyFile: 1, cp: 1 };
  for (const [name, i] of Object.entries(byArg)) {
    for (const [obj, fn] of [[fs, name + 'Sync'], [fs, name], [fs.promises, name]]) {
      const orig = obj[fn];
      if (typeof orig !== 'function') continue;
      obj[fn] = function (...args) {
        note(args[i]);
        return orig.apply(this, args);
      };
    }
  }
  // mkdtemp's name is only known from its result.
  const { mkdtempSync, mkdtemp } = fs;
  const pMkdtemp = fs.promises.mkdtemp;
  fs.mkdtempSync = function (...args) {
    const d = mkdtempSync.apply(this, args);
    note(d);
    return d;
  };
  fs.mkdtemp = function (...args) {
    const cb = args[args.length - 1];
    if (typeof cb === 'function') {
      args[args.length - 1] = (err, d) => {
        if (!err) note(d);
        cb(err, d);
      };
    }
    return mkdtemp.apply(this, args);
  };
  fs.promises.mkdtemp = function (...args) {
    return pMkdtemp.apply(this, args).then((d) => {
      note(d);
      return d;
    });
  };
}

module.exports = { install };
install();
