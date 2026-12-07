/**
 * The tools Beadweaver needs on the machine (bw-egej.11): git, the bd CLI and Claude Code. A clean Windows has none of them,
 * and the sidebar used to say only "No Beads workspace (.beads) in this folder.", which hides the real first problem.
 * `probePrerequisites` looks for each on PATH (async, off the host thread); the result is kept here so the one place views
 * turn an error into text (views/backendMessages.ts `messageFor`) can say what is missing and where to get it.
 * No `vscode` import: testable without an extension host.
 */

import { runText } from './backend/gitAsync';

export type Prerequisite = 'git' | 'bd' | 'claude';

interface Tool {
  id: Prerequisite;
  /** The name a user knows it by. */
  label: string;
  /** The executable searched for on PATH. */
  exe: string;
}

// No install URLs here on purpose: scripts/check-shipped-network.js fails the build on any outside URL in shipped code,
// because the listing says Beadweaver itself sends nothing over the network.
export const PREREQUISITES: readonly Tool[] = [
  { id: 'git', label: 'git', exe: 'git' },
  { id: 'bd', label: 'bd (Beads)', exe: 'bd' },
  { id: 'claude', label: 'Claude Code', exe: 'claude' },
];

/** True when `exe` is found on PATH. */
export type OnPath = (exe: string) => Promise<boolean>;

const defaultOnPath: OnPath = async (exe) => {
  try {
    const out = await runText(process.platform === 'win32' ? 'where' : 'which', [exe], { timeoutMs: 10_000 });
    return out.split(/\r?\n/).some((line) => line.trim().length > 0);
  } catch {
    return false;
  }
};

/** The prerequisites not found on PATH, in a fixed order (git, bd, Claude Code). Never throws. */
export async function probePrerequisites(onPath: OnPath = defaultOnPath): Promise<Prerequisite[]> {
  const found = await Promise.all(PREREQUISITES.map((t) => onPath(t.exe).catch(() => false)));
  return PREREQUISITES.filter((_, i) => !found[i]).map((t) => t.id);
}

/**
 * One plain sentence naming every missing tool and what to do next. Empty string when nothing is missing.
 * The wording is the user's whole explanation, so it names the tools rather than a kind of error.
 */
export function prerequisiteMessage(missing: readonly Prerequisite[]): string {
  const tools = PREREQUISITES.filter((t) => missing.includes(t.id));
  if (tools.length === 0) {
    return '';
  }
  const names = tools.map((t) => t.label);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const verb = tools.length === 1 ? 'is' : 'are';
  return `Beadweaver needs ${list}, which ${verb} not installed (not found on PATH). Install ${tools.length === 1 ? 'it' : 'them'}, then reload the window.`;
}

let missing: Prerequisite[] = [];

/** Keeps the last probe's result for `messageFor`. */
export function setMissingPrerequisites(list: readonly Prerequisite[]): void {
  missing = [...list];
}

export function getMissingPrerequisites(): readonly Prerequisite[] {
  return missing;
}
