import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { VerifyWorkspace, verifyBead } from '../../../dispatch/verify';
import { activeBeadsNeedsYouRows } from '../../../views/needsYouModel';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { bead, NOW } from './model/fixture';

/**
 * bw-mnwm: a dispatched bead that needs no change hands off `no-change` with its reason. Verify takes it out of Running to
 * Waiting on the user without running or sending back anything, Needs You shows the reason, and one verb closes the bead.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const REASON = 'Already fixed on main by 87384e80e';

const handedOff = (over: Partial<Issue> = {}): Issue =>
  bead('bw-nc', {
    status: 'in_progress',
    labels: ['dispatch-verifying'],
    acceptanceCriteria: 'The crash no longer happens',
    metadata: {
      outcome: 'no-change',
      summary: REASON,
      handoff: 'Ran the repro on main: it passes.',
      tests_touched: '[]',
      ac_evidence: '[]',
      git_branch: 'bead/bw-nc',
      git_worktree_path: 'z:/wt/bw-nc',
    },
    ...over,
  });

class Backend extends FakeIssueBackend {
  issues(): Issue[] {
    return this.snapshot();
  }
}

/** A workspace nothing may be run in. */
const untouched = new Proxy({} as VerifyWorkspace, {
  get: (_t, key) => {
    if (key === 'then' || key === 'dispose' || key === 'logPath') {
      return undefined;
    }
    throw new Error(`a no-change handoff must not use the workspace (${String(key)})`);
  },
});

async function verified(): Promise<{ backend: Backend; sentBack: number }> {
  const backend = new Backend();
  backend.seed(handedOff());
  let sentBack = 0;
  await verifyBead('bw-nc', backend, untouched, {
    commands: ['npm test'],
    sendBack: async () => {
      sentBack++;
      return true;
    },
  });
  return { backend, sentBack };
}

const modelOf = (backend: Backend, live: string[] = []) => deriveDispatch({ issues: backend.issues(), liveSessions: new Set(live), now: NOW }, PREFS);

function actionsFor(backend: Backend, over: { branchUnmerged?: boolean; stopped?: string[] } = {}): DispatchActions {
  return new DispatchActions({
    launcher: {} as never,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => modelOf(backend),
    verify: async () => undefined,
    refresh: () => undefined,
    epicBaseline: () => new Map(),
    branchUnmerged: async () => over.branchUnmerged ?? false,
    closeSession: async (id) => over.stopped?.push(id),
  });
}

suite('a bead that needs no change (bw-mnwm)', () => {
  test('AC2: verify moves it from Running to Waiting on the user, reason no-change, with nothing run or sent back', async () => {
    const { backend, sentBack } = await verified();
    const after = await backend.show('bw-nc');
    assert.deepStrictEqual(after.labels, ['dispatch-waiting']);
    assert.strictEqual(after.metadata?.waiting_reason, 'no-change');
    assert.strictEqual(after.metadata?.failure_reason, undefined, 'a finding, not a failure');
    assert.strictEqual(sentBack, 0);
    assert.strictEqual(after.status, 'in_progress', 'only the user closes it');
  });

  test('AC2: Needs You lists it as No change needed with the session’s reason, also while its session is still live', async () => {
    const { backend } = await verified();
    for (const live of [[], ['bw-nc']]) {
      const model = modelOf(backend, live);
      assert.deepStrictEqual(model.needsYou.filter((n) => n.id === 'bw-nc'), [{ id: 'bw-nc', kind: 'no-change' }]);
      const row = activeBeadsNeedsYouRows(model).find((r) => r.id === 'bw-nc');
      assert.ok(row);
      assert.ok((row.description as string).includes(REASON), `the reason is on the row: ${row.description}`);
      assert.ok((row.tooltip as string).includes(REASON));
      assert.match(`${row.description}`, /No change needed/);
      assert.strictEqual(row.contextValue, 'needsyou.no-change');
    }
  });

  test('AC3: Close (No Change) closes it with the reason, drops the dispatch label and ends the session', async () => {
    const { backend } = await verified();
    const stopped: string[] = [];
    const r = await actionsFor(backend, { stopped }).closeNoChange('bw-nc');
    assert.deepStrictEqual(r, { closed: true });
    const after = await backend.show('bw-nc');
    assert.strictEqual(after.status, 'closed');
    assert.deepStrictEqual(after.labels, []);
    assert.strictEqual(after.metadata?.waiting_reason, undefined);
    assert.ok(after.notes?.includes(REASON), 'the fake keeps the close reason in notes');
    assert.deepStrictEqual(stopped, ['bw-nc']);
    assert.deepStrictEqual(modelOf(backend).needsYou.filter((n) => n.id === 'bw-nc'), []);
  });

  test('AC3: it refuses a bead that is not a no-change one, or whose branch has gained unmerged commits', async () => {
    const { backend } = await verified();
    const gained = await actionsFor(backend, { branchUnmerged: true }).closeNoChange('bw-nc');
    assert.strictEqual(gained.closed === false && gained.reason, 'has-commits');
    assert.strictEqual((await backend.show('bw-nc')).status, 'in_progress');

    await backend.setMetadata('bw-nc', 'waiting_reason', 'question');
    const other = await actionsFor(backend).closeNoChange('bw-nc');
    assert.strictEqual(other.closed === false && other.reason, 'not-no-change');
  });
});
