'use strict';
// Run: node --test scripts/win-rm.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { removeTree } = require('./win-rm.js');

test('removeTree removes a folder holding a read-only file, as git leaves its objects (bw-fuyk)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-winrm-'));
  const file = path.join(dir, '.git', 'objects', 'ab', 'cdef');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  fs.chmodSync(file, 0o444);
  removeTree(dir);
  assert.ok(!fs.existsSync(dir), 'the folder is gone');
});

test('removeTree on a folder that does not exist is a no-op with force, and throws without it', () => {
  const gone = path.join(os.tmpdir(), 'bw-winrm-never-existed');
  removeTree(gone);
  assert.throws(() => removeTree(gone, { recursive: true }), { code: 'ENOENT' });
});
