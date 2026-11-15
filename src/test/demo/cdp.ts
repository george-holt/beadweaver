/**
 * One shared DevTools-protocol helper (bw-uhav): target listing, a call, and a persistent session per target.
 * New code uses this; the older demos each carry their own copy and are left as they are.
 *
 * Runs in plain Node >= 22 (the review window's outer process) and in the extension host: both have a global
 * `WebSocket`.
 */

export interface Target {
  id: string;
  type: string;
  url: string;
  title?: string;
  webSocketDebuggerUrl?: string;
}

type WS = {
  onopen: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  onclose: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  send(data: string): void;
  close(): void;
};

export async function targets(port: number): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
}

export type Listener = (params: any) => void;

/** One open DevTools socket to one target; `call` is request/response, `on` subscribes to events. */
export class Session {
  private next = 1;
  private readonly pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private readonly listeners = new Map<string, Listener[]>();
  closed = false;

  private constructor(private readonly ws: WS, readonly target: Target) {
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (p) {
          m.error ? p.reject(new Error(`${m.error.message}`)) : p.resolve(m.result);
        }
      } else if (m.method) {
        for (const l of this.listeners.get(m.method) ?? []) {
          l(m.params);
        }
      }
    };
    ws.onclose = () => {
      this.closed = true;
      for (const p of this.pending.values()) {
        p.reject(new Error('DevTools socket closed'));
      }
      this.pending.clear();
    };
  }

  static open(target: Target): Promise<Session> {
    if (!target.webSocketDebuggerUrl) {
      return Promise.reject(new Error(`target ${target.url} has no debugger url`));
    }
    const Ctor = (globalThis as unknown as { WebSocket: new (url: string) => WS }).WebSocket;
    const ws = new Ctor(target.webSocketDebuggerUrl);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`DevTools socket to ${target.type} ${target.url.slice(0, 80)} did not open in 10 s`)), 10000);
      ws.onerror = () => { clearTimeout(timer); reject(new Error('DevTools socket failed')); };
      ws.onopen = () => { clearTimeout(timer); resolve(new Session(ws, target)); };
    });
  }

  /** One request; rejects naming the method and target if the target does not answer within `timeoutMs`. */
  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000): Promise<any> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} on ${this.target.type} ${this.target.url.slice(0, 80)} got no answer in ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  /** Evaluates `expression` in the target and returns its value (throws on a page exception). */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const r = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error(`page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    }
    return r.result.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

/** Keeps one Session per target id, opened on first use; `refresh` also reaps sessions whose target went away. */
export class Cdp {
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, Promise<Session>>();

  constructor(
    readonly port: number,
    private readonly onOpen?: (s: Session) => void | Promise<void>,
    private readonly onError?: (t: Target, e: Error) => void,
  ) {}

  /** Opens a session for every page/iframe target not yet seen (calling `onOpen` for each) and drops the gone ones. */
  async refresh(): Promise<Session[]> {
    const live = (await targets(this.port)).filter((t) => t.webSocketDebuggerUrl);
    const ids = new Set(live.map((t) => t.id));
    for (const [id, s] of this.sessions) {
      if (!ids.has(id) || s.closed) {
        s.close();
        this.sessions.delete(id);
      }
    }
    await Promise.all(
      live.map(async (t) => {
        if (this.sessions.has(t.id)) {
          return;
        }
        let p = this.opening.get(t.id);
        if (!p) {
          p = Session.open(t).then(async (s) => {
            try {
              await this.onOpen?.(s);
            } catch (e) {
              s.close();
              throw e;
            }
            this.sessions.set(t.id, s);
            return s;
          });
          this.opening.set(t.id, p);
        }
        try {
          await p;
        } catch (e) {
          // A target that vanished between the listing and the connect: the next refresh drops it. Reported, not hidden.
          this.onError?.(t, e as Error);
        } finally {
          this.opening.delete(t.id);
        }
      }),
    );
    return [...this.sessions.values()];
  }

  /** The workbench page's session. */
  async workbench(): Promise<Session> {
    const all = await this.refresh();
    const s = all.find((x) => x.target.type === 'page' && /workbench/.test(x.target.url));
    if (!s) {
      throw new Error('no workbench page on the debugging port');
    }
    return s;
  }

  /** Every webview content target (their urls carry `vscode-webview`). */
  async webviews(): Promise<Session[]> {
    return (await this.refresh()).filter((x) => x.target.type !== 'page' || /vscode-webview/.test(x.target.url)).filter((x) => /vscode-webview/.test(x.target.url));
  }

  close(): void {
    for (const s of this.sessions.values()) {
      s.close();
    }
    this.sessions.clear();
  }
}
