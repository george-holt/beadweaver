#!/usr/bin/env node
'use strict';
/*
 * Real-window test of act on a navigating step (bw-pdqq):  npm run ui-review:act-smoke
 *
 * Shows the Gates page, then drives act click "Edit this gate…" through the real MCP server (in this process, against
 * a real review window) and asserts the returned snapshot holds the editor heading "Edit the" and not the Gates list
 * (criterion 2), and that the accessibility tree is present, not "Frame with the given frameId is not found"
 * (criterion 3). Repeats RUNS times: the failure was a race. Exits non-zero on any problem.
 */
const { createServer } = require('./mcp-server.js');

const RUNS = 3;

async function main() {
  const problems = [];
  const server = createServer({
    openWindow: (o) => require('./window.js').openWindow(o),
    fixtures: require('./fixtures/gates.js'),
    log: (m) => console.log(`ui-review ${m}`),
  });
  let id = 0;
  const call = (name, args) => server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
  const body = (r) => (r.result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try {
    for (let i = 1; i <= RUNS; i++) {
      const shown = await call('show', { screen: 'gates', fixture: 'three-layers', theme: 'dark' });
      if (shown.error || shown.result?.isError) { problems.push(`run ${i}: show failed: ${JSON.stringify(shown.error ?? shown.result.content)}`); continue; }
      const acted = await call('act', { action: 'click', text: 'Edit this gate…' });
      if (acted.error || acted.result?.isError) { problems.push(`run ${i}: act failed: ${JSON.stringify(acted.error ?? acted.result.content)}`); continue; }
      const text = body(acted);
      const visible = text.slice(text.indexOf('# visible text'));
      if (!/Edit the .* gate/.test(visible)) problems.push(`run ${i}: the snapshot lacks the editor heading "Edit the ... gate"`);
      if (/^Gates\s*$/m.test(visible) && !/Edit the/.test(visible)) problems.push(`run ${i}: the snapshot still shows the Gates list`);
      if (/not found|accessibility tree unavailable/.test(text)) problems.push(`run ${i}: no accessibility tree: ${text.match(/\(accessibility tree unavailable[^)]*\)/)?.[0]}`);
      if (!/# accessibility tree\n.*heading/s.test(text)) problems.push(`run ${i}: the accessibility tree holds no heading`);
      if (/had not settled/.test(text)) problems.push(`run ${i}: act reported a settle timeout`);
      console.log(`run ${i}: ${text.split('\n').find((l) => /^settled|^warning/.test(l)) ?? '(no settle note)'}`);
    }
  } finally {
    await server.close();
  }
  if (problems.length) {
    console.error(`act-smoke FAILED:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`act-smoke ok: ${RUNS} runs of act click "Edit this gate…" returned the editor with its accessibility tree`);
}

main().catch((e) => {
  console.error('act-smoke failed:', e);
  process.exit(1);
});
