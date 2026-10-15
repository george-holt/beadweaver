import { Interaction, InteractionKind, InteractionOption, InteractionResponse } from './types';
import { CityConfig } from './cityStore';
import { assertOk, gcFetch, GasCityFetch, sessionUrl } from './gasCityClient';

interface RawInteraction {
  request_id: string;
  kind: InteractionKind;
  prompt: string;
  options?: InteractionOption[];
}

interface RawPending {
  supported: boolean;
  interaction?: RawInteraction;
}

/**
 * Gas City's pending-interaction shape, read and answered over `/v0` (bw-hs8.9, bw-smgt.3's
 * `Interaction` is modelled directly on this). `GET session/{id}/pending` returns
 * `{"supported":true}` with no `interaction` key while nothing is pending -- observed live,
 * docs/spikes/gas-integration-surfaces.md:149 -- and, per the field names docs/decisions.md's
 * bw-nqdy entry gives ("request id, kind, prompt, options"), `{"supported":true,"interaction":{...}}`
 * once something is. **The populated shape was never observed live** (same spike, :122,150: "a
 * non-empty `pending` payload ... was never observed"); this file's reading of it is reconstructed
 * from the Interaction type it already matches, not a recorded capture. `POST session/{id}/respond`
 * needs `request_id` and `action` (bw-dtsm's design notes, "answer with POST session/{id}/respond
 * {request_id, action}") -- the live run that sent only `{"action":...}` also got a 409
 * (`no_pending`, because that session had nothing pending, not because `request_id` was missing),
 * so sending both is the safe reading, not a contradiction of what was observed.
 */
export function toInteraction(beadId: string, sessionId: string, pending: unknown): Interaction | undefined {
  const raw = (pending as RawPending)?.interaction;
  if (!raw) {
    return undefined;
  }
  return {
    requestId: raw.request_id,
    session: { beadId, sessionId },
    kind: raw.kind,
    prompt: raw.prompt,
    options: (raw.options ?? []).map((o) => ({ label: o.label })),
  };
}

/** The wire body `respond` needs: the interaction's own `requestId` plus the chosen option's label. */
export function toRespondBody(interaction: Interaction, response: InteractionResponse): { request_id: string; action: string } {
  return { request_id: interaction.requestId, action: response.action };
}

/** `GET session/{id}/pending`, mapped to the shared shape; `undefined` when nothing is pending. */
export async function fetchPending(config: CityConfig, cityName: string, beadId: string, sessionId: string, fetchImpl: GasCityFetch): Promise<Interaction | undefined> {
  const response = await gcFetch(fetchImpl, sessionUrl(config, cityName, sessionId, '/pending'), 'GET');
  assertOk(response, `read ${beadId}'s pending interaction`);
  return toInteraction(beadId, sessionId, response.body);
}

/** `POST session/{id}/respond`, answering `interaction` with `response`. */
export async function respond(config: CityConfig, cityName: string, sessionId: string, interaction: Interaction, response: InteractionResponse, fetchImpl: GasCityFetch): Promise<void> {
  const result = await gcFetch(fetchImpl, sessionUrl(config, cityName, sessionId, '/respond'), 'POST', toRespondBody(interaction, response));
  assertOk(result, `respond to ${interaction.session.beadId}'s pending interaction`);
}
