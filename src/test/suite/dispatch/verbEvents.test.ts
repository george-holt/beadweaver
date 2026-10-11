import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { ActionsBackend, DispatchActions } from '../../../dispatch/actions';
import { BeadEvent } from '../../../dispatch/events';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { bead, NOW } from './model/fixture';

// bw-vayz.2: every human verb stamps exactly one `verb` event through the bw-vayz.1 writer; a refused verb stamps none.

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

class Backend implements ActionsBackend {
  constructor(public issue: Issue) {}
  async show() {
    return JSON.parse(JSON.stringify(this.issue)) as Issue;
  }
  async addLabel(_id: string, label: string) {
    this.issue.labels = [...(this.issue.labels ?? []), label];
  }
  async removeLabel(_id: string, label: string) {
    this.issue.labels = (this.issue.labels ?? []).filter((l) => l !== label);
  }
  async defer() {
    this.issue.status = 'deferred';
  }
  async close() {
    this.issue.status = 'closed';
  }
  async setMetadata(_id: string, key: string, value: string) {
    this.issue.metadata = { ...this.issue.metadata, [key]: value };
  }
  async unsetMetadata(_id: string, key: string) {
    delete this.issue.metadata?.[key];
  }
  async setPriority() {}
  async setStatus() {}
  async appendNotes(_id: string, text: string) {
    this.issue.notes = `${this.issue.notes ?? ''}${text}`;
  }
}

function rig(issue: Issue, opts: { live?: boolean; ended?: boolean; refuse?: boolean; cancel?: boolean } = {}) {
  const backend = new Backend(issue);
  const recorded: Array<[string, BeadEvent]> = [];
  const model = deriveDispatch(
    { issues: [issue], liveSessions: opts.live ? new Set([issue.id]) : new Set(), reconcileOffers: opts.ended ? new Set([issue.id]) : new Set(), now: NOW },
    PREFS,
  );
  const no = opts.refuse === true;
  const actions = new DispatchActions({
    launcher: {
      launch: async () => ({ launched: true }),
      relaunch: async () => (no ? { launched: false, reason: 'cap', message: 'no' } : { launched: true }),
      takeover: async () => (no ? { tookOver: false, reason: 'cap', message: 'no' } : { tookOver: true }),
      resume: async () => (no ? { resumed: false, reason: 'cap', message: 'no' } : { resumed: true }),
      connect: async () => (no ? { connected: false, reason: 'cap', message: 'no' } : { connected: true }),
      outputTarget: async () => ({ ok: true, session: 's', cwd: '/w' }),
    } as never,
    backend,
    ui: { chooseSetAside: async () => (opts.cancel ? undefined : { kind: 'later' }) },
    model: () => model,
    verify: async () => {},
    refresh: () => {},
    epicBaseline: () => new Map(),
    events: { record: async (id, event) => void recorded.push([id, event]) },
  });
  return { actions, recorded, model };
}

const held = (id: string, label: string, metadata: Record<string, unknown> = {}) =>
  bead(id, { status: 'in_progress', labels: [label], metadata });
const WT = { git_worktree_path: '/w/x', dispatch_sling: '2026-10-07T00:00:00Z' };

suite('human verbs stamp one verb event (bw-vayz.2)', () => {
  const verb = (name: string, prompted: boolean): BeadEvent => ({ kind: 'verb', name, prompted });

  test('answer', async () => {
    const { actions, recorded, model } = rig(held('bw-a', 'dispatch-needs-input'));
    assert.ok(model.needsYou.some((n) => n.id === 'bw-a'), 'fixture: needs-input is in Needs You');
    await actions.answer('bw-a', 'port 8080');
    assert.deepStrictEqual(recorded, [['bw-a', verb('answer', true)]]);
  });

  test('send back', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-needs-merge'));
    await actions.sendBack('bw-a', 'redo');
    assert.deepStrictEqual(recorded, [['bw-a', verb('send-back', true)]]);
  });

  test('merge', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-needs-merge'));
    await actions.merge('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('merge', true)]]);
  });

  test('merge with review is its own verb name', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-needs-merge'));
    await actions.merge('bw-a', { review: true });
    assert.deepStrictEqual(recorded, [['bw-a', verb('merge-review', true)]]);
  });

  test('relaunch', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-failed'));
    await actions.relaunch('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('relaunch', true)]]);
  });

  test('connect', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-running'), { live: true });
    await actions.connect('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('connect', false)]]);
  });

  test('take over', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-running'), { live: true });
    await actions.attach('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('take-over', false)]]);
  });

  test('hand back to system', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-human', WT));
    await actions.handBackToSystem('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('hand-back', false)]]);
  });

  test('set aside', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-failed'));
    await actions.setAside('bw-a');
    assert.deepStrictEqual(recorded, [['bw-a', verb('set-aside', true)]]);
  });

  test('verify now', async () => {
    const { actions, recorded } = rig(held('bw-a', 'dispatch-running', { git_worktree_path: '/w/x' }), { ended: true });
    await actions.verifyNow('bw-a');
    assert.strictEqual(recorded.length, 1);
    assert.strictEqual((recorded[0][1] as { name: string }).name, 'verify-now');
  });

  test('prompted is true for a bead in Needs You and false for one that is not', async () => {
    const inList = rig(held('bw-a', 'dispatch-failed'));
    const notInList = rig(held('bw-b', 'dispatch-running'), { live: true });
    assert.ok(inList.model.needsYou.some((n) => n.id === 'bw-a'));
    assert.ok(!notInList.model.needsYou.some((n) => n.id === 'bw-b'));
    await inList.actions.relaunch('bw-a');
    await notInList.actions.relaunch('bw-b');
    assert.strictEqual((inList.recorded[0][1] as { prompted: boolean }).prompted, true);
    assert.strictEqual((notInList.recorded[0][1] as { prompted: boolean }).prompted, false);
  });

  test('a refused verb writes no event', async () => {
    const launcherRefusals = rig(held('bw-a', 'dispatch-failed'), { refuse: true });
    await launcherRefusals.actions.answer('bw-a', 'x');
    await launcherRefusals.actions.sendBack('bw-a', 'x');
    await launcherRefusals.actions.relaunch('bw-a');
    await launcherRefusals.actions.connect('bw-a');
    await launcherRefusals.actions.attach('bw-a');
    const notReady = rig(held('bw-b', 'dispatch-running'));
    await notReady.actions.merge('bw-b');
    await notReady.actions.handBackToSystem('bw-b');
    await notReady.actions.verifyNow('bw-b');
    const noLabel = rig(bead('bw-c'));
    await noLabel.actions.setAside('bw-c');
    const cancelled = rig(held('bw-d', 'dispatch-failed'), { cancel: true });
    await cancelled.actions.setAside('bw-d');
    assert.deepStrictEqual([launcherRefusals.recorded, notReady.recorded, noLabel.recorded, cancelled.recorded], [[], [], [], []]);
  });
});
