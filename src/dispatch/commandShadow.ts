/**
 * Is the slash command a launch is about to run actually ours? Claude Code resolves a command by
 * name with no namespace for project commands, and a same-named user command, skill or plugin
 * silently wins over a project command (observed: docs/design/command-names.md). This looks for
 * those competitors on disk; it cannot prove none exists (enterprise skills, a plugin not in the
 * registry), which the design page lists as residual risk. No `vscode` import.
 */

import * as nodeFs from 'fs';
import * as path from 'path';

/** The two filesystem reads this needs; `readText` returns undefined for a missing or unreadable file. */
export interface CommandFs {
  exists(p: string): boolean;
  readText(p: string): string | undefined;
}

export interface CommandRoots {
  /** Claude Code's config directory (`claudeConfigDir()`: `CLAUDE_CONFIG_DIR`, else `~/.claude`). */
  configDir: string;
  /** The workspace root whose `.claude/commands/` ships the command. */
  workspace: string;
}

/** Every `installPath` string in the plugin registry, whatever its nesting (the schema is not ours). */
function installPaths(json: unknown, out: string[] = []): string[] {
  if (Array.isArray(json)) {
    json.forEach((j) => installPaths(j, out));
  } else if (json && typeof json === 'object') {
    for (const [k, v] of Object.entries(json)) {
      if (k === 'installPath' && typeof v === 'string') {
        out.push(v);
      } else {
        installPaths(v, out);
      }
    }
  }
  return out;
}

/** Human-readable reasons the command `name` would not run as shipped; empty when nothing was found. */
export function findCommandProblems(name: string, roots: CommandRoots, fs: CommandFs): string[] {
  const problems: string[] = [];
  const ours = path.join(roots.workspace, '.claude', 'commands', `${name}.md`);
  if (!fs.exists(ours)) {
    problems.push(`/${name} is missing: ${ours} does not exist`);
  }
  const competitors = [
    path.join(roots.configDir, 'commands', `${name}.md`),
    path.join(roots.configDir, 'skills', name, 'SKILL.md'),
    path.join(roots.workspace, '.claude', 'skills', name, 'SKILL.md'),
  ];
  const registry = path.join(roots.configDir, 'plugins', 'installed_plugins.json');
  const text = fs.readText(registry);
  if (text !== undefined) {
    try {
      for (const dir of installPaths(JSON.parse(text))) {
        competitors.push(path.join(dir, 'commands', `${name}.md`), path.join(dir, 'skills', name, 'SKILL.md'));
      }
    } catch {
      problems.push(`${registry} could not be parsed, so installed plugins were not checked for /${name}`);
    }
  }
  for (const c of competitors) {
    if (fs.exists(c)) {
      problems.push(`/${name} is shadowed by ${c}`);
    }
  }
  return problems;
}

/**
 * The plugin-delivered dispatch command (bw-aqmr): a launch loads the extension's bundled `plugin/` with `--plugin-dir`,
 * so the command is there iff the built plugin holds its file. Nothing in the workspace is read -- a bead branch's own
 * `.claude/commands/` is irrelevant -- and a project command cannot shadow the namespaced name.
 */
export function findPluginCommandProblems(pluginRoot: string, name: string, fs: CommandFs): string[] {
  const file = path.join(pluginRoot, 'commands', `${name}.md`);
  return fs.exists(file) ? [] : [`/${name} is missing from the Beadweaver plugin: ${file} does not exist (run npm run compile)`];
}

/** The real filesystem. */
export function nodeCommandFs(): CommandFs {
  return {
    exists: (p) => nodeFs.existsSync(p),
    readText: (p) => {
      try {
        return nodeFs.readFileSync(p, 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}
