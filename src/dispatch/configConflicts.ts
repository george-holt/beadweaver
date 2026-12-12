/**
 * Preflight for conflicts with the customer's global Claude Code config (docs/design/clean-install.md section 5).
 * Read-only: it looks at managed settings, the user's CLAUDE.md, `CLAUDE_CONFIG_DIR`, user plugins and whether
 * Claude Code is signed in, and reports findings with a severity and the file named. It never writes anything,
 * least of all under `~/.claude` or `CLAUDE_CONFIG_DIR`. No `vscode` import.
 */

import * as path from 'path';
import { CommandFs } from './commandShadow';

/** `blocks` stops a launch; `notice` is reported once and the launch goes on. */
export type ConfigSeverity = 'blocks' | 'notice';

export interface ConfigFinding {
  code: 'managed-settings' | 'managed-claude-md' | 'user-claude-md' | 'config-dir-override' | 'user-plugins' | 'not-signed-in' | 'preflight';
  severity: ConfigSeverity;
  /** The file (or directory) the finding is about; empty when none applies (not signed in). */
  file: string;
  message: string;
}

export interface ConfigRoots {
  /** `claudeConfigDir()`: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  configDir: string;
  /** Whether `CLAUDE_CONFIG_DIR` is set (non-empty) in the environment the sessions inherit. */
  configDirOverridden: boolean;
  /** Where managed (enterprise) settings live, e.g. `C:\Program Files\ClaudeCode`. */
  managedDir: string;
}

/** The managed-settings keys that can change what a dispatched session may do. */
const POLICY_KEYS = ['hooks', 'permissions'];

export function detectConfigConflicts(roots: ConfigRoots, fs: CommandFs): ConfigFinding[] {
  const out: ConfigFinding[] = [];

  const managed = path.join(roots.managedDir, 'managed-settings.json');
  const managedText = fs.readText(managed);
  if (managedText !== undefined) {
    let keys: string[] = [];
    let parsed = true;
    try {
      const json: unknown = JSON.parse(managedText);
      keys = json && typeof json === 'object' ? POLICY_KEYS.filter((k) => k in (json as Record<string, unknown>)) : [];
    } catch {
      parsed = false;
    }
    if (!parsed) {
      out.push({ code: 'managed-settings', severity: 'notice', file: managed, message: `${managed} exists but could not be parsed; managed policy may refuse dispatch. Beadweaver cannot override it and did not touch it.` });
    } else if (keys.length > 0) {
      out.push({ code: 'managed-settings', severity: 'notice', file: managed, message: `${managed} sets ${keys.join(' and ')}; managed policy cannot be overridden, so dispatch may be refused by it. Beadweaver did not touch it.` });
    }
  }

  const managedMd = path.join(roots.managedDir, 'CLAUDE.md');
  if (fs.exists(managedMd)) {
    out.push({ code: 'managed-claude-md', severity: 'notice', file: managedMd, message: `${managedMd} is loaded into every session and cannot be excluded. Beadweaver did not touch it.` });
  }

  const userMd = path.join(roots.configDir, 'CLAUDE.md');
  if (fs.exists(userMd)) {
    out.push({ code: 'user-claude-md', severity: 'notice', file: userMd, message: `${userMd} exists; dispatched sessions exclude it. Beadweaver did not touch it.` });
  }

  if (roots.configDirOverridden) {
    out.push({ code: 'config-dir-override', severity: 'notice', file: roots.configDir, message: `CLAUDE_CONFIG_DIR is set; sessions inherit it and Beadweaver reads ${roots.configDir}. Sign-in lives there.` });
  }

  const registry = path.join(roots.configDir, 'plugins', 'installed_plugins.json');
  if (fs.exists(registry)) {
    out.push({ code: 'user-plugins', severity: 'notice', file: registry, message: `${registry} lists installed plugins; whether their hooks load under isolation is unverified. Beadweaver did not touch it.` });
  }

  return out;
}

/** Claude Code's own wording when no sign-in exists (clean-install.md V3). */
const NOT_LOGGED_IN = /not logged in/i;

/** Maps the output of a cheap `claude -p` probe to a `blocks` finding when it says the user is not signed in. */
export function signInFinding(probeOutput: string): ConfigFinding | undefined {
  return NOT_LOGGED_IN.test(probeOutput)
    ? { code: 'not-signed-in', severity: 'blocks', file: '', message: 'Claude Code is not signed in. Sign in to Claude Code (run `claude` and use /login), then sling again.' }
    : undefined;
}
