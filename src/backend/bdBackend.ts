import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { BackendError, Issue, IssueBackend } from './types';

/** cmd.exe's exit code for an unknown command. */
const WINDOWS_COMMAND_NOT_FOUND = 9009;

export type BdRunner = (args: string[], cwd: string) => Promise<{ stdout: string }>;

export class BdBackend implements IssueBackend {
  constructor(
    private readonly root: string,
    private readonly run: BdRunner,
  ) {}

  list(): Promise<Issue[]> {
    return this.query(['list', '--json']);
  }

  async show(id: string): Promise<Issue> {
    // The Windows runner goes through a shell (bd is an npm .cmd shim), so ids must be inert.
    if (!/^[A-Za-z0-9._-]+$/.test(id)) {
      throw new BackendError('command-failed', `Not a valid issue id: ${id}`);
    }
    const [issue] = await this.query(['show', id, '--json']);
    if (!issue) {
      throw new BackendError('command-failed', `bd returned no issue for ${id}`);
    }
    return issue;
  }

  ready(): Promise<Issue[]> {
    return this.query(['ready', '--json', '--exclude-type=epic,decision']);
  }

  /** bd exits 0 with `[]` outside a workspace, so the .beads check must come first. */
  private async query(args: string[]): Promise<Issue[]> {
    if (!fs.existsSync(path.join(this.root, '.beads'))) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    let stdout: string;
    try {
      ({ stdout } = await this.run(args, this.root));
    } catch (err) {
      const e = err as { code?: string | number; message: string; stderr?: string };
      if (e.code === 'ENOENT' || e.code === WINDOWS_COMMAND_NOT_FOUND) {
        throw new BackendError('bd-missing', 'The bd CLI was not found on PATH');
      }
      throw new BackendError('command-failed', `bd ${args.join(' ')} failed: ${e.stderr || e.message}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new BackendError('bad-output', `bd ${args[0]} did not emit JSON`);
    }
    if (!Array.isArray(parsed)) {
      throw new BackendError('bad-output', `bd ${args[0]} did not emit a JSON array`);
    }
    return (parsed as RawIssue[]).map(toIssue);
  }
}

/** Real runner: spawns bd (via the shell on Windows, where bd is a .cmd shim). Rejects with the execFile error (code, stderr). */
export const execBd: BdRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('bd', args, { cwd, maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr })) : resolve({ stdout }),
    );
  });

interface RawIssue {
  id: string;
  title: string;
  description?: string;
  acceptance_criteria?: string;
  notes?: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  parent?: string;
  created_at?: string;
  updated_at?: string;
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies?: { depends_on_id: string; type: string }[];
}

function toIssue(raw: RawIssue): Issue {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    acceptanceCriteria: raw.acceptance_criteria,
    notes: raw.notes,
    status: raw.status,
    priority: raw.priority,
    issueType: raw.issue_type,
    assignee: raw.assignee,
    parent: raw.parent,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    metadata: raw.metadata,
    labels: raw.labels,
    dependencies: (raw.dependencies ?? []).map((d) => ({ dependsOnId: d.depends_on_id, type: d.type })),
  };
}
