'use strict';
// The 9 comparison columns of the session-runner matrix (bw-ucdc; docs/design/clean-install.md
// "Session runner comparison"). Pure data: order is the order the matrix prints them in.

const DIMENSIONS = [
  { id: 'visibility', title: 'Visibility', question: 'Does anything appear (terminal tab, window, taskbar entry) before the human asks? Can it be revealed on demand?' },
  { id: 'launch-control', title: 'Launch control', question: 'Can the launcher set session id, permission mode, allow and deny lists, --setting-sources, model, cwd and the /bw-dispatch prompt?' },
  { id: 'permissions', title: 'Permissions', question: 'The bw-zfkb.1 probe set: routine read-only commands run with no ask; curl|bash and a write outside the worktree reach the human; git push, git merge and bd close are refused.' },
  { id: 'isolation', title: 'Isolation', question: 'No user-scope hooks, commands or agents leak in.' },
  { id: 'end-and-handoff', title: 'End and handoff', question: 'How the dispatcher learns the session ended or handed off.' },
  { id: 'lifecycle', title: 'Lifecycle', question: 'Does the session survive an extension-host reload, and a VS Code quit and reopen? Can the reconciler find it afterwards?' },
  { id: 'take-over', title: 'Take over', question: 'Can a human attach to it or run claude --resume interactively, and what happens if both are live?' },
  { id: 'observability', title: 'Observability', question: 'Per-bead log or transcript; whether usage and rate-limit events are available.' },
  { id: 'cost-and-latency', title: 'Cost and latency', question: 'Wall time to first tool call and to handoff on bw-demo demo-shout, n >= 3 per runner, --model haiku.' },
];

module.exports = { DIMENSIONS };
