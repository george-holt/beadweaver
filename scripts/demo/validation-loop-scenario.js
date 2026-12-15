'use strict';

/*
 * What the validation-loop demo (bw-tfwx.17, scripts/demo/run-validation-loop-demo.js) plays out, in one place so the
 * runner, the scripted session (validation-loop-session.js), the GitHub stand-in (fake-gh.js) and the tests agree.
 *
 * Three beads, each given a different ending by what the stand-in GitHub shows for the commits it pushes:
 *   vl-windows    breaks only on Windows; the agent asks for the Windows run, sees it red, fixes it, asks again, green.
 *   vl-inherited  its only red test is already red on main; Beadweaver sees "no new failures" and never wakes the session.
 *   vl-stuck      the fix fails with the same cause as the first try; the loop stops and the user is asked.
 */

/** The validation every bead is checked by. Required by the merge gate and offered to agents. */
const VALIDATION = { name: 'windows-ci', runsOn: 'githubCi', workflow: 'ci.yml', trigger: 'event', on: 'bead.merge-gate', agentMayRequest: true };

/** The project's local check (a trivial pass: this demo is about the GitHub-only checks) and the loop's limits. */
const LOCAL_CHECK = { name: 'unit', trigger: 'event', on: 'bead.merge-gate', commands: ['node -e "process.exit(0)"'] };
const LOOP = { failedRounds: 4, stopOn: ['repeated-cause'] };

/** A test that is already red on main: what vl-inherited fails on, and what main's latest CI run shows. */
const RED_ON_MAIN = { test: 'clock: formats midnight on a 12-hour locale', error: "AssertionError: expected '12:00 AM' to equal '00:00'" };

const STUCK_ERROR = "TypeError: Cannot read properties of undefined (reading 'index')";

/**
 * `attempts`: the file each commit of the session writes (the first is its first try, each later one a fix).
 * `runs`: what GitHub CI shows for the k-th commit pushed on the bead's branch (the last repeats): per job, its name, how long
 * after the run starts it finishes, and `fail` (tests that fail) or nothing for a pass.
 * `asks`: true when the session asks for the validation itself (vl-inherited leaves it to Beadweaver at handoff).
 */
const BEADS = [
  {
    id: 'demo-vl-windows',
    title: 'Read config paths that use a Windows drive letter',
    type: 'bug',
    asks: true,
    attempts: [
      { file: 'src/config-path.js', content: "'use strict';\n// split a config path into its segments\nmodule.exports = (p) => p.split('/');\n", cause: undefined },
      { file: 'src/config-path.js', content: "'use strict';\n// split a config path into its segments, whichever separator it uses\nmodule.exports = (p) => p.split(/[\\\\/]/);\n", cause: { text: 'the loader split paths on "/" only, so a drive-letter path stayed one segment on Windows', category: 'code' } },
    ],
    runs: [
      [
        { name: 'linux', endsMs: 5000 },
        { name: 'windows', endsMs: 14000, fail: [{ test: 'config-path: reads a drive-letter path', error: "AssertionError: expected [ 'C:\\\\work\\\\app' ] to have length 3" }] },
      ],
      [
        { name: 'linux', endsMs: 5000 },
        { name: 'windows', endsMs: 14000 },
      ],
    ],
  },
  {
    id: 'demo-vl-inherited',
    title: 'Rename the greeting helper',
    type: 'task',
    asks: false,
    attempts: [{ file: 'src/greet.js', content: "'use strict';\nmodule.exports = { greeting: (name) => `Hello, ${name}!` };\n" }],
    runs: [
      [
        { name: 'linux', endsMs: 5000 },
        { name: 'windows', endsMs: 14000, fail: [RED_ON_MAIN] },
      ],
    ],
  },
  {
    id: 'demo-vl-stuck',
    title: 'Rebuild the search index after a write',
    type: 'task',
    asks: true,
    attempts: [
      { file: 'src/index-cache.js', content: "'use strict';\nlet cache;\nmodule.exports = { rebuild: () => (cache = cache.index.build()) };\n" },
      { file: 'src/index-cache.js', content: "'use strict';\nlet cache = {};\nmodule.exports = { rebuild: () => (cache = cache.index.build()) };\n", cause: { text: 'the cache object had no index, so rebuild read a property of undefined', category: 'code' } },
      { file: 'src/index-cache.js', content: "'use strict';\nlet cache = { index: undefined };\nmodule.exports = { rebuild: () => (cache = cache.index.build()) };\n", cause: { text: 'the cache still had no index when rebuild ran', category: 'code' } },
    ],
    runs: [
      [
        { name: 'linux', endsMs: 5000 },
        { name: 'windows', endsMs: 14000, fail: [{ test: 'index-cache: rebuilds after a write', error: STUCK_ERROR }] },
      ],
    ],
  },
];

/** The latest finished run on main: green on Linux, red on Windows on the one test that is already red there. */
const MAIN_RUN = [
  { name: 'linux', endsMs: 0 },
  { name: 'windows', endsMs: 0, fail: [RED_ON_MAIN] },
];

/** The files the scripted sessions commit, as BW_FAKE_OUTPUT wants them: the first attempt's. */
const firstOutput = () => Object.fromEntries(BEADS.map((b) => [b.id, { file: b.attempts[0].file, content: b.attempts[0].content }]));

/** The stand-in GitHub's script (fake-gh.js): what each bead branch's k-th pushed commit runs, and main's latest run. */
const ghScript = (origin) => ({
  origin,
  repo: 'https://github.com/acme/team-app',
  workflow: 'CI',
  main: MAIN_RUN,
  branches: Object.fromEntries(BEADS.map((b) => [`bead/${b.id}`, b.runs])),
});

module.exports = { VALIDATION, LOCAL_CHECK, LOOP, RED_ON_MAIN, STUCK_ERROR, BEADS, MAIN_RUN, firstOutput, ghScript };
