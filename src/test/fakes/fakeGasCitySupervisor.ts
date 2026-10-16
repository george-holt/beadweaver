import { GasCityFetch } from '../../backend/gasCityClient';

interface FakeInteraction {
  request_id: string;
  kind: 'approval' | 'question';
  prompt: string;
  options: { label: string }[];
}

interface FakeSession {
  id: string;
  activeBead?: string;
  pending?: FakeInteraction;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function problem(status: number, code: string, detail: string): Response {
  return json(status, { type: `urn:gascity:error:${code}`, title: code, status, detail, code });
}

/**
 * A stateful double for one Gas City supervisor's `/v0` session routes (bw-hs8.9), backing
 * `createGasCitySessionController` (gasCityWriter.ts) and the interaction round-trip in tests. The
 * routes it answers and their success bodies are the ones recorded live
 * (docs/spikes/gas-integration-surfaces.md section 5, run 2); `active_bead` on a session and a
 * populated `pending.interaction` were never observed live (that section's own "not exercised" /
 * "not recorded" notes) and are reconstructed from the documented shape -- see
 * `gasCityInteraction.ts`'s doc comment for exactly which. (`active_bead` itself was later found to
 * never appear on a real session at all -- bw-hs8.18 -- so `seedSession`'s `activeBead` param now
 * backs only this file's own reconstructed-shape tests, not any production code path.)
 */
export class FakeGasCitySupervisor {
  private readonly sessions = new Map<string, FakeSession>();
  private readonly sent = new Map<string, string[]>();
  private readonly responded = new Map<string, { request_id: string; action: string }[]>();
  private readonly stopped = new Set<string>();
  private readonly closed = new Set<string>();

  seedSession(id: string, activeBead?: string): void {
    this.sessions.set(id, { id, activeBead });
  }

  seedPending(sessionId: string, interaction: FakeInteraction): void {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`fake gas city supervisor: no session ${sessionId} to seed a pending interaction on`);
    }
    session.pending = interaction;
  }

  sentTo(sessionId: string): string[] {
    return this.sent.get(sessionId) ?? [];
  }

  respondedWith(sessionId: string): { request_id: string; action: string }[] {
    return this.responded.get(sessionId) ?? [];
  }

  wasStopped(sessionId: string): boolean {
    return this.stopped.has(sessionId);
  }

  /** `POST .../session/{id}/close` (bw-hs8.13's `createGasCitySessionController`; not in the run-2 fixture this file otherwise records from -- its 200 `{"status":"ok"}` shape is docs/spikes/gas-integration-surfaces.md:153). */
  wasClosed(sessionId: string): boolean {
    return this.closed.has(sessionId);
  }

  readonly fetch: GasCityFetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;

    if (method === 'GET' && /\/sessions$/.test(url)) {
      const items = [...this.sessions.values()].map((s) => ({ id: s.id, active_bead: s.activeBead }));
      return json(200, { items, total: items.length });
    }

    const stop = /\/session\/([^/]+)\/stop$/.exec(url);
    if (method === 'POST' && stop) {
      const id = stop[1];
      if (!this.sessions.has(id)) {
        return problem(404, 'not-found', `no such session ${id}`);
      }
      this.sessions.delete(id);
      this.stopped.add(id);
      return json(200, { status: 'ok', id });
    }

    const close = /\/session\/([^/]+)\/close$/.exec(url);
    if (method === 'POST' && close) {
      const id = close[1];
      if (!this.sessions.has(id)) {
        return problem(404, 'not-found', `no such session ${id}`);
      }
      this.sessions.delete(id);
      this.closed.add(id);
      return json(200, { status: 'ok' });
    }

    const messages = /\/session\/([^/]+)\/messages$/.exec(url);
    if (method === 'POST' && messages) {
      const id = messages[1];
      if (!this.sessions.has(id)) {
        return problem(404, 'not-found', `no such session ${id}`);
      }
      const text = body?.message;
      if (typeof text !== 'string') {
        return problem(422, 'validation-failed', 'expected required property message to be present');
      }
      this.sent.set(id, [...this.sentTo(id), text]);
      return json(202, { status: 'accepted', request_id: `req-fake-${id}`, event_cursor: '1' });
    }

    const pending = /\/session\/([^/]+)\/pending$/.exec(url);
    if (method === 'GET' && pending) {
      const session = this.sessions.get(pending[1]);
      return json(200, session?.pending ? { supported: true, interaction: session.pending } : { supported: true });
    }

    const respond = /\/session\/([^/]+)\/respond$/.exec(url);
    if (method === 'POST' && respond) {
      const id = respond[1];
      const session = this.sessions.get(id);
      if (!session?.pending) {
        return problem(409, 'session-conflict', 'no_pending: session has no pending interaction');
      }
      const action = body?.action;
      if (typeof action !== 'string') {
        return problem(422, 'validation-failed', 'expected required property action to be present');
      }
      this.responded.set(id, [...this.respondedWith(id), { request_id: String(body?.request_id ?? ''), action }]);
      session.pending = undefined;
      return json(200, { status: 'ok' });
    }

    throw new Error(`fake gas city supervisor: no route for ${method} ${url}`);
  };
}
