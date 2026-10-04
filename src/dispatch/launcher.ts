/**
 * Launch and takeover (docs/design/conventions.md#lifecycle): the only code that sets
 * `dispatch-running` / `dispatch-human`. No `vscode` import — the terminal side is a port
 * (SessionTerminals), implemented in extension.ts.
 *
 * Launches are serialized in this process, and eligibility and the cap are re-read from bd inside
 * that critical section, immediately before the label write: the label *is* the held state the
 * next check sees, so a second launch queued behind the first sees it and is refused. Limit: the
 * guard is per extension host; two VS Code windows on one repo can still race between the read and
 * the write (bd has no compare-and-set on labels).
 */

import { BackendError, Issue, IssueBackend } from '../backend/types';
import { isDispatchLabel, LABEL_HUMAN, LABEL_RUNNING } from './conventions';
import { checkEligibility } from './eligibility';

export type LauncherBackend = Pick<IssueBackend, 'ready' | 'list' | 'show' | 'addLabel' | 'removeLabel'>;

/** The terminal side. `open` may throw; `focus` returns false when no live session terminal exists for the bead. */
export interface SessionTerminals {
  open(beadId: string, command: string): void;
  focus(beadId: string): boolean;
}

export type LaunchRefusal = 'not-ready' | 'ineligible' | 'cap';
export type TakeoverRefusal = 'not-dispatched' | 'no-terminal';

export type LaunchResult = { launched: true } | { launched: false; reason: LaunchRefusal; message: string };
export type TakeoverResult = { tookOver: true } | { tookOver: false; reason: TakeoverRefusal; message: string };

/** The id goes into a shell command line, so it must be inert (and not read as a flag). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function safeId(id: string): string {
  if (!SAFE_ID.test(id)) {
    throw new BackendError('command-failed', `Not a valid issue id: ${id}`);
  }
  return id;
}

export class Launcher {
  private tail: Promise<unknown> = Promise.resolve();

  /** @param maxSessions read at each launch, so a settings change applies without a restart */
  constructor(
    private readonly backend: LauncherBackend,
    private readonly terminals: SessionTerminals,
    private readonly maxSessions: () => number,
  ) {}

  async launch(id: string): Promise<LaunchResult> {
    safeId(id);
    return this.serialized(() => this.doLaunch(id));
  }

  async takeover(id: string): Promise<TakeoverResult> {
    safeId(id);
    return this.serialized(() => this.doTakeover(id));
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async doLaunch(id: string): Promise<LaunchResult> {
    const [ready, all] = await Promise.all([this.backend.ready(), this.backend.list()]);
    const held = all.filter(isHeld);

    const target = ready.find((b) => b.id === id);
    if (!target) {
      return refuse('not-ready', `${id} is not ready (not open, blocked, or unknown)`);
    }
    const { ineligible } = checkEligibility([target], held);
    if (ineligible.length > 0) {
      return refuse('ineligible', `${id} is not eligible: ${ineligible[0].reasons.map((r) => r.message).join('; ')}`);
    }
    const max = this.maxSessions();
    const running = held.filter((b) => b.labels?.includes(LABEL_RUNNING)).length;
    if (running >= max) {
      return refuse('cap', `${running} of ${max} sessions already running (beadweaver.lite.maxSessions)`);
    }

    await this.backend.addLabel(id, LABEL_RUNNING);
    try {
      this.terminals.open(id, `claude "/dispatch ${id}"`);
    } catch (err) {
      // No session exists, so the bead must not stay held as running.
      await this.backend.removeLabel(id, LABEL_RUNNING);
      throw err;
    }
    return { launched: true };
  }

  private async doTakeover(id: string): Promise<TakeoverResult> {
    const issue = await this.backend.show(id);
    const labels = (issue.labels ?? []).filter(isDispatchLabel);
    if (labels.length === 0) {
      return { tookOver: false, reason: 'not-dispatched', message: `${id} carries no dispatch-* label` };
    }
    if (!this.terminals.focus(id)) {
      return { tookOver: false, reason: 'no-terminal', message: `no session terminal is open for ${id}` };
    }
    if (labels.includes(LABEL_HUMAN)) {
      return { tookOver: true };
    }
    // Add before removing: a bead is never briefly without a dispatch label while a session lives.
    await this.backend.addLabel(id, LABEL_HUMAN);
    for (const label of labels) {
      await this.backend.removeLabel(id, label);
    }
    return { tookOver: true };
  }
}

function isHeld(b: Issue): boolean {
  return b.status !== 'closed' && (b.labels ?? []).some(isDispatchLabel);
}

function refuse(reason: LaunchRefusal, message: string): LaunchResult {
  return { launched: false, reason, message };
}
