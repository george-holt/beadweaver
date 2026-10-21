module.exports = {
  ui: 'tdd',
  timeout: 120_000,
  // bw-zdns: moves the driven window onto the project's default/overridden monitor before any suite runs.
  require: [require('path').join(__dirname, 'screen-move-hook.js')],
  // bw-hfwc: spec output plus a results file run-extest.js reads to tell a setup failure from a failing test.
  reporter: require('path').join(__dirname, 'extest-results-reporter.js'),
  // BW_CAPTURE_GREP=09|10 runs only those capture steps (they need the demo seeded, not steps 1-8 first).
  // BW_WINDOW_GREP does the same for the driven-window scenarios (run-window-scenarios.js, bw-rdef).
  ...(process.env.BW_CAPTURE_GREP || process.env.BW_WINDOW_GREP ? { grep: process.env.BW_CAPTURE_GREP || process.env.BW_WINDOW_GREP } : {}),
};
