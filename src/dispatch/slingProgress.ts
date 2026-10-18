/**
 * Pending sling (bw-xuhh): the host-side broadcast from the command layer (which runs the sling) to whichever
 * webview surfaces (Dispatch panel, Planner, the sidebar strip) happen to be open -- each subscribes once in its
 * own constructor and relays an event as a `slingProgress`/`slingDone` postMessage, same as the existing nudges
 * (`showGraph`, `peek`, `reveal`). No `vscode` import: a plain in-process event, not a webview message itself.
 */

export type SlingProgressEvent = { kind: 'progress'; id: string; phase: string } | { kind: 'done'; id: string; ok: boolean; queued?: boolean; message?: string };

export interface SlingProgressSink {
  progress(id: string, phase: string): void;
  done(id: string, ok: boolean, info?: { queued?: boolean; message?: string }): void;
}

export class SlingProgressBroadcaster implements SlingProgressSink {
  private readonly listeners = new Set<(e: SlingProgressEvent) => void>();

  onEvent(fn: (e: SlingProgressEvent) => void): { dispose(): void } {
    this.listeners.add(fn);
    return { dispose: () => this.listeners.delete(fn) };
  }

  progress(id: string, phase: string): void {
    for (const fn of this.listeners) {
      fn({ kind: 'progress', id, phase });
    }
  }

  done(id: string, ok: boolean, info: { queued?: boolean; message?: string } = {}): void {
    for (const fn of this.listeners) {
      fn({ kind: 'done', id, ok, ...info });
    }
  }
}
