module.exports = {
  ui: 'tdd',
  timeout: 120_000,
  // BW_CAPTURE_GREP=09|10 runs only those capture steps (they need the demo seeded, not steps 1-8 first).
  // BW_WINDOW_GREP does the same for the driven-window scenarios (run-window-scenarios.js, bw-rdef).
  ...(process.env.BW_CAPTURE_GREP || process.env.BW_WINDOW_GREP ? { grep: process.env.BW_CAPTURE_GREP || process.env.BW_WINDOW_GREP } : {}),
};
