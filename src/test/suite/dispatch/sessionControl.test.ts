import { SessionRegistry, TerminalWindow } from '../../../dispatch/sessions';
import { sessionControlContract } from '../../contracts/sessionControl.contract';

/** A minimal terminal double: enough for `SessionRegistry` to drive, and for the world to inspect. */
class FakeTerminal {
  shown = 0;
  sent: string[] = [];
  disposed = 0;
  processId: PromiseLike<number | undefined> = Promise.resolve(undefined);
  constructor(readonly name: string) {}
  show() {
    this.shown++;
  }
  hide() {}
  sendText(t: string) {
    this.sent.push(t);
  }
  dispose() {
    this.disposed++;
  }
}

class FakeWindow implements TerminalWindow<FakeTerminal> {
  terminals: FakeTerminal[] = [];
  create(o: { name: string }) {
    const t = new FakeTerminal(o.name);
    this.terminals.push(t);
    return t;
  }
  onDidClose() {
    return { dispose() {} };
  }
  onDidEndCommand() {
    return { dispose() {} };
  }
}

// The real Lite implementation (SessionRegistry), driven the same way `sessions.test.ts` does: no
// real VS Code window, so this runs in the unit tier like the in-memory fake. No headless sessions:
// every Lite session is a terminal (bw-eptd.7).
sessionControlContract('Lite backend (SessionRegistry)', () => {
  const window = new FakeWindow();
  const registry = new SessionRegistry(window, () => '/repo');
  const terminalOf = (beadId: string) => window.terminals.find((t) => t.name === `bead ${beadId}`);

  return {
    sessions: registry,
    openAttachable: (id) => registry.open(id, 'claude x'),
    wasBroughtForward: (id) => (terminalOf(id)?.shown ?? 0) > 0,
    received: (id) => terminalOf(id)?.sent.slice(1) ?? [], // drop the launch command itself
    wasTornDown: (id) => (terminalOf(id)?.disposed ?? 0) > 0,
    dispose: () => {},
  };
});
