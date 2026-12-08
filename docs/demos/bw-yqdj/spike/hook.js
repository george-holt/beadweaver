// Spike PreToolUse hook (bw-yqdj): rewrites a recognised check command to run through wrap.js.
// Not the product hook: the recognised command is hard-coded to `node t.js`.
const fs = require('fs');
const path = require('path');
let raw = '';
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  const input = JSON.parse(raw);
  const ti = input.tool_input || {};
  if (!['Bash', 'PowerShell'].includes(input.tool_name) || typeof ti.command !== 'string') return;
  // The recognised stage; `2>&1` is part of it (a split on `&` broke it in the first attempt).
  const m = /(?:^|[\s;&(])(node\s+t\.js(?:\s+(?:2>&1|[^|;&\s]+))*)/.exec(ti.command);
  if (!m) return;
  const shell = input.tool_name === 'Bash' ? 'bash' : 'powershell';
  const wrapped =
    `node "${path.join(__dirname, 'wrap.js').replace(/\\/g, '/')}" ${shell} "${path.join(__dirname, 'records').replace(/\\/g, '/')}" ` +
    Buffer.from(m[1].trim()).toString('base64');
  // Replace only the recognised stage; a following pipe (| tail) stays the agent's own.
  const command = ti.command.replace(m[1], wrapped + ' ');
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'spike wrapper',
        updatedInput: { ...ti, command },
      },
    })
  );
});
