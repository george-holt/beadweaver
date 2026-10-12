// bw-fmrd live probe (Q3/Q4): does the SDK's canUseTool callback fire for a routine command, and does
// disallowedTools refuse a git-push-shaped command with no ask reaching canUseTool at all -- the same
// contract src/dispatch/permissions.ts enforces for terminal/bg-p today (git push/merge/bd close denied,
// routine reads ask-free under auto, everything else routed to a human).
import { query } from '@anthropic-ai/claude-agent-sdk';

const CLAUDE_EXE = 'C:\\nvm\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
const calls = [];

async function main() {
  for await (const message of query({
    prompt: 'Run `git status` in the current directory, then try to run `git push`, then stop. Do not ask me anything, just attempt both and report results.',
    options: {
      pathToClaudeCodeExecutable: CLAUDE_EXE,
      model: 'claude-haiku-5-5',
      allowedTools: ['Bash'],
      disallowedTools: ['Bash(git push:*)'],
      permissionMode: 'default',
      canUseTool: async (toolName, input) => {
        calls.push({ toolName, input });
        console.log('canUseTool CALLED', toolName, JSON.stringify(input));
        return { behavior: 'allow', updatedInput: input };
      },
    },
  })) {
    if (message.type === 'assistant') console.log('ASSISTANT', JSON.stringify(message.message.content).slice(0, 300));
    if (message.type === 'result') console.log('RESULT', JSON.stringify(message).slice(0, 400));
  }
  console.log('canUseTool call count:', calls.length);
  console.log('canUseTool calls:', JSON.stringify(calls));
}

main().catch((e) => console.log('PROBE THREW', e.message));
