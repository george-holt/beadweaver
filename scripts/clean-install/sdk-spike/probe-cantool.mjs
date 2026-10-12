// bw-fmrd live probe (Q3): with Bash NOT in allowedTools, does canUseTool actually get consulted for a
// routine non-git command (so it can act as the human-approval channel bw-fmrd's description hopes for)?
import { query } from '@anthropic-ai/claude-agent-sdk';

const CLAUDE_EXE = 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
const calls = [];

async function main() {
  for await (const message of query({
    prompt: 'Run `node --version` using the Bash tool, then stop. Do not ask me anything first.',
    options: {
      pathToClaudeCodeExecutable: CLAUDE_EXE,
      model: 'claude-haiku-5-5',
      permissionMode: 'default',
      canUseTool: async (toolName, input) => {
        calls.push({ toolName, input });
        console.log('canUseTool CALLED', toolName, JSON.stringify(input));
        return { behavior: 'allow', updatedInput: input };
      },
    },
  })) {
    if (message.type === 'assistant') console.log('ASSISTANT', JSON.stringify(message.message.content).slice(0, 300));
    if (message.type === 'result') console.log('RESULT ok, cost', message.total_cost_usd);
  }
  console.log('canUseTool call count:', calls.length);
}

main().catch((e) => console.log('PROBE THREW', e.message));
