/**
 * The city-store write surfaces (bw-hsmx: moved down from dispatch/cityBridge.ts so backend/gasCityWriter.ts, which
 * implements them, need not import dispatch). cityBridge re-exports both.
 */

import { CreateIssueInput, Issue, IssueBackend } from './types';

/** The city-store write surface the bridge needs; a later bead wires this to `CityStore`'s `wsl.exe gc bd`/supervisor calls. */
export type CityWriter = Pick<IssueBackend, 'show' | 'setMetadata' | 'close'> & {
  create(input: CreateIssueInput): Promise<Issue>;
  /** `gc sling <agent> <id>` (§2's table). */
  sling(id: string, agent: string): Promise<void>;
};

/** Drives a city session directly from Windows (bw-rgyq): soft cancel is `stop`; abandon closes the session outright. */
export interface SessionController {
  /** `POST .../session/{id}/stop` -- the only soft cancel the cockpit offers (§2). */
  stop(sessionId: string): Promise<void>;
  /** Closes the session outright, the first step of the abandon sequence (§2, §4). */
  close(sessionId: string): Promise<void>;
  /** `POST .../session/{id}/messages` (bw-hs8.15, §2's "answer / nudge" row): types `text` into the session, the same call for both a mid-session nudge and resuming a needs-input bead with an answer. */
  message(sessionId: string, text: string): Promise<void>;
}
