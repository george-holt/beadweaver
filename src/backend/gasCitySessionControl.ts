import { AttachResult, MessageResult, SessionControl, SessionInfo, StopResult } from './types';
import { CityConfig } from './cityStore';
import { assertOk, gcFetch, GasCityFetch, sessionsUrl, sessionUrl } from './gasCityClient';

interface RawSession {
  id: string;
  active_bead?: string;
}

interface RawSessionsResponse {
  items?: RawSession[];
}

/**
 * `SessionControl` (bw-smgt.4) over a Gas City supervisor's `/v0` session routes (bw-hs8.9).
 *
 * `attach` always refuses `not-attachable`: unlike `stop` and `messages`
 * (docs/design/conventions.md "Session control" table, citing
 * gas-city-bridge.md#2-status-one-writer-per-field), no bring-to-front route exists for a Gas City
 * session (docs/spikes/gas-integration-surfaces.md section 1's route table has none, and section 5
 * never found one live either) -- a Gas City session is a WSL tmux pane the Windows cockpit has no
 * way to bring to the front over HTTP today. `message` still works regardless: nudging a session
 * ("equivalent to typing the message into the session's terminal", cli.md:4271-4272 via the same
 * spike) is a plain HTTP call, independent of whether Windows can show that terminal. So, only for
 * this backend, `list`'s `attachable` flag (false for every session) governs `attach` alone, not
 * `message` too -- a deliberate divergence from Lite, where one flag governs both. This is why this
 * file's own tests (`gasCitySessionControl.test.ts`) write their own scenarios instead of importing
 * `sessionControl.contract.ts` unmodified: that shared contract assumes attach and message succeed
 * or fail together.
 *
 * `beadId` here is the *city* bead id (Gas City's `active_bead`, e.g. `ci-ebm`), not a `bw-` id --
 * joining the two is bw-hs8.4's job, not built yet.
 */
export class GasCitySessionControl implements SessionControl {
  constructor(
    private readonly config: CityConfig,
    private readonly cityName: string,
    private readonly fetchImpl: GasCityFetch = fetch,
  ) {}

  async list(): Promise<SessionInfo[]> {
    return (await this.rawSessions()).filter((s) => isNonEmpty(s.active_bead)).map((s) => ({ beadId: s.active_bead as string, attachable: false }));
  }

  async attach(beadId: string): Promise<AttachResult> {
    const session = await this.sessionFor(beadId);
    if (!session) {
      return { attached: false, reason: 'no-session', message: `${beadId} has no live Gas City session` };
    }
    return { attached: false, reason: 'not-attachable', message: `${beadId}'s Gas City session has no Windows-reachable terminal to bring to the front` };
  }

  async stop(beadId: string): Promise<StopResult> {
    const session = await this.sessionFor(beadId);
    if (!session) {
      return { stopped: false, reason: 'no-session', message: `${beadId} has no live Gas City session to stop` };
    }
    const response = await gcFetch(this.fetchImpl, sessionUrl(this.config, this.cityName, session.id, '/stop'), 'POST');
    assertOk(response, `stop ${beadId}'s session`);
    return { stopped: true };
  }

  async message(beadId: string, text: string): Promise<MessageResult> {
    const session = await this.sessionFor(beadId);
    if (!session) {
      return { sent: false, reason: 'no-session', message: `${beadId} has no live Gas City session to message` };
    }
    const response = await gcFetch(this.fetchImpl, sessionUrl(this.config, this.cityName, session.id, '/messages'), 'POST', { message: text });
    assertOk(response, `message ${beadId}'s session`);
    return { sent: true };
  }

  private async rawSessions(): Promise<RawSession[]> {
    const response = await gcFetch(this.fetchImpl, sessionsUrl(this.config, this.cityName), 'GET');
    assertOk(response, 'list Gas City sessions');
    return (response.body as RawSessionsResponse)?.items ?? [];
  }

  private async sessionFor(beadId: string): Promise<RawSession | undefined> {
    return (await this.rawSessions()).find((s) => s.active_bead === beadId);
  }
}

function isNonEmpty(s: string | undefined): boolean {
  return typeof s === 'string' && s.length > 0;
}
