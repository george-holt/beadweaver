'use strict';
// Runner adapter: a Claude Code VS Code extension panel, if another extension can open one with a prompt and
// flags. Per the bead's own instruction, "If it cannot, record that as the result." It cannot: see the one
// reason below, which applies to every dimension, so every cell cites the same finding.
const { notMeasured } = require('../cell');

const REASON =
  'The official "Claude Code" VS Code extension (anthropic.claude-code, 2.1.295 and 2.1.296, both installed on this machine) is the only installed extension exposing a Claude Code panel. Its package.json contributes 30 commands (claude-vscode.window.open, .sidebar.open, .editor.open, .newConversation, .terminal.open, ...) but none is documented to accept a payload (a prompt, a session id, or permission flags), its activationEvents list no custom view/command built for external driving, and it declares no exported API (no "api" field in package.json; VS Code extensions export via activate()\'s return value, which is not part of the public manifest and was not probed by calling activate() directly, since that would mean reverse-engineering another vendor\'s unpublished internal surface rather than using a documented integration point). No other installed extension offers a comparable panel. So: no documented way exists today to open a panel with a prompt and launch flags the way the other runners\' invocation line can be read off this repo\'s own code.';

module.exports = {
  id: 'ext-panel',
  label: 'ext-panel (a Claude Code VS Code extension panel)',
  invocation: undefined,
  cells: {
    visibility: notMeasured(REASON),
    'launch-control': notMeasured(REASON),
    permissions: notMeasured(REASON),
    isolation: notMeasured(REASON),
    'end-and-handoff': notMeasured(REASON),
    lifecycle: notMeasured(REASON),
    'take-over': notMeasured(REASON),
    observability: notMeasured(REASON),
    'cost-and-latency': notMeasured(REASON),
  },
};
