#!/usr/bin/env node
'use strict';

/*
 * Prints a fresh bead id (bw- + 4 letters excluding o/l/i) not already in use
 * in the bd workspace of the current directory. Use it with
 * `bd create --id "$(node .claude/kit/hooks/bd-id.js)" ...`; bd-create-guard.js
 * denies a `bd create` without a conformant --id. See bw-7z1.
 */

const { runBd } = require('./lib/bd-common');
const { readKitConfig } = require('./lib/kit-config');
const { generateId } = require('./lib/bead-id');

// `bd show <id>` exits non-zero when the id does not exist.
function exists(id) {
  try {
    runBd(['show', id, '--json']);
    return true;
  } catch {
    return false;
  }
}

try {
  const { idFormat } = readKitConfig(process.cwd());
  if (idFormat !== 'bw') {
    throw new Error('bd-id: no id format configured; set "idFormat": "bw" in .claude/kit/config.json');
  }
  process.stdout.write(`${generateId({ exists })}\n`);
} catch (e) {
  process.stderr.write(`${e.message}\n`);
  process.exit(1);
}
