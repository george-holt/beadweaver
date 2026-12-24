'use strict';
// bw-dhns.8: the guards' own check that the OS boundary is real, run under the Windows launcher.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildLauncher } = require('./build');

const lib = path.join(__dirname, '..', '..', 'kit', 'hooks', 'lib', 'session-boundary.js');
const skip = process.platform !== 'win32' && 'the launcher confines with Windows integrity levels';

test('only a process the launcher confines counts as bounded, not one a folder merely refuses', { skip }, (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-probe-')));
  const denied = path.join(root, 'denied');
  const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
  t.after(() => {
    spawnSync('icacls', [denied, '/remove:d', user]);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const exe = buildLauncher(path.join(root, 'bin'));
  fs.mkdirSync(denied);
  assert.equal(spawnSync('icacls', [denied, '/deny', `${user}:(WD)`]).status, 0);
  assert.throws(() => fs.writeFileSync(path.join(denied, 'f'), 'x'), { code: 'EPERM' });

  const script = `console.log(require(${JSON.stringify(lib)}).confinedByOs(${JSON.stringify(denied)}))`;
  const asked = (command, args) => {
    const r = spawnSync(command, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  assert.equal(asked(exe, ['--', process.execPath, '-e', script]), 'true');
  assert.equal(asked(process.execPath, ['-e', script]), 'false');
});
