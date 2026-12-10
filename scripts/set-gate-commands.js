#!/usr/bin/env node
// "Set up verification" (bw-thax.3): the one thing the setup session may write. The logic is src/settings/setGateCommands.ts,
// bundled by esbuild.js into dist/set-gate-commands.js; this is the stable entry the session is told to run.
//   node scripts/set-gate-commands.js -- "npm run build" "npm test"      (the repo is the current directory)
//   node scripts/set-gate-commands.js <repo> -- "npm run build" "npm test"
const { runSetGateCommands } = require('../dist/set-gate-commands.js');

const { exitCode, stdout } = runSetGateCommands(process.argv.slice(2));
process.stdout.write(stdout);
process.exitCode = exitCode;
