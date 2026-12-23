'use strict';

/*
 * Named scenarios for `npm run demo:capture -- <name>` (bw-mjzh.11). Without a name, demo:capture runs the dispatch-cockpit
 * capture (capture-cockpit.ts). A name picks another capture script and its output folder, and says what must be built first.
 *
 * `prepare` lists the npm scripts to run before the extest run: the main-authority scenes run the product's compiled code (out/,
 * from compile:tests, which wipes out/ first), so compile:demo must follow it.
 */

const SCENARIOS = {
  'main-authority': {
    script: 'out/demo/capture-main-authority.js',
    out: 'docs/demos/bw-mjzh',
    prepare: ['compile:tests', 'compile:demo'],
  },
  // bw-dhns.2: the decision page of a bead with changes outside its worktree and of a clean one; pass `--out`.
  'outside-changes': {
    script: 'out/demo/capture-bw-dhns-2.js',
    prepare: ['compile:demo'],
  },
  // bw-uvke.5: the Gates page's effective policy, from three seeded layers in a scratch BEADWEAVER_HOME.
  gates: {
    script: 'out/demo/capture-bw-uvke-5.js',
    out: 'docs/demos/bw-uvke.5',
    prepare: ['compile:demo'],
    scratchHome: true,
  },
  // bw-uvke.6: editing a gate and choosing the layer (Gates page editor), and the bead panel's "Gates for this bead...".
  'gates-edit': {
    script: 'out/demo/capture-bw-uvke-6.js',
    out: 'docs/demos/bw-uvke.6',
    prepare: ['compile:demo'],
    scratchHome: true,
  },
  // bw-tfwx.16: the Merge gate's validations (where each runs, who may ask) and its loop settings, with the layer of each.
  'gates-loop': {
    script: 'out/demo/capture-bw-tfwx-16.js',
    prepare: ['compile:demo'],
    scratchHome: true,
  },
  // bw-gyke.7: every action is acknowledged at once. `slowBd` puts a `bd` that is slow to write first on PATH (slow-bd.js), switched on
  // by the script per click through the flag file it names in BW_SLOW_BD_FLAG; `captureSettings` hands sessions off at once and
  // replaces the verify check with one that passes, so Merge and Verify now have a real bead to act on.
  'actions-acknowledged': {
    script: 'out/demo/capture-bw-gyke-7.js',
    out: 'docs/demos/bw-gyke.7',
    prepare: ['compile:demo'],
    slowBd: true,
    captureSettings: { linger: 0, verifyCommands: ['node -e "process.exit(0)"'] },
  },
  // bw-uvke.16: the epic's demo. Dispatches three scripted beads through the extension host (not extest), so it has its own
  // runner; that runner makes its own scratch BEADWEAVER_HOME and writes docs/demos/bw-uvke/ (README.md, screenshots/, recording.mp4).
  'gates-demo': {
    runner: 'scripts/demo/run-gates-demo.js',
    prepare: ['compile', 'compile:tests'],
  },
  // bw-tfwx.17: the epic bw-tfwx demo. Three scripted beads against a stand-in for GitHub (scripts/demo/fake-gh.js): one breaks only
  // on Windows and fixes itself, one fails only on a test already red on main, one fails the same way twice and asks the user.
  // Its own runner (extension host, like gates-demo); writes .beads/bw-media/bw-tfwx.17/ (recording.mp4, screenshots/, README.md).
  'validation-loop': {
    runner: 'scripts/demo/run-validation-loop-demo.js',
    prepare: ['compile', 'compile:tests'],
  },
};

/**
 * Takes a scenario name out of `argv` (the arguments after the npm script's own flags) and returns it with the argv left over.
 * `{ scenario: undefined, argv }` when none of the arguments names one; a name is the first argument that does.
 */
function takeScenario(argv) {
  const i = argv.findIndex((a) => Object.prototype.hasOwnProperty.call(SCENARIOS, a));
  if (i < 0) return { scenario: undefined, argv };
  return { scenario: { name: argv[i], ...SCENARIOS[argv[i]] }, argv: [...argv.slice(0, i), ...argv.slice(i + 1)] };
}

module.exports = { SCENARIOS, takeScenario };
