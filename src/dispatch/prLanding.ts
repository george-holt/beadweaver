/**
 * Stealth lands by pull request (bw-dfsv.6; decision "Stealth lands by pull request", docs/decisions.md).
 *
 * In Stealth the merge queue squashes onto fresh origin main exactly as before, but pushes one neutrally named
 * branch and opens a PR with `gh` instead of pushing main. Nothing of ours may show: no bead id in the branch name, the
 * commit subject or the PR body. This module holds what is not git: the `gh` calls behind the {@link PrHost} seam
 * (tests shim it, the real one runs the `gh` CLI), the neutral naming, and the id-free PR body.
 */

import { execFile } from 'child_process';
import { isGitHubUrl } from '../backend/stealth';
import { criteriaOf } from './verify';

/** The host side of a landing. Every method resolves; a failure is a value, never a throw, except `find`/`create` on a broken gh. */
export interface PrHost {
  /** Whether a PR can be opened against `originUrl`: gh installed and signed in, and a GitHub origin. `reason` names what is missing. */
  preflight(originUrl: string | undefined): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The URL of the PR (any state) whose head branch is `branch`, or undefined when there is none. */
  find(branch: string): Promise<string | undefined>;
  /** Opens a PR from `branch` into `base`; resolves with its URL. */
  create(args: { branch: string; base: string; title: string; body: string }): Promise<string>;
  /** The PR's state (`gh pr view --json state,mergeCommit`); `mergeCommit` is the merge commit's sha once MERGED. Throws when gh cannot say. */
  state(url: string): Promise<PrState>;
}

/** What GitHub says about a pull request (bw-dfsv.7). */
export interface PrState {
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  mergeCommit?: string;
}

/** Runs a command and resolves with its exit code and output; `code` is -1 when it could not be spawned. */
export type CommandRun = (command: string, args: string[], cwd?: string) => Promise<{ code: number; stdout: string; stderr: string }>;

export const runCommand: CommandRun = (command, args, cwd) =>
  new Promise((resolve) => {
    execFile(command, args, { cwd, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout: stdout.trim(), stderr: stderr.trim() });
      } else {
        resolve({ code: typeof err.code === 'number' ? err.code : -1, stdout: String(stdout ?? '').trim(), stderr: String(stderr || err.message).trim() });
      }
    });
  });

export { isGitHubUrl };

/** The real {@link PrHost}: the `gh` CLI, run in `cwd` (the main checkout). `run` is injectable so tests need no gh. */
export function ghPrHost(cwd: () => string, run: CommandRun = runCommand): PrHost {
  const gh = (args: string[]) => run('gh', args, cwd());
  return {
    async preflight(originUrl) {
      if (originUrl === undefined || originUrl === '') {
        return { ok: false, reason: 'this repository has no origin remote, so a pull request cannot be opened' };
      }
      if (!isGitHubUrl(originUrl)) {
        return { ok: false, reason: `origin (${originUrl}) is not a GitHub remote, and Stealth lands by GitHub pull request` };
      }
      const version = await gh(['--version']);
      if (version.code !== 0) {
        return { ok: false, reason: 'the gh CLI is not installed (or not on PATH), and Stealth lands by pull request' };
      }
      const auth = await gh(['auth', 'status']);
      if (auth.code !== 0) {
        return { ok: false, reason: 'the gh CLI is not signed in: run gh auth login, then Merge again' };
      }
      return { ok: true };
    },
    async find(branch) {
      const r = await gh(['pr', 'list', '--head', branch, '--state', 'all', '--json', 'url', '--limit', '1']);
      if (r.code !== 0) {
        throw new Error(`gh pr list failed: ${r.stderr || `exit ${r.code}`}`);
      }
      try {
        const rows = JSON.parse(r.stdout || '[]') as { url?: string }[];
        return rows[0]?.url;
      } catch {
        throw new Error(`gh pr list printed something that is not JSON: ${r.stdout.slice(0, 200)}`);
      }
    },
    async create({ branch, base, title, body }) {
      const r = await gh(['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body]);
      const url = r.stdout.split('\n').map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l)).pop();
      if (r.code !== 0 || url === undefined) {
        throw new Error(`gh pr create failed: ${r.stderr || r.stdout || `exit ${r.code}`}`);
      }
      return url;
    },
    async state(url) {
      const r = await gh(['pr', 'view', url, '--json', 'state,mergeCommit']);
      if (r.code !== 0) {
        throw new Error(`gh pr view failed: ${r.stderr || `exit ${r.code}`}`);
      }
      try {
        return parsePrState(r.stdout);
      } catch {
        throw new Error(`gh pr view printed something that is not a PR state: ${r.stdout.slice(0, 200)}`);
      }
    },
  };
}

/** `gh pr view --json state,mergeCommit` output: `{"state":"MERGED","mergeCommit":{"oid":"<sha>"}}` (mergeCommit is null until merged). Throws on anything else. */
export function parsePrState(stdout: string): PrState {
  const v = JSON.parse(stdout) as { state?: unknown; mergeCommit?: { oid?: unknown } | null };
  if (v.state !== 'OPEN' && v.state !== 'MERGED' && v.state !== 'CLOSED') {
    throw new Error('unknown state');
  }
  const oid = v.mergeCommit?.oid;
  return { state: v.state, ...(typeof oid === 'string' && oid !== '' ? { mergeCommit: oid } : {}) };
}

/** A bead id (`bw-kdnq`, `bw-kdnq.1`, grandfathered `bw-7z1`) or the bead's own id, wherever it stands in `text`. */
export function stripBeadIds(text: string, ...ids: string[]): string {
  const own = ids.filter((i) => i !== '').map((i) => i.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const token = ['\\(\\s*\\bbw-[a-z0-9]+(?:\\.\\d+)*\\b\\s*\\)', '\\bbw-[a-z0-9]+(?:\\.\\d+)*\\b', ...own, '\\bbeadweaver\\b'].join('|'); // bw-fhcx: a Stealth repo's text never names Beadweaver either
  // Only the removed token and the one space beside it change (bw-fhcx): the rest of the text, spacing and line breaks included, is
  // left exactly as written, so Stealth and Shared commit messages differ by the ids and nothing else.
  return text
    .replace(new RegExp(`([ \\t]?)(?:${token})([ \\t]?)`, 'gi'), (_m, before: string, after: string) => (before !== '' && after !== '' ? ' ' : ''))
    .trim();
}

/** The PR title and squash subject: the bead title, id-free. */
export function prTitle(title: string, id: string): string {
  return stripBeadIds(title, id).replace(/\s*\n\s*/g, ' ') || 'Update';
}

/** A branch-safe slug of `title`, never empty. */
export function slugOf(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug === '' ? 'update' : slug;
}

/** The first slug of `title` that `taken` does not hold: `slug`, `slug-2`, `slug-3`, ... */
export function uniqueBranch(title: string, taken: (branch: string) => boolean): string {
  const slug = slugOf(title);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? slug : `${slug}-${n}`;
    if (!taken(candidate)) {
      return candidate;
    }
  }
}

interface EvidenceEntry {
  criterion?: number;
  met?: boolean;
  evidence?: string;
}

/**
 * The PR body: the handoff summary and, per acceptance criterion, the evidence that it was met, every bead id stripped.
 * `criteria` is the bead's acceptance-criteria field; `evidence` the `ac_evidence` metadata (a JSON array or its text).
 */
export function prBody(args: { id: string; summary: string; criteria: string | undefined; evidence: unknown; keepIds?: boolean; metadata?: Record<string, unknown> }): string {
  if (args.metadata?.commit_body === 'none') {
    return ''; // bw-fhcx: the user chose at Ready to merge to send nothing
  }
  let entries: EvidenceEntry[] = [];
  try {
    const parsed = typeof args.evidence === 'string' ? JSON.parse(args.evidence) : args.evidence;
    entries = Array.isArray(parsed) ? (parsed as EvidenceEntry[]) : [];
  } catch {
    entries = [];
  }
  const criteria = criteriaOf(args.criteria);
  const lines: string[] = [];
  if (args.summary.trim() !== '') {
    lines.push(args.summary.trim(), '');
  }
  if (entries.length > 0) {
    lines.push('## Acceptance criteria', '');
    for (const e of entries) {
      const n = typeof e.criterion === 'number' ? e.criterion : 0;
      const text = (n >= 1 && criteria[n - 1] ? criteria[n - 1] : '').trim();
      lines.push(`- ${e.met === false ? '[ ]' : '[x]'} ${text}${text === '' ? '' : ': '}${(e.evidence ?? '').trim()}`);
    }
  }
  // bw-fhcx: Stealth strips every bead id; with Stealth off the ids stay, so a later developer can find the bead.
  return args.keepIds === true ? lines.join('\n') : stripBeadIds(lines.join('\n'), args.id);
}
