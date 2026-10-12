// bw-fmrd live probe: does @anthropic-ai/claude-agent-sdk's query() work with no ANTHROPIC_API_KEY set,
// when pointed (via pathToClaudeCodeExecutable) at the real claude.exe this machine already has OAuth-logged-in
// (the same binary Beadweaver's processRunner.ts spawns for sessionMode 'background')? If it works, the SDK
// reuses the CLI's own subscription login same as any other claude -p invocation. If it demands an API key,
// that is a live, technical confirmation of the docs' "must use API key, not claude.ai login" rule (bw-fmrd Q1).
import { query } from '@anthropic-ai/claude-agent-sdk';

const CLAUDE_EXE = 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';

async function main() {
  console.log('ANTHROPIC_API_KEY set:', !!process.env.ANTHROPIC_API_KEY);
  console.log('pathToClaudeCodeExecutable:', CLAUDE_EXE);
  try {
    for await (const message of query({
      prompt: 'Reply with exactly: PONG',
      options: {
        pathToClaudeCodeExecutable: CLAUDE_EXE,
        model: 'claude-haiku-5-5',
        allowedTools: [],
        permissionMode: 'default',
      },
    })) {
      console.log('MESSAGE', JSON.stringify(message).slice(0, 500));
    }
    console.log('PROBE: completed without throwing');
  } catch (e) {
    console.log('PROBE: threw ->', e && e.message ? e.message : String(e));
    if (e && e.stack) console.log(e.stack.split('\n').slice(0, 6).join('\n'));
  }
}

main();
