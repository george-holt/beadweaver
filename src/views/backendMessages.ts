import { STORE_RECOVERY } from '../backend/storageProfile';
import { BackendError } from '../backend/types';
import { getMissingPrerequisites, prerequisiteMessage } from '../prerequisites';

/** A `BackendError` kind, or any other thrown value, as the message a status/error surface shows a human. */
export function messageFor(err: unknown): string {
  if (err instanceof BackendError) {
    // bw-egej.11: on a machine without git, bd or Claude Code, "no workspace" / "bd not found" hides the real first problem.
    if (err.kind === 'no-workspace' || err.kind === 'bd-missing') {
      const needs = prerequisiteMessage(getMissingPrerequisites());
      if (needs) {
        return needs;
      }
    }
    switch (err.kind) {
      case 'no-workspace':
        return 'No Beads workspace (.beads) in this folder.';
      case 'bd-missing':
        return 'The bd CLI was not found on PATH.';
      case 'access-denied':
        return `The Dolt server refused the credentials (run "Beadweaver: Set Dolt Password" to store one): ${err.message}`;
      case 'tls':
        return `The Dolt server's TLS certificate was not accepted (it must chain to the system trust store): ${err.message}`;
      case 'unreachable':
        return `The Dolt server is unreachable (for a shared local server, run \`bd dolt start\`): ${err.message}`;
      case 'database-not-found':
        // bw-tcdq: a missing database is not "server down" -- say how to restore it.
        return err.message.includes(STORE_RECOVERY) ? err.message : `The Dolt server does not have this project's database. ${STORE_RECOVERY} bd said: ${err.message}`;
      case 'identity-mismatch':
        return `Another project has taken over this project's Dolt database (prefix collision): ${err.message}`;
      default:
        return `Could not read beads: ${err.message}`;
    }
  }
  return `Could not read beads: ${err instanceof Error ? err.message : String(err)}`;
}
