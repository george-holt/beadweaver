'use strict';
// The permission prompt of a dispatched session (bw-qjxw.1; decision docs/decisions/process.md, bw-pcvv).
// A stdio MCP server with one tool, `approve`, named by `claude -p --permission-prompt-tool mcp__bw__approve`.
// Each ask {tool_name, input, tool_use_id} goes to the extension host as one JSON line over the session's pipe
// (BW_ASK_PIPE); the host answers with one line, {"behavior":"allow","updatedInput"?,"updatedPermissions"?} or
// {"behavior":"deny","message"}, which is returned to Claude Code as the tool's text content.
// If the pipe is absent or closes without an answer (a window reload or quit), the ask is re-sent every second until
// the host has been gone for BW_ASK_DEADLINE_MS, then denied. No dependencies: it ships inside the extension.
const net = require('net');
const readline = require('readline');

const DEFAULT_DEADLINE_MS = 120000;

/** One attempt: the host's answer, or {gone: reason} when there is no host or it closed without one. */
function attempt(pipe, req, onConnect) {
  return new Promise((resolve) => {
    const sock = net.connect(pipe);
    let buf = '';
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        sock.destroy();
        resolve(v);
      }
    };
    sock.on('connect', () => {
      onConnect();
      sock.write(JSON.stringify(req) + '\n');
    });
    sock.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i >= 0) {
        try {
          finish({ answer: JSON.parse(buf.slice(0, i)) });
        } catch {
          finish({ gone: 'an unreadable answer' });
        }
      }
    });
    sock.on('error', (e) => finish({ gone: /** @type {NodeJS.ErrnoException} */ (e).code || e.message }));
    sock.on('close', () => finish({ gone: 'closed without an answer' }));
  });
}

/** What the action was, for a message the model can quote in its needs-input handoff. */
function describe(req) {
  const cmd = req.input && typeof req.input.command === 'string' ? `: ${req.input.command}` : '';
  return `${req.tool_name}${cmd}`;
}

/** The host's answer in the shape Claude Code expects; anything unexpected is a denial. */
function normalize(answer, req) {
  if (answer && answer.behavior === 'allow') {
    const out = { behavior: 'allow', updatedInput: answer.updatedInput && typeof answer.updatedInput === 'object' ? answer.updatedInput : req.input };
    if (Array.isArray(answer.updatedPermissions)) {
      out.updatedPermissions = answer.updatedPermissions;
    }
    return out;
  }
  const message = answer && typeof answer.message === 'string' && answer.message !== '' ? answer.message : `Denied: ${describe(req)}.`;
  return { behavior: 'deny', message };
}

/**
 * Ask the host on `pipe` and wait for its answer, however long a connected host takes. While no host holds the ask,
 * retry every `retryMs`; once none has for `deadlineMs`, deny.
 */
async function askHost(pipe, req, { deadlineMs, retryMs }) {
  let lastHeld = Date.now();
  for (;;) {
    const r = await attempt(pipe, req, () => (lastHeld = Date.now()));
    if (r.answer !== undefined) {
      return normalize(r.answer, req);
    }
    // A host that held the ask and then went away was there until now.
    if (r.gone === 'closed without an answer') {
      lastHeld = Date.now();
    }
    if (Date.now() - lastHeld >= deadlineMs) {
      return {
        behavior: 'deny',
        message: `Beadweaver is not reachable (${r.gone}), so ${describe(req)} was not run. The agent does not retry it; if it cannot continue without it, it hands off needs-input naming it.`,
      };
    }
    await new Promise((s) => setTimeout(s, retryMs));
  }
}

const TOOL = {
  name: 'approve',
  description: 'Ask the Beadweaver user to allow or deny a tool call of a dispatched session.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name', 'input'],
  },
};

/** One JSON-RPC message from Claude Code; returns the reply, or undefined for a notification. */
async function handle(m, opts) {
  const reply = (result) => ({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize':
      return reply({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'beadweaver-ask', version: '1' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: [TOOL] });
    case 'tools/call': {
      const a = (m.params && m.params.arguments) || {};
      const req = { tool_name: String(a.tool_name), input: a.input && typeof a.input === 'object' ? a.input : {}, tool_use_id: a.tool_use_id };
      const decision = await askHost(opts.pipe, req, opts);
      return reply({ content: [{ type: 'text', text: JSON.stringify(decision) }] });
    }
    default:
      return m.id === undefined ? undefined : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } };
  }
}

function main() {
  const deadline = Number(process.env.BW_ASK_DEADLINE_MS);
  const opts = { pipe: process.env.BW_ASK_PIPE || '', deadlineMs: Number.isFinite(deadline) && deadline >= 0 ? deadline : DEFAULT_DEADLINE_MS, retryMs: 1000 };
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    const out = await handle(m, opts);
    if (out) {
      process.stdout.write(JSON.stringify(out) + '\n');
    }
  });
}

if (require.main === module) {
  main();
}

module.exports = { askHost, handle };
