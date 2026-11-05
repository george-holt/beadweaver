#!/usr/bin/env node
'use strict';

/*
 * Runs the bw-mjzh.11 scenes (main-authority-scenes.js) headless, in a temp repo with a bare origin, and prints each transcript.
 * Needs `npm run compile:tests` first (the scenes run the compiled product code in out/). No VS Code.
 *
 *   node scripts/demo/run-main-authority-scenes.js
 */

const { SCENES, createWorld } = require('./main-authority-scenes.js');

async function main() {
  const world = createWorld();
  try {
    for (const scene of SCENES) {
      console.log(`\n=== ${scene.id}: ${scene.title}\n(${scene.problem})\n`);
      console.log(await scene.run(world));
    }
  } finally {
    world.cleanup();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
