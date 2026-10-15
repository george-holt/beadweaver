import { AttachResult, MessageResult, SessionControl, SessionInfo, StopResult } from '../../backend/types';

interface LiveSession {
  attachable: boolean;
  sent: string[];
  focused: number;
}

/**
 * An in-memory `SessionControl` standing in for a backend's live sessions (bw-smgt.4): the shared
 * fake the session control contract (`contracts/sessionControl.contract.ts`) holds to the same
 * scenarios as the real Lite implementation (`SessionRegistry`,
 * `src/test/suite/dispatch/sessionControl.test.ts`).
 */
export class FakeSessionControl implements SessionControl {
  private readonly live = new Map<string, LiveSession>();
  private readonly tornDown = new Set<string>();

  /** Seeds a live session for `beadId`; `attachable` false models a headless/background session. */
  open(beadId: string, attachable: boolean): void {
    this.live.set(beadId, { attachable, sent: [], focused: 0 });
  }

  async list(): Promise<SessionInfo[]> {
    return [...this.live.entries()].map(([beadId, s]) => ({ beadId, attachable: s.attachable }));
  }

  async attach(beadId: string): Promise<AttachResult> {
    const session = this.live.get(beadId);
    if (!session) {
      return { attached: false, reason: 'no-session', message: `${beadId} has no live session to attach to` };
    }
    if (!session.attachable) {
      return { attached: false, reason: 'not-attachable', message: `${beadId}'s session has no terminal to bring to the front` };
    }
    session.focused += 1;
    return { attached: true };
  }

  async stop(beadId: string): Promise<StopResult> {
    if (!this.live.has(beadId)) {
      return { stopped: false, reason: 'no-session', message: `${beadId} has no live session to stop` };
    }
    this.live.delete(beadId);
    this.tornDown.add(beadId);
    return { stopped: true };
  }

  async message(beadId: string, text: string): Promise<MessageResult> {
    const session = this.live.get(beadId);
    if (!session) {
      return { sent: false, reason: 'no-session', message: `${beadId} has no live session to message` };
    }
    if (!session.attachable) {
      return { sent: false, reason: 'not-interactive', message: `${beadId}'s session has no terminal to type into` };
    }
    session.sent.push(text);
    return { sent: true };
  }

  focusedCount(beadId: string): number {
    return this.live.get(beadId)?.focused ?? 0;
  }

  sentTo(beadId: string): string[] {
    return this.live.get(beadId)?.sent ?? [];
  }

  wasTornDown(beadId: string): boolean {
    return this.tornDown.has(beadId);
  }
}
