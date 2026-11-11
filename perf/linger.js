// Stand-in session for the launch-by-id perf capture: prints a line and stays alive, spending no Claude quota.
console.log(`perf stand-in session for ${process.argv[2]} started ${new Date().toISOString()}`);
setInterval(() => {}, 1 << 30);
