// bw-fmrd probe: import the SDK the same way src/extension.ts would, to see if esbuild can bundle it
// under the extension host's own config (cjs, platform node, target node20, vscode external).
import { query } from '@anthropic-ai/claude-agent-sdk';
console.log('query is', typeof query);
