#!/usr/bin/env node
'use strict';

/*
 * bw-juap: the create guard's test entry point. The guard's scenarios (missing acceptance, manual criteria and their human
 * confirmation, id-list and selector confirmations) live in test-manual-criteria.js; this runs them under the guard's own name.
 *   node kit/test/test-bd-create-guard.js
 */

const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync(process.execPath, [path.join(__dirname, 'test-manual-criteria.js')], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
