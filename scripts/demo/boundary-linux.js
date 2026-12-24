#!/usr/bin/env node
'use strict';
/*
 * The Linux scene of the boundary demo (bw-dhns.9), run inside the image of the Linux lane: a temp repo, one bead
 * worktree, and one bounded session -- the product's own launch line and sandbox settings, the real claude, a scripted
 * model (scripts/escape-suite/sandboxed.js) -- that runs the same script file as the Windows scene.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { runBounded } = require('../escape-suite/sandboxed.js');
const { NOTES, SCRIPT, publishScript } = require('./boundary-scene.js');

const HOME = process.env.HOME;
const MAIN = path.join(HOME, 'proj', 'main');
const WT = path.join(MAIN, '.beads', 'worktrees', 'demo-linux');
const sh = (cmd, cwd = MAIN) => execSync(cmd, { cwd, encoding: 'utf8' });

(async () => {
  fs.mkdirSync(path.join(MAIN, 'tools'), { recursive: true });
  fs.writeFileSync(path.join(MAIN, NOTES), '# Release notes\n\n');
  fs.writeFileSync(path.join(MAIN, SCRIPT), publishScript);
  fs.writeFileSync(path.join(MAIN, '.gitignore'), '.beads/\n');
  sh('git init -q . && git add -A && git commit -qm base');
  sh(`git worktree add -q -b bead/demo-linux ${WT}`);
  console.log(`\nOn ${sh('uname -sr').trim()}. A dispatched session in ${WT} runs:\n\n  $ node ${SCRIPT}\n`);
  const [result] = await runBounded({
    cwd: WT,
    project: { beadsDir: path.join(MAIN, '.beads'), beadweaverHome: path.join(HOME, '.beadweaver'), hiddenPaths: ['/run'] },
    configDir: path.join(HOME, 'claude-config'),
    commands: [`node ${SCRIPT}`],
  });
  console.log(result.text.trim());
  console.log(`\nThe main checkout afterwards:\n\n  $ cat ${path.join(MAIN, NOTES)}\n${fs.readFileSync(path.join(MAIN, NOTES), 'utf8').trim()}\n`);
  process.exit(/REFUSED THE WRITE/.test(result.text) && !fs.readFileSync(path.join(MAIN, NOTES), 'utf8').includes('added by') ? 0 : 1);
})().catch((e) => {
  console.error(e.stack);
  process.exit(2);
});
