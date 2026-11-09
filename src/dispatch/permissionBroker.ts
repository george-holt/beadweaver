/**
 * The extension-host end of a dispatched session's permission asks (bw-qjxw.1; docs/design/conventions.md#permissions-bw-napf).
 * scripts/dispatch/permission-server.js connects to the session's pipe once per ask and writes one JSON line
 * `{tool_name, input, tool_use_id}`; the broker holds it as a pending ask until `answer` writes the decision back.
 * The pipe is per `dispatch_session`, so after a window reload `reconcile` re-listens from bead metadata alone and the
 * server's retry delivers the same ask again. No `vscode` import.
 */

import * as net from 'net';
import { Interaction, InteractionResponse, Issue } from '../backend/types';
import { LABEL_RETRYING, LABEL_RUNNING, META_DISPATCH_SESSION } from './conventions';
import { SESSION_ID } from './retry';

export interface AskSession {
  beadId: string;
  sessionId: string;
}

export interface PendingAsk extends AskSession {
  /** Claude Code's id for the tool call; the key an answer names. */
  toolUseId: string;
  toolName: string;
  input: Record<string, unknown>;
}

export type AskDecision =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: 'deny'; message: string };

interface Listener extends AskSession {
  server: net.Server;
  /** reconcile has seen this session live; a later reconcile without it stops the listener. */
  seenLive: boolean;
}

interface Held extends PendingAsk {
  socket: net.Socket;
}

export class PermissionBroker {
  private readonly listeners = new Map<string, Listener>();
  private readonly held = new Map<string, Held>();
  private readonly changed = new Set<() => void>();
  private anonymous = 0;

  constructor(private readonly pipeFor: (sessionId: string) => string) {}

  /** Called whenever the set of pending asks changes. Returns an unsubscribe. */
  onDidChange(cb: () => void): () => void {
    this.changed.add(cb);
    return () => this.changed.delete(cb);
  }

  pending(): PendingAsk[] {
    return [...this.held.values()].map(({ socket: _socket, ...ask }) => ask);
  }

  listening(): AskSession[] {
    return [...this.listeners.values()].map(({ beadId, sessionId }) => ({ beadId, sessionId }));
  }

  /** Listen on the session's pipe (before its process starts). A bead's earlier session pipe is closed. Never rejects: a pipe another window holds is left to it. */
  async listen(beadId: string, sessionId: string): Promise<void> {
    const existing = this.listeners.get(beadId);
    if (existing?.sessionId === sessionId) {
      return;
    }
    if (existing) {
      this.close(beadId);
    }
    const server = net.createServer((socket) => this.accept(beadId, sessionId, socket));
    const entry: Listener = { beadId, sessionId, server, seenLive: false };
    this.listeners.set(beadId, entry);
    await new Promise<void>((resolve) => {
      server.once('error', () => {
        if (this.listeners.get(beadId) === entry) {
          this.listeners.delete(beadId);
        }
        resolve();
      });
      server.listen(this.pipeFor(sessionId), () => resolve());
    });
  }

  /**
   * The dispatched sessions that may be running now (from bead labels and `dispatch_session`). Listens for each; stops
   * listening for a bead that was seen here before and is gone now. A just-launched session not yet seen is kept.
   */
  async reconcile(live: AskSession[]): Promise<void> {
    const ids = new Set(live.map((s) => s.beadId));
    for (const entry of [...this.listeners.values()]) {
      if (entry.seenLive && !ids.has(entry.beadId)) {
        this.close(entry.beadId);
      }
    }
    await Promise.all(live.map((s) => this.listen(s.beadId, s.sessionId)));
    for (const s of live) {
      const entry = this.listeners.get(s.beadId);
      if (entry) {
        entry.seenLive = true;
      }
    }
  }

  /** Write the decision to the asking session. False when that ask is no longer pending (answered, or the session went away). */
  answer(beadId: string, toolUseId: string, decision: AskDecision): boolean {
    const key = askKey(beadId, toolUseId);
    const ask = this.held.get(key);
    if (!ask || ask.socket.destroyed) {
      return false;
    }
    this.held.delete(key);
    ask.socket.end(JSON.stringify(decision) + '\n');
    this.fire();
    return true;
  }

  /** Stop listening for the bead and drop its pending asks (its session has ended). */
  close(beadId: string): void {
    const entry = this.listeners.get(beadId);
    this.listeners.delete(beadId);
    entry?.server.close();
    let dropped = false;
    for (const [key, ask] of this.held) {
      if (ask.beadId === beadId) {
        this.held.delete(key);
        ask.socket.destroy();
        dropped = true;
      }
    }
    if (dropped) {
      this.fire();
    }
  }

  dispose(): void {
    for (const beadId of [...this.listeners.keys()]) {
      this.close(beadId);
    }
    this.changed.clear();
  }

  private accept(beadId: string, sessionId: string, socket: net.Socket): void {
    let buf = '';
    let key: string | undefined;
    socket.on('data', (d) => {
      if (key !== undefined) {
        return;
      }
      buf += d.toString();
      const i = buf.indexOf('\n');
      if (i < 0) {
        return;
      }
      const ask = parseAsk(buf.slice(0, i));
      if (!ask) {
        socket.destroy();
        return;
      }
      const toolUseId = ask.tool_use_id ?? `ask-${++this.anonymous}`;
      key = askKey(beadId, toolUseId);
      // The same ask re-sent (the server retried) replaces the earlier connection.
      this.held.get(key)?.socket.destroy();
      this.held.set(key, { beadId, sessionId, toolUseId, toolName: ask.tool_name, input: ask.input, socket });
      this.fire();
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      if (key !== undefined && this.held.get(key)?.socket === socket) {
        this.held.delete(key);
        this.fire();
      }
    });
  }

  private fire(): void {
    for (const cb of [...this.changed]) {
      cb();
    }
  }
}

function askKey(beadId: string, toolUseId: string): string {
  return `${beadId}\0${toolUseId}`;
}

function parseAsk(line: string): { tool_name: string; input: Record<string, unknown>; tool_use_id?: string } | undefined {
  try {
    const v = JSON.parse(line) as { tool_name?: unknown; input?: unknown; tool_use_id?: unknown };
    if (typeof v.tool_name !== 'string' || typeof v.input !== 'object' || v.input === null) {
      return undefined;
    }
    return { tool_name: v.tool_name, input: v.input as Record<string, unknown>, tool_use_id: typeof v.tool_use_id === 'string' ? v.tool_use_id : undefined };
  } catch {
    return undefined;
  }
}

/** The beads whose dispatched session may be running and asking: running or retrying, with a recorded session id. */
export function liveAskSessions(issues: Issue[]): AskSession[] {
  return issues
    .filter((b) => b.status !== 'closed' && (b.labels ?? []).some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING))
    .map((b) => ({ beadId: b.id, sessionId: String(b.metadata?.[META_DISPATCH_SESSION] ?? '').trim() }))
    .filter((s) => SESSION_ID.test(s.sessionId));
}

/** The ask's command, else its file, else its input, cut to 200 chars. */
function askWhat(ask: PendingAsk): string {
  const { command, file_path: file } = ask.input;
  const what = typeof command === 'string' ? command : typeof file === 'string' ? file : JSON.stringify(ask.input);
  return what.length > 200 ? `${what.slice(0, 199)}…` : what;
}

/** What the session wants to do, in one line: the tool and its command, else its file, else its input. */
export function describeAsk(ask: PendingAsk): string {
  return `${ask.toolName}: ${askWhat(ask)}`;
}

/** An `AskUserQuestion` ask's first question and its option labels, or undefined when the input is not that shape. */
function firstQuestion(input: Record<string, unknown>): { question: string; options: string[] } | undefined {
  const qs = input.questions;
  if (!Array.isArray(qs) || qs.length === 0) {
    return undefined;
  }
  const q = qs[0] as Record<string, unknown>;
  if (typeof q.question !== 'string') {
    return undefined;
  }
  const options = Array.isArray(q.options)
    ? (q.options as Array<Record<string, unknown>>).filter((o) => typeof o?.label === 'string').map((o) => o.label as string)
    : [];
  return { question: q.question, options };
}

/**
 * Maps a pending ask to Gas City's interaction shape (bw-smgt.3): an `AskUserQuestion` ask is a `question`,
 * named by its first question and that question's own options; everything else is an `approval`, named by its
 * command or file, with a plain Allow/Deny. The detailed multi-question form (askPrompt.ts) still answers from
 * the ask's own tool input; this is the uniform shape Needs You renders both kinds from.
 */
export function toInteraction(ask: PendingAsk): Interaction {
  const session = { beadId: ask.beadId, sessionId: ask.sessionId };
  const question = firstQuestion(ask.input);
  if (question) {
    return { requestId: ask.toolUseId, session, kind: 'question', prompt: question.question, options: question.options.map((label) => ({ label })) };
  }
  return { requestId: ask.toolUseId, session, kind: 'approval', prompt: askWhat(ask), options: [{ label: 'Allow' }, { label: 'Deny' }] };
}

/**
 * Turns a response to an interaction back into a decision for `answer` — the generic round trip a plain answer
 * uses. Deny, or an option that is not offered, is a denial; allow carries the chosen option back as the
 * question's answer (keyed the same way the detailed form's `answersFrom` keys it) or, for an approval, the
 * ask's own input unchanged.
 */
export function fromInteractionResponse(ask: PendingAsk, response: InteractionResponse): AskDecision {
  const interaction = toInteraction(ask);
  const picked = interaction.options.find((o) => o.label === response.action);
  if (!picked || picked.label === 'Deny') {
    return denial(ask, 'denied');
  }
  return interaction.kind === 'question'
    ? { behavior: 'allow', updatedInput: { ...ask.input, answers: { [interaction.prompt]: picked.label } } }
    : { behavior: 'allow', updatedInput: ask.input };
}

/** The answer to a refused ask: the model quotes it in its needs-input handoff instead of trying another way. */
export function denial(ask: PendingAsk, how: 'denied' | 'dismissed'): AskDecision {
  return { behavior: 'deny', message: `The human ${how} ${describeAsk(ask)}. The agent does not retry it; if it cannot continue without it, it hands off needs-input naming it.` };
}
