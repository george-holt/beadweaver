module.exports = {
  ui: 'tdd',
  timeout: 120_000,
  // BW_CAPTURE_GREP=09|10 runs only those capture steps (they need the demo seeded, not steps 1-8 first).
  ...(process.env.BW_CAPTURE_GREP ? { grep: process.env.BW_CAPTURE_GREP } : {}),
};
