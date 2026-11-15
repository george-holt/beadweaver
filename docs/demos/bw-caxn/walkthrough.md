# bw-caxn: Background Runs pane

Captured by `npm run demo:background-runs` in a downloaded VS Code against a fresh bw-demo.

## 1. Running and queued runs

A shadow run (3m) and a post-merge validation (1m) hold the two slots; the merge queue's rerun waits behind them.

![Running and queued runs](screenshots/01-running-and-waiting.png)

## 2. A finished red run

The run stays listed with its duration; its failing test is marked "new with this bead" and raised one notification.

![A finished red run](screenshots/02-finished-red.png)
