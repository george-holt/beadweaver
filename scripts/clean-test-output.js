'use strict';
// tsc never deletes an output file whose source moved or was deleted (docs/testing.md), so a stale
// out/test/** compiled from a since-moved source keeps running under the wrong tier. compile:tests
// runs this first so every npm test / test:all / test:coverage rebuilds from a clean slate.
const fs = require('fs');
fs.rmSync('out', { recursive: true, force: true });
