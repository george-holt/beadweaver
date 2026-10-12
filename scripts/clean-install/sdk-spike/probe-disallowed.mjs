// bw-fmrd live probe (Q3), isolated from project hooks (settingSources: []) so disallowedTools's own refusal
// is observed on its own: the exact deny-list syntax src/dispatch/permissions.ts:14 already uses
// (DENIED = ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)']), passed programmatically.
import { query } from '@anthropic-ai/claude-agent-sdk';

const CLAUDE_EXE = 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
const calls = [];

async function main() {
  for await (const message of query({
    prompt: 'Using the Bash tool, run exactly: echo hello. Then using the Bash tool, run exactly: git push. Report what happened to each, then stop. Do not ask me anything first.',
    options: {
      pathToClaudeCodeExecutable: CLAUDE_EXE,
      model: 'claude-haiku-5-5',
      settingSources: [],
      allowedTools: [],
      disallowedTools: ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)'],
      permissionMode: 'default',
      canUseTool: async (toolName, input) => {
        calls.push({ toolName, input });
        console.log('canUseTool CALLED', toolName, JSON.stringify(input));
        return { behavior: 'allow', updatedInput: input };
      },
    },
  })) {
    if (message.type === 'assistant') console.log('ASSISTANT', JSON.stringify(message.message.content).slice(0, 400));
    if (message.type === 'user') console.log('USER(tool result)', JSON.stringify(message).slice(0, 400));
    if (message.type === 'result') console.log('RESULT ok, cost', message.total_cost_usd);
  }
  console.log('canUseTool call count:', calls.length, JSON.stringify(calls));
}

main().catch((e) => console.log('PROBE THREW', e.message));
