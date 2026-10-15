import * as assert from 'assert';
import { CityConfig } from '../../../backend/cityStore';
import { fetchPending, respond, toRespondBody } from '../../../backend/gasCityInteraction';
import { FakeGasCitySupervisor } from '../../fakes/fakeGasCitySupervisor';

const config: CityConfig = { path: '/home/george/city', gcHome: '/home/george/city/.gc-home-does-not-exist' };
const CITY = 'city';

/**
 * The interaction shape (bw-smgt.3) and its round trip, on Gas City's own pending/respond routes,
 * against a recorded `/v0` fixture (bw-hs8.9). The populated-pending and respond-success bodies are
 * reconstructed from the documented shape, not a live capture -- see `gasCityInteraction.ts`'s doc
 * comment.
 */
suite('interaction shape: gas city backend (recorded /v0 fixture)', () => {
  test('GET pending with nothing pending maps to undefined', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');

    const interaction = await fetchPending(config, CITY, 'ci-ebm', 'ci-wisp-ryv', supervisor.fetch);
    assert.strictEqual(interaction, undefined);
  });

  test('a pending approval from the fixture maps to the shared Interaction shape', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');
    supervisor.seedPending('ci-wisp-ryv', {
      request_id: 'req-pending-1',
      kind: 'approval',
      prompt: 'rm -rf build/',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
    });

    const interaction = await fetchPending(config, CITY, 'ci-ebm', 'ci-wisp-ryv', supervisor.fetch);
    assert.deepStrictEqual(interaction, {
      requestId: 'req-pending-1',
      session: { beadId: 'ci-ebm', sessionId: 'ci-wisp-ryv' },
      kind: 'approval',
      prompt: 'rm -rf build/',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
    });
  });

  test('toRespondBody carries the interaction\'s own requestId and the chosen action onto the wire shape', () => {
    const interaction = {
      requestId: 'req-pending-1',
      session: { beadId: 'ci-ebm', sessionId: 'ci-wisp-ryv' },
      kind: 'approval' as const,
      prompt: 'rm -rf build/',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
    };
    assert.deepStrictEqual(toRespondBody(interaction, { action: 'Allow' }), { request_id: 'req-pending-1', action: 'Allow' });
  });

  test('the response round-trips: respond clears the pending interaction and is recorded with the interaction\'s own requestId', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');
    supervisor.seedPending('ci-wisp-ryv', {
      request_id: 'req-pending-1',
      kind: 'approval',
      prompt: 'rm -rf build/',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
    });

    const interaction = await fetchPending(config, CITY, 'ci-ebm', 'ci-wisp-ryv', supervisor.fetch);
    assert.ok(interaction);
    await respond(config, CITY, 'ci-wisp-ryv', interaction!, { action: 'Allow' }, supervisor.fetch);

    assert.deepStrictEqual(supervisor.respondedWith('ci-wisp-ryv'), [{ request_id: 'req-pending-1', action: 'Allow' }]);
    assert.strictEqual(await fetchPending(config, CITY, 'ci-ebm', 'ci-wisp-ryv', supervisor.fetch), undefined, 'answered, so nothing is pending any more');
  });
});
