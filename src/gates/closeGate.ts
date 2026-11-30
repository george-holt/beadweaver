/**
 * The Close gate (bw-kcwr): whether an agent session may run `bd close` without the user answering an ask. Pure of
 * `vscode`. The gate only decides who approves the closes the hooks allow: `merge-gate.js` and `bd-close-guard.js` still
 * refuse a close of a bead with unmerged commits, a dirty worktree, or no passing verify, whatever this says.
 */

import { effectiveGates } from './readPolicy';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import type { ResolvedGate } from './policy';

export type AgentClose = 'ask' | 'allow';

/** `allow` only when no entry waits for the user (every entry `automatic`); an empty or unreadable gate asks. */
export function agentCloseOf(gate: ResolvedGate | undefined): AgentClose {
  return gate && gate.entries.length > 0 && gate.entries.every((e) => e.mode === 'automatic') ? 'allow' : 'ask';
}

/** The project's effective Close gate, read at each launch; any failure to read it asks (never loosens). */
export function agentCloseReader(source: ReadSettingsInput): () => AgentClose {
  return () => {
    try {
      return agentCloseOf(effectiveGates(source).policy.close);
    } catch {
      return 'ask';
    }
  };
}
