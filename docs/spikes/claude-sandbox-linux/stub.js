'use strict';
/**
 * A stand-in for the model API: it asks Claude Code to run a fixed list of Bash calls, one per turn, and records what
 * each returned. No credentials, no cost, and the same calls every run. Claude Code itself (permissions, sandbox,
 * settings) is the real one.
 */
const http = require('node:http');

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
}

function reply(res, block, stream) {
  const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn';
  const message = { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: 'stub', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  if (!stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
    return;
  }
  const start = block.type === 'tool_use' ? { ...block, input: {} } : { type: 'text', text: '' };
  const delta = block.type === 'tool_use' ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text };
  sse(res, [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: start },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]);
}

/** `calls` are Bash tool inputs, or `{ tool, input }` for another tool. Returns { port, results, close }. */
function startStub(calls) {
  const results = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url.includes('count_tokens')) return res.end(JSON.stringify({ input_tokens: 1 }));
      if (!req.url.startsWith('/v1/messages')) { res.statusCode = 404; return res.end('{}'); }
      const q = JSON.parse(body);
      if (!(q.tools || []).some((t) => t.name === 'Bash')) return reply(res, { type: 'text', text: 'ok' }, q.stream);
      const done = q.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'tool_result');
      done.forEach((c, i) => {
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('\n') : String(c.content);
        results[i] = { error: c.is_error === true, text };
      });
      const next = calls[done.length];
      reply(res, next ? { type: 'tool_use', id: `toolu_${done.length}`, name: next.tool || 'Bash', input: next.tool ? next.input : next } : { type: 'text', text: 'done' }, q.stream);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, results, close: () => server.close() })));
}

module.exports = { startStub };
