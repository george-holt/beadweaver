/**
 * The Stealth leak check (bw-dfsv.4, docs/design/stealth.md): verify's last line of defence in a Stealth repo.
 * The dispatch contract has a session commit every untracked file in its worktree, so any path the repo failed to
 * ignore gets committed; this finds, deterministically, what on the bead branch would show the team that Beads or
 * Beadweaver was involved. Shared repos are never checked (the caller passes `stealth` only for a Stealth repo).
 * No `vscode` import; the git side is `VerifyWorkspace` (verifyWorkspace.ts).
 */

import type { CheckResult, VerifyWorkspace } from './verify';

/** Beadweaver's own files under `.claude/`: the kit, and the commands Beadweaver (not the user) ships. */
const BEADWEAVER_CLAUDE = /^\.claude\/(?:kit\/|commands\/(?:bw-dispatch|bead|plan-epic|explain-cost|ready-beads)\.md$)/;
/** The decision log and its per-area entries (docs/decisions.md, docs/decisions/**). */
const DECISION_LOG = /^docs\/decisions(?:\.md$|\/)/i;

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

/** Any bead id of `id`'s project: its prefix, a hyphen, then the short id and any `.n` child suffixes. */
function beadIdPattern(id: string): RegExp {
  const prefix = id.includes('-') ? id.slice(0, id.indexOf('-')) : id;
  return new RegExp(`\\b${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[a-z0-9]{2,}(?:\\.\\d+)*\\b`, 'i');
}

export interface StealthLeakInput {
  beadId: string;
  files: readonly { path: string; status: 'added' | 'modified' | 'deleted' }[];
  addedLines: readonly { path: string; text: string }[];
  /** Full message of every commit on the branch beyond its base. */
  commitMessages: readonly { sha: string; message: string }[];
}

/** One sentence per leak, each naming the path or commit, in a stable order. */
export function findStealthLeaks(input: StealthLeakInput): string[] {
  const leaks: string[] = [];
  const own = norm(`docs/demos/${input.beadId}/`).toLowerCase();
  const idIn = beadIdPattern(input.beadId);
  for (const f of input.files) {
    const p = norm(f.path);
    if (f.status === 'deleted') {
      continue; // removing something never reveals anything
    }
    if (p === '.beads' || p.startsWith('.beads/')) {
      leaks.push(`${p} is under .beads/ (the bead store)`);
    } else if (BEADWEAVER_CLAUDE.test(p)) {
      leaks.push(`${p} is a Beadweaver file under .claude/`);
    } else if (p.toLowerCase().startsWith(own)) {
      leaks.push(`${p} is demo evidence for the bead (docs/demos/${input.beadId}/)`);
    }
  }
  const cited = new Set<string>();
  for (const l of input.addedLines) {
    const p = norm(l.path);
    if (DECISION_LOG.test(p) && idIn.test(l.text) && !cited.has(p)) {
      cited.add(p);
      leaks.push(`${p} adds a decision-log entry citing a bead id (${l.text.match(idIn)?.[0]})`);
    }
  }
  for (const c of input.commitMessages) {
    const m = c.message.match(beadIdPattern(input.beadId));
    if (m) {
      leaks.push(`commit ${c.sha.slice(0, 8)} has the bead id ${m[0]} in its message`);
    }
  }
  return leaks;
}

/** What to tell the session: each leak, and how to remove it from history without a merge or force-push. */
function fixAdvice(): string {
  return 'remove them from the branch (git rm --cached for files; reword commit messages with git rebase, never git merge) and put the evidence on the bead instead (bd comments add)';
}

/**
 * The check `checkBead` runs in a Stealth repo, after the rebase. A workspace that cannot list the branch's commits
 * (`branchCommits` absent) checks files and decision-log lines only.
 */
export async function checkStealthLeaks(ws: VerifyWorkspace, beadId: string): Promise<CheckResult> {
  const leaks = findStealthLeaks({
    beadId,
    files: await ws.changedFiles(),
    addedLines: await ws.addedLines(),
    commitMessages: (await ws.branchCommits?.()) ?? [],
  });
  return leaks.length === 0
    ? { name: 'stealth-leaks', ok: true, detail: 'nothing under .beads/, no Beadweaver .claude/ file, no demo evidence, no decision-log entry or commit message citing a bead id' }
    : { name: 'stealth-leaks', ok: false, detail: `this is a Stealth repo and the branch shows Beads/Beadweaver: ${leaks.join('; ')}; ${fixAdvice()}` };
}
