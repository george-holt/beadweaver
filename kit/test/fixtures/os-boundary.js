'use strict';
// Stands in for the OS in the kit tests (bw-dhns.8): on Windows the hook's process reads as Low integrity, elsewhere its
// probe write meets a read-only mount. Loaded into a hook with NODE_OPTIONS --require. The real Windows answer is
// checked by scripts/launcher/boundary-probe.test.js.
if (process.platform === 'win32') {
  const childProcess = require('child_process');
  const run = childProcess.execFileSync;
  childProcess.execFileSync = function execFileSync(file, ...rest) {
    if (/whoami\.exe$/i.test(String(file))) return '"Mandatory Label\\Low Mandatory Level","Label","S-1-16-4096",""\r\n';
    return run.call(this, file, ...rest);
  };
} else {
  const fs = require('fs');
  const open = fs.openSync;
  fs.openSync = function openSync(file, ...rest) {
    if (String(file).includes('beadweaver-boundary-probe-')) {
      throw Object.assign(new Error('refused'), { code: 'EROFS' });
    }
    return open.call(this, file, ...rest);
  };
}
