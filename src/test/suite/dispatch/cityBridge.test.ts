import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CityConfig } from '../../../backend/cityStore';
import { FakeGasCitySupervisor } from '../../fakes/fakeGasCitySupervisor';
import {
  abandonCity,
  answerCityAsk,
  applyOrphanDecisions,
  BridgeDeps,
  cancelCity,
  CityWriter,
  cityAskTargets,
  gasCityAbandon,
  gasCityCancel,
  GasCityAskPoller,
  gasCityMessage,
  gasCitySling,
  META_BW_ORIGIN,
  META_CITY_SESSION_ID,
  META_GAS_CITY_BEAD,
  META_WORK_OUTCOME,
  reconcileOrphanCityBeads,
  returnHandoff,
  routeByBackend,
  shouldCopyHandoff,
  slingToCity,
  WORK_OUTCOME_ABANDONED,
} from '../../../dispatch/cityBridge';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** `FakeIssueBackend` already models create/show/setMetadata/close; `sling` is the one verb `CityWriter` adds beyond it. */
class FakeCityWriter extends FakeIssueBackend implements CityWriter {
  slung: { id: string; agent: string }[] = [];
  async sling(id: string, agent: string): Promise<void> {
    await this.show(id); // city-side: refuses an unknown id, same as every other write here
    this.slung.push({ id, agent });
  }
}

class FakeSessionController {
  calls: string[] = [];
  async stop(sessionId: string): Promise<void> {
    this.calls.push(`stop ${sessionId}`);
  }
  async close(sessionId: string): Promise<void> {
    this.calls.push(`close ${sessionId}`);
  }
  async message(sessionId: string, text: string): Promise<void> {
    this.calls.push(`message ${sessionId} ${text}`);
  }
}

function userBead(over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-abcd',
    title: 'Bridge the thing',
    description: 'desc',
    acceptanceCriteria: 'AC1',
    status: 'open',
    priority: 2,
    issueType: 'task',
    labels: ['dispatch-queued'],
    dependencies: [],
    ...over,
  };
}

function deps(city: FakeCityWriter, user: FakeIssueBackend, session: FakeSessionController): BridgeDeps {
  return { city, user, session };
}

suite('city sling: creates C and stamps U', () => {
  test('AC1: creates C with bw_origin + the title/description/acceptance-criteria snapshot, stamps gas_city_bead on U', async () => {
    const city = new FakeCityWriter();
    const user = new FakeIssueBackend();
    const session = new FakeSessionController();
    const u = userBead();
    user.seed(u);

    const { cId } = await slingToCity(u, 'worker', deps(city, user, session));

    const c = await city.show(cId);
    assert.strictEqual(c.title, u.title);
    assert.strictEqual(c.description, u.description);
    assert.strictEqual(c.acceptanceCriteria, u.acceptanceCriteria);
    assert.strictEqual(c.metadata?.[META_BW_ORIGIN], u.id);
    assert.deepStrictEqual(city.slung, [{ id: cId, agent: 'worker' }]);

    const uAfter = await user.show(u.id);
    assert.strictEqual(uAfter.metadata?.[META_GAS_CITY_BEAD], cId);
  });

  test('AC5: slinging U a second time closes the prior C as abandoned before creating the new one', async () => {
    const city = new FakeCityWriter();
    const user = new FakeIssueBackend();
    const session = new FakeSessionController();
    const u = userBead();
    user.seed(u);

    const first = await slingToCity(u, 'worker', deps(city, user, session));
    await city.setMetadata(first.cId, META_CITY_SESSION_ID, 'sess-1');
    // The city routed it to a session; re-read what sling itself sees next time.
    const uAfterFirst = await user.show(u.id);

    const second = await slingToCity(uAfterFirst, 'worker', deps(city, user, session));

    assert.notStrictEqual(second.cId, first.cId);
    const priorAfter = await city.show(first.cId);
    assert.strictEqual(priorAfter.status, 'closed');
    assert.strictEqual(priorAfter.metadata?.[META_WORK_OUTCOME], WORK_OUTCOME_ABANDONED);
    // The abandon sequence closed the session the prior C recorded, before creating the new C.
    assert.deepStrictEqual(session.calls, ['close sess-1']);

    const uAfterSecond = await user.show(u.id);
    assert.strictEqual(uAfterSecond.metadata?.[META_GAS_CITY_BEAD], second.cId);
  });

  test('a prior C already closed is left alone: no abandon sequence runs', async () => {
    const city = new FakeCityWriter();
    const user = new FakeIssueBackend();
    const session = new FakeSessionController();
    const u = userBead();
    user.seed(u);

    const first = await slingToCity(u, 'worker', deps(city, user, session));
    await city.close(first.cId, 'shipped');
    const uAfterFirst = await user.show(u.id);

    await slingToCity(uAfterFirst, 'worker', deps(city, user, session));

    assert.deepStrictEqual(session.calls, []);
  });
});

suite('city bridge: cancel and abandon', () => {
  test('AC2: cancel calls only stop, nothing else', async () => {
    const session = new FakeSessionController();
    await cancelCity('sess-1', { session });
    assert.deepStrictEqual(session.calls, ['stop sess-1']);
  });

  test('AC2: abandon calls close-session, then sets gc.work_outcome=abandoned, then closes C, in that order', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const writes: string[] = [];
    const tracking: CityWriter = {
      show: (id) => city.show(id),
      create: (input) => city.create(input),
      sling: (id, agent) => city.sling(id, agent),
      setMetadata: async (id: string, key: string, value: string) => {
        writes.push(`setMetadata ${key}=${value}`);
        await city.setMetadata(id, key, value);
      },
      close: async (id: string, reason: string) => {
        writes.push('close');
        await city.close(id, reason);
      },
    };
    const c = await city.create({ title: 't', issueType: 'task', priority: 2 });

    await abandonCity(c.id, 'sess-1', { city: tracking, session });

    assert.deepStrictEqual(session.calls, ['close sess-1']);
    assert.deepStrictEqual(writes, [`setMetadata ${META_WORK_OUTCOME}=${WORK_OUTCOME_ABANDONED}`, 'close']);
    const after = await city.show(c.id);
    assert.strictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_WORK_OUTCOME], WORK_OUTCOME_ABANDONED);
  });

  test('abandon with no session (never claimed) skips the session close', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 't', issueType: 'task', priority: 2 });

    await abandonCity(c.id, undefined, { city, session });

    assert.deepStrictEqual(session.calls, []);
    assert.strictEqual((await city.show(c.id)).status, 'closed');
  });
});

suite('city bridge: the return copy', () => {
  function closedCWithHandoff(over: Partial<Issue['metadata']> = {}): Pick<Issue, 'id' | 'status' | 'metadata'> {
    return {
      id: 'ci-1',
      status: 'closed',
      metadata: {
        [META_WORK_OUTCOME]: 'shipped',
        outcome: 'done',
        summary: 'did the thing',
        handoff: 'nothing left',
        ac_evidence: [{ criterion: 1, met: true, evidence: 'exit 0' }],
        tests_touched: [],
        handoff_at: '2026-10-15T12:00:00.000Z',
        [META_BW_ORIGIN]: 'bw-abcd',
        ...over,
      },
    };
  }

  test('AC3: shouldCopyHandoff is true for a closed C with gc.work_outcome shipped/no-op and a handoff key', () => {
    assert.strictEqual(shouldCopyHandoff(closedCWithHandoff()), true);
    assert.strictEqual(shouldCopyHandoff(closedCWithHandoff({ [META_WORK_OUTCOME]: 'no-op' })), true);
  });

  test('AC3: shouldCopyHandoff is false when C is not closed, outcome is not shipped/no-op, or there is no handoff', () => {
    assert.strictEqual(shouldCopyHandoff({ ...closedCWithHandoff(), status: 'open' }), false);
    assert.strictEqual(shouldCopyHandoff(closedCWithHandoff({ [META_WORK_OUTCOME]: 'blocked' })), false);
    assert.strictEqual(shouldCopyHandoff({ status: 'closed', metadata: { [META_WORK_OUTCOME]: 'shipped' } }), false);
  });

  test('AC3: copies exactly the handoff keys onto U and nothing else, and does not close U or touch its status', async () => {
    const user = new FakeIssueBackend();
    const u = userBead({ labels: ['dispatch-running'] });
    user.seed(u);
    const c = closedCWithHandoff();

    await returnHandoff(c, u, user);

    const after = await user.show(u.id);
    assert.strictEqual(after.metadata?.outcome, 'done');
    assert.strictEqual(after.metadata?.summary, 'did the thing');
    assert.strictEqual(after.metadata?.handoff, 'nothing left');
    assert.strictEqual(after.metadata?.handoff_at, '2026-10-15T12:00:00.000Z');
    assert.deepStrictEqual(JSON.parse(after.metadata?.ac_evidence as string), [{ criterion: 1, met: true, evidence: 'exit 0' }]);
    assert.deepStrictEqual(JSON.parse(after.metadata?.tests_touched as string), []);
    // Nothing from C's own identity or outcome key leaked onto U.
    assert.strictEqual(after.metadata?.[META_BW_ORIGIN], undefined);
    assert.strictEqual(after.metadata?.[META_WORK_OUTCOME], undefined);
    // Status and labels are untouched: the return copy never closes U or moves it toward main.
    assert.strictEqual(after.status, 'open');
    assert.deepStrictEqual(after.labels, ['dispatch-running']);
  });
});

suite('city bridge: orphan crash recovery', () => {
  function cBead(over: Partial<Pick<Issue, 'id' | 'status' | 'metadata'>> = {}): Pick<Issue, 'id' | 'status' | 'metadata'> {
    return { id: 'ci-orphan', status: 'open', metadata: { [META_BW_ORIGIN]: 'bw-abcd' }, ...over };
  }
  function uBead(over: Partial<Pick<Issue, 'id' | 'labels' | 'metadata'>> = {}): Pick<Issue, 'id' | 'labels' | 'metadata'> {
    return { id: 'bw-abcd', labels: ['dispatch-queued'], metadata: {}, ...over };
  }

  test('AC4: an orphan C with a matching queued U with no pointer is adopted', () => {
    const decisions = reconcileOrphanCityBeads([cBead()], [uBead()]);
    assert.deepStrictEqual(decisions, [{ cId: 'ci-orphan', action: 'adopt', uId: 'bw-abcd' }]);
  });

  test('AC4: an orphan C with no matching U is closed abandoned', () => {
    const decisions = reconcileOrphanCityBeads([cBead({ metadata: { [META_BW_ORIGIN]: 'bw-missing' } })], [uBead()]);
    assert.deepStrictEqual(decisions, [{ cId: 'ci-orphan', action: 'abandon' }]);
  });

  test('AC4: an orphan whose named U already has a different pointer is closed abandoned (not re-adopted)', () => {
    const decisions = reconcileOrphanCityBeads([cBead()], [uBead({ metadata: { [META_GAS_CITY_BEAD]: 'ci-other' } })]);
    assert.deepStrictEqual(decisions, [{ cId: 'ci-orphan', action: 'abandon' }]);
  });

  test('a C some U already points at is not an orphan at all: no decision', () => {
    const decisions = reconcileOrphanCityBeads([cBead()], [uBead({ metadata: { [META_GAS_CITY_BEAD]: 'ci-orphan' } })]);
    assert.deepStrictEqual(decisions, []);
  });

  test('a closed C is never an orphan candidate', () => {
    const decisions = reconcileOrphanCityBeads([cBead({ status: 'closed' })], [uBead()]);
    assert.deepStrictEqual(decisions, []);
  });

  test('applyOrphanDecisions: adopt stamps gas_city_bead on U; abandon runs the abandon sequence on C', async () => {
    const city = new FakeCityWriter();
    const user = new FakeIssueBackend();
    const session = new FakeSessionController();
    const u1 = userBead({ id: 'bw-aaaa' });
    const u2 = userBead({ id: 'bw-bbbb' });
    user.seed(u1);
    user.seed(u2);
    const adopted = await city.create({ title: 'orphan to adopt', issueType: 'task', priority: 2 });
    await city.setMetadata(adopted.id, META_BW_ORIGIN, u1.id);
    const toAbandon = await city.create({ title: 'orphan to abandon', issueType: 'task', priority: 2 });
    await city.setMetadata(toAbandon.id, META_BW_ORIGIN, 'bw-nowhere');
    await city.setMetadata(toAbandon.id, META_CITY_SESSION_ID, 'sess-orphan');

    await applyOrphanDecisions(
      [
        { cId: adopted.id, action: 'adopt', uId: u1.id },
        { cId: toAbandon.id, action: 'abandon' },
      ],
      deps(city, user, session),
    );

    assert.strictEqual((await user.show(u1.id)).metadata?.[META_GAS_CITY_BEAD], adopted.id);
    assert.strictEqual((await user.show(u2.id)).metadata?.[META_GAS_CITY_BEAD], undefined);
    const abandoned = await city.show(toAbandon.id);
    assert.strictEqual(abandoned.status, 'closed');
    assert.strictEqual(abandoned.metadata?.[META_WORK_OUTCOME], WORK_OUTCOME_ABANDONED);
    assert.deepStrictEqual(session.calls, ['close sess-orphan']);
  });
});

suite('routeByBackend: gasCity routes to the city, everything else keeps the existing (Lite) path (bw-hs8.13 AC1)', () => {
  test('backend gasCity: calls city, never lite', async () => {
    const calls: string[] = [];
    const result = await routeByBackend('gasCity', {
      lite: async () => {
        calls.push('lite');
        return 'lite-result';
      },
      city: async () => {
        calls.push('city');
        return 'city-result';
      },
    });
    assert.deepStrictEqual(calls, ['city']);
    assert.strictEqual(result, 'city-result');
  });

  test("backend lite: calls lite, never city -- Lite's own path is unchanged", async () => {
    const calls: string[] = [];
    const result = await routeByBackend('lite', {
      lite: async () => {
        calls.push('lite');
        return 'lite-result';
      },
      city: async () => {
        calls.push('city');
        return 'city-result';
      },
    });
    assert.deepStrictEqual(calls, ['lite']);
    assert.strictEqual(result, 'lite-result');
  });

  test('an unrecognised backend string falls back to lite, same as readBackendSetting/beadBackend', async () => {
    const calls: string[] = [];
    await routeByBackend('something-else', {
      lite: async () => calls.push('lite'),
      city: async () => calls.push('city'),
    });
    assert.deepStrictEqual(calls, ['lite']);
  });
});

suite('gasCitySling: dispatch-queued first, then slingToCity (bw-hs8.13 AC1/AC2)', () => {
  test('the queued label (through the lifecycle) is written before slingToCity creates C and stamps U', async () => {
    const city = new FakeCityWriter();
    const user = new FakeIssueBackend();
    const session = new FakeSessionController();
    const u = userBead();
    user.seed(u);
    const calls: string[] = [];
    const backend = {
      setMetadata: user.setMetadata.bind(user),
      relabel: async (id: string, add: string, remove: readonly string[]) => {
        calls.push(`relabel ${add} -${remove.join(',')}`);
        await user.relabel(id, add, remove);
      },
    };

    const { cId } = await gasCitySling(u.id, 'worker', { ...deps(city, user, session), backend });

    assert.deepStrictEqual(calls, ['relabel dispatch-queued -']);
    const uAfter = await user.show(u.id);
    assert.ok((uAfter.labels ?? []).includes('dispatch-queued'));
    assert.strictEqual(uAfter.metadata?.[META_GAS_CITY_BEAD], cId);
  });
});

suite('gasCityCancel / gasCityAbandon: the cockpit-facing wrappers over cancelCity/abandonCity (bw-hs8.13 AC3)', () => {
  test('gasCityCancel: U with a live C calls stop with its session id', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    const result = await gasCityCancel(u, { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(result, { stopped: true });
    assert.deepStrictEqual(session.calls, ['stop sess-1']);
  });

  test('gasCityCancel: U with no gas_city_bead refuses no-session, calls nothing', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const u = userBead();

    const result = await gasCityCancel(u, { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(result, { stopped: false, reason: 'no-session', message: 'No city work order to stop (never started on the city)' });
    assert.deepStrictEqual(session.calls, []);
  });

  test('gasCityCancel: C not yet claimed (no session id) refuses no-session', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    const result = await gasCityCancel(u, { city, user: new FakeIssueBackend(), session });

    assert.strictEqual(result.stopped, false);
    assert.deepStrictEqual(session.calls, []);
  });

  test('gasCityAbandon: U with a live, unclaimed C sets gc.work_outcome=abandoned and closes C, no session.close', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    await gasCityAbandon(u, { city, user: new FakeIssueBackend(), session });

    const after = await city.show(c.id);
    assert.strictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_WORK_OUTCOME], WORK_OUTCOME_ABANDONED);
    assert.deepStrictEqual(session.calls, []);
  });

  test('gasCityAbandon: U with no gas_city_bead is a no-op', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const u = userBead();

    await gasCityAbandon(u, { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(session.calls, []);
  });

  test('gasCityAbandon: C already closed is left alone (no second close, no session.close)', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.close(c.id, 'shipped');
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    await gasCityAbandon(u, { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(session.calls, []);
    assert.strictEqual((await city.show(c.id)).metadata?.[META_WORK_OUTCOME], undefined);
  });
});

suite('gasCityMessage: nudge/answer over the city session (bw-hs8.15 AC1)', () => {
  test('U with a live C calls message with its session id and the text', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    const result = await gasCityMessage(u, 'please try the other test', { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(result, { sent: true });
    assert.deepStrictEqual(session.calls, ['message sess-1 please try the other test']);
  });

  test('U with no gas_city_bead refuses no-session, calls nothing', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const u = userBead();

    const result = await gasCityMessage(u, 'hi', { city, user: new FakeIssueBackend(), session });

    assert.deepStrictEqual(result, { sent: false, reason: 'no-session', message: 'No city work order to nudge (never started on the city)' });
    assert.deepStrictEqual(session.calls, []);
  });

  test('C not yet claimed (no session id) refuses no-session, calls nothing', async () => {
    const city = new FakeCityWriter();
    const session = new FakeSessionController();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    const u = userBead({ metadata: { [META_GAS_CITY_BEAD]: c.id } });

    const result = await gasCityMessage(u, 'hi', { city, user: new FakeIssueBackend(), session });

    assert.strictEqual(result.sent, false);
    assert.deepStrictEqual(session.calls, []);
  });
});

suite('cityAskTargets: which held U beads to poll for a pending interaction (bw-hs8.15 AC2)', () => {
  test('a not-closed bead with gas_city_bead is a target', () => {
    const u = userBead({ status: 'open', metadata: { [META_GAS_CITY_BEAD]: 'ci-xdt' } });

    assert.deepStrictEqual(cityAskTargets([u]), [{ beadId: u.id, cId: 'ci-xdt' }]);
  });

  test('a closed bead is never a target, even with gas_city_bead', () => {
    const u = userBead({ status: 'closed', metadata: { [META_GAS_CITY_BEAD]: 'ci-xdt' } });

    assert.deepStrictEqual(cityAskTargets([u]), []);
  });

  test('a bead with no gas_city_bead (never slung) is never a target', () => {
    const u = userBead({ status: 'open' });

    assert.deepStrictEqual(cityAskTargets([u]), []);
  });
});

const cityConfig: CityConfig = { path: '/home/george/city', gcHome: '/home/george/city/.gc-home-does-not-exist' };

suite('GasCityAskPoller: polling a live city session for a pending interaction (bw-hs8.15 AC2)', () => {
  test('poll finds a pending interaction for a target whose C has a live session', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    supervisor.seedSession('sess-1');
    supervisor.seedPending('sess-1', { request_id: 'req-1', kind: 'question', prompt: 'Which branch?', options: [{ label: 'main' }, { label: 'dev' }] });
    const poller = new GasCityAskPoller();
    let fired = 0;
    poller.onDidChange(() => fired++);

    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);

    assert.strictEqual(fired, 1);
    assert.deepStrictEqual(poller.pending(), [
      { beadId: 'bw-abcd', cId: c.id, sessionId: 'sess-1', interaction: { requestId: 'req-1', session: { beadId: 'bw-abcd', sessionId: 'sess-1' }, kind: 'question', prompt: 'Which branch?', options: [{ label: 'main' }, { label: 'dev' }] } },
    ]);
  });

  test('a target whose C has no session id yet is skipped, not an error', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    const poller = new GasCityAskPoller();

    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);

    assert.deepStrictEqual(poller.pending(), []);
  });

  test('once the city has answered it (respond clears the fake\'s own pending), the next poll drops the held ask and fires once', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    supervisor.seedSession('sess-1');
    supervisor.seedPending('sess-1', { request_id: 'req-1', kind: 'approval', prompt: 'run it?', options: [{ label: 'Allow' }, { label: 'Deny' }] });
    const poller = new GasCityAskPoller();
    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);
    assert.strictEqual(poller.pending().length, 1);
    await answerCityAsk(poller.pending()[0], { action: 'Allow' }, cityConfig, 'city', supervisor.fetch);
    assert.deepStrictEqual(supervisor.respondedWith('sess-1'), [{ request_id: 'req-1', action: 'Allow' }]);

    let fired = 0;
    poller.onDidChange(() => fired++);
    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);

    assert.strictEqual(fired, 1);
    assert.deepStrictEqual(poller.pending(), []);
  });

  test('a session with nothing ever pending never fires and never shows up in pending', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    supervisor.seedSession('sess-1'); // nothing seeded as pending
    const poller = new GasCityAskPoller();
    let fired = 0;
    poller.onDidChange(() => fired++);

    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);

    assert.strictEqual(fired, 0);
    assert.deepStrictEqual(poller.pending(), []);
  });

  test('a bead no longer in the target list is dropped from pending', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    supervisor.seedSession('sess-1');
    supervisor.seedPending('sess-1', { request_id: 'req-1', kind: 'question', prompt: 'q', options: [] });
    const poller = new GasCityAskPoller();
    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);
    assert.strictEqual(poller.pending().length, 1);

    await poller.poll([], { city }, cityConfig, 'city', supervisor.fetch);

    assert.deepStrictEqual(poller.pending(), []);
  });

  test('take removes a held ask only when requestId still matches, firing once; a stale or missing one returns undefined and fires nothing', async () => {
    const city = new FakeCityWriter();
    const supervisor = new FakeGasCitySupervisor();
    const c = await city.create({ title: 'work order', issueType: 'task', priority: 2 });
    await city.setMetadata(c.id, META_CITY_SESSION_ID, 'sess-1');
    supervisor.seedSession('sess-1');
    supervisor.seedPending('sess-1', { request_id: 'req-1', kind: 'question', prompt: 'q', options: [{ label: 'yes' }] });
    const poller = new GasCityAskPoller();
    await poller.poll([{ beadId: 'bw-abcd', cId: c.id }], { city }, cityConfig, 'city', supervisor.fetch);

    assert.strictEqual(poller.take('bw-abcd', 'req-wrong'), undefined);
    assert.strictEqual(poller.take('bw-nope', 'req-1'), undefined);
    assert.strictEqual(poller.pending().length, 1);

    let fired = 0;
    poller.onDidChange(() => fired++);
    const taken = poller.take('bw-abcd', 'req-1');

    assert.strictEqual(taken?.sessionId, 'sess-1');
    assert.strictEqual(fired, 1);
    assert.deepStrictEqual(poller.pending(), []);
    assert.strictEqual(poller.take('bw-abcd', 'req-1'), undefined);
  });
});

suite('answerCityAsk: POST .../respond with the taken ask (bw-hs8.15 AC2)', () => {
  test('sends the picked option label against the ask\'s own session and request id', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('sess-1');
    supervisor.seedPending('sess-1', { request_id: 'req-1', kind: 'question', prompt: 'q', options: [{ label: 'yes' }, { label: 'no' }] });
    const interaction = { requestId: 'req-1', session: { beadId: 'bw-abcd', sessionId: 'sess-1' }, kind: 'question' as const, prompt: 'q', options: [{ label: 'yes' }, { label: 'no' }] };

    await answerCityAsk({ sessionId: 'sess-1', interaction }, { action: 'yes' }, cityConfig, 'city', supervisor.fetch);

    assert.deepStrictEqual(supervisor.respondedWith('sess-1'), [{ request_id: 'req-1', action: 'yes' }]);
  });
});
