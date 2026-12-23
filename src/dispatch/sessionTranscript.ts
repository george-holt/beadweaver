/**
 * Read-only view of a dispatched session's output (bw-eekp): the transcript Claude Code already writes to
 * `<config dir>/projects/<encoded worktree path>/<session>.jsonl`, rendered as one line per event. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
import { confinedBeside } from './claudeConfigDir';

export { claudeConfigDir } from './claudeConfigDir';

/** No activity for this many minutes appends a "no activity" line. */
export const QUIET_MINUTES = 5;
const MAX_FIELD = 160;

/** Claude Code names a project directory after the working directory with every non-alphanumeric character as `-`. */
const projectDir = (configDir: string, worktree: string): string => path.join(configDir, 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'));

/** Every folder that can hold the worktree's transcripts: the user's config folder, then the confined sessions' (bw-dhns.6). */
export function projectDirs(configDir: string, worktree: string): string[] {
  const other = confinedBeside(configDir);
  return [projectDir(configDir, worktree), ...(other === undefined ? [] : [projectDir(other, worktree)])];
}

/** The session's transcript: in the config folder that holds it, else where the user's own would be. */
export function transcriptPath(configDir: string, worktree: string, session: string): string {
  const [own, other] = projectDirs(configDir, worktree).map((dir) => path.join(dir, `${session}.jsonl`));
  return other !== undefined && !fs.existsSync(own) && fs.existsSync(other) ? other : own;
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
  return renderWithTurns(text, now, quietMinutes).lines;
}

/**
 * The 0-based index of the first rendered line at or after the transcript's `turn`-th turn (1-based; a turn is an
 * assistant or user row with a parseable timestamp, the rule `/explain-cost`'s turn ranges are counted by,
 * kit/hooks/lib/explain-cost.js `countTurns`); the last line when no line comes that late (bw-uzkw.4).
 */
export function lineOfTurn(text: string, turn: number, now: Date): number {
  const { lines, turns } = renderWithTurns(text, now, QUIET_MINUTES);
  const i = turns.findIndex((t) => t >= turn);
  return i === -1 ? Math.max(lines.length - 1, 0) : i;
}

/** {@link renderTranscript}'s lines, each with the turn its row belongs to (`turns[i]` for `lines[i]`; the quiet notice has none). */
function renderWithTurns(text: string, now: Date, quietMinutes: number): { lines: string[]; turns: number[] } {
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
  const turns: number[] = [];
  let last: Date | undefined;
  let turn = 0;
  for (const r of rows) {
    const when = r.timestamp === undefined ? undefined : new Date(r.timestamp);
    if (when === undefined || Number.isNaN(when.getTime())) {
      continue;
    }
    if (r.type === 'assistant' || r.type === 'user') {
      last = last === undefined || when > last ? when : last;
      turn++;
    }
    if (r.type !== 'assistant') {
      continue;
    }
    for (const b of blocksOf(r)) {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') {
        lines.push(`${clock(when)}  ${short(b.text)}`);
        turns.push(turn);
      } else if (b.type === 'tool_use') {
        const name = b.name ?? 'tool';
        const result = b.id === undefined ? undefined : results.get(b.id);
        const outcome = result === undefined ? `waiting on ${name}` : `${result.is_error ? 'error: ' : ''}${short(resultText(result.content))}`;
        lines.push(`${clock(when)}  ${name}  ${short(describe(b.input))}  → ${outcome}`);
        turns.push(turn);
      }
    }
  }
  if (last !== undefined) {
    const quiet = Math.floor((now.getTime() - last.getTime()) / 60000);
    if (quiet >= quietMinutes) {
      lines.push(`no activity for ${quiet} min`);
    }
  }
  return { lines, turns };
}

/** The text of the transcript's last assistant row that has any (bw-cbqz.4): what the session last said, untruncated; undefined when it said nothing. */
export function lastAssistantText(text: string): string | undefined {
  let last: string | undefined;
  for (const raw of text.split('\n')) {
    let r: Row;
    try {
      r = JSON.parse(raw) as Row;
    } catch {
      continue;
    }
    if (r.type !== 'assistant') {
      continue;
    }
    const said = blocksOf(r)
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => (b.text as string).trim())
      .filter((t) => t !== '')
      .join('\n');
    if (said !== '') {
      last = said;
    }
  }
  return last;
}

/**
 * Whether the turn the transcript ends on was put to the human (bw-tagp): the last user-or-assistant row is an assistant
 * row (text, or a tool call such as AskUserQuestion or a permission prompt still unanswered). A last row that is the
 * user's (a tool result, a prompt) means the model never replied: the turn died mid-request, and a session sitting idle
 * at its prompt reads `waiting` exactly as one that asked. Undefined when the transcript has no such row.
 */
export function endsOnAssistantTurn(text: string): boolean | undefined {
  let last: boolean | undefined;
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') {
      continue;
    }
    let r: Row;
    try {
      r = JSON.parse(raw) as Row;
    } catch {
      continue;
    }
    if (r.type === 'assistant') {
      last = true;
    } else if (r.type === 'user') {
      last = false;
    }
  }
  return last;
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
