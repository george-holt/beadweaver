/**
 * Read-only view of a dispatched session's output (bw-eekp): the transcript Claude Code already writes to
 * `<config dir>/projects/<encoded worktree path>/<session>.jsonl`, rendered as one line per event. Pure; no `vscode` import.
 */

import * as os from 'os';
import * as path from 'path';

/** No activity for this many minutes appends a "no activity" line. */
export const QUIET_MINUTES = 5;
const MAX_FIELD = 160;

/** Claude Code's config directory: `CLAUDE_CONFIG_DIR`, else `~/.claude` (to be replaced by the bw-ddda resolver when it lands). */
export function claudeConfigDir(): string {
  const set = process.env.CLAUDE_CONFIG_DIR;
  return set && set !== '' ? set : path.join(os.homedir(), '.claude');
}

/** Claude Code names a project directory after the working directory with every non-alphanumeric character as `-`. */
export function transcriptPath(configDir: string, worktree: string, session: string): string {
  return path.join(configDir, 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'), `${session}.jsonl`);
}

interface Block {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}
interface Row {
  type?: string;
  timestamp?: string;
  message?: { content?: string | Block[] };
}

/** The transcript as lines: assistant text, one line per tool call (`→ waiting on <tool>` until its result arrives), and `no activity for N min` when quiet. */
export function renderTranscript(text: string, now: Date, quietMinutes: number = QUIET_MINUTES): string[] {
  const rows: Row[] = [];
  for (const raw of text.split('\n')) {
    try {
      rows.push(JSON.parse(raw) as Row);
    } catch {
      // blank, or a last line still being written
    }
  }
  const results = new Map<string, Block>();
  for (const r of rows) {
    for (const b of blocksOf(r)) {
      if (b.type === 'tool_result' && b.tool_use_id !== undefined) {
        results.set(b.tool_use_id, b);
      }
    }
  }
  const lines: string[] = [];
  let last: Date | undefined;
  for (const r of rows) {
    const when = r.timestamp === undefined ? undefined : new Date(r.timestamp);
    if (when === undefined || Number.isNaN(when.getTime())) {
      continue;
    }
    if (r.type === 'assistant' || r.type === 'user') {
      last = last === undefined || when > last ? when : last;
    }
    if (r.type !== 'assistant') {
      continue;
    }
    for (const b of blocksOf(r)) {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') {
        lines.push(`${clock(when)}  ${short(b.text)}`);
      } else if (b.type === 'tool_use') {
        const name = b.name ?? 'tool';
        const result = b.id === undefined ? undefined : results.get(b.id);
        const outcome = result === undefined ? `waiting on ${name}` : `${result.is_error ? 'error: ' : ''}${short(resultText(result.content))}`;
        lines.push(`${clock(when)}  ${name}  ${short(describe(b.input))}  → ${outcome}`);
      }
    }
  }
  if (last !== undefined) {
    const quiet = Math.floor((now.getTime() - last.getTime()) / 60000);
    if (quiet >= quietMinutes) {
      lines.push(`no activity for ${quiet} min`);
    }
  }
  return lines;
}

function blocksOf(r: Row): Block[] {
  const c = r.message?.content;
  return Array.isArray(c) ? c : [];
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** What the tool was asked to do: its command, file or pattern, else its first string argument. */
export function describe(input: Record<string, unknown> | undefined): string {
  if (input === undefined) {
    return '';
  }
  for (const key of ['command', 'file_path', 'pattern', 'path', 'url', 'description', 'prompt']) {
    if (typeof input[key] === 'string') {
      return input[key] as string;
    }
  }
  return Object.values(input).find((v): v is string => typeof v === 'string') ?? '';
}

function resultText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((c) => (typeof (c as Block)?.text === 'string' ? (c as Block).text : '')).join(' ');
  }
  return '';
}

/** First non-empty line, cut to a short length. */
function short(s: string): string {
  const first = s.split('\n').find((l) => l.trim() !== '') ?? '';
  const t = first.trim();
  return t.length > MAX_FIELD ? `${t.slice(0, MAX_FIELD)}…` : t;
}
