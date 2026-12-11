/**
 * "Set up verification" (bw-thax.3, docs/design/launch-prerequisites.md): a launch is refused while the project's gate commands are
 * empty, and the one action that fixes it opens an interactive Claude session in the main checkout. No `vscode` import.
 */

import { PLUGIN_NAME } from './conventions';
import { SCRIPT_PATH, verificationSetupFlags } from './permissions';

/** The action's name: the toast button, the palette command's title and the words the refusal message offers. */
export const SET_UP_VERIFICATION = 'Set up verification';

/** Why every launch is refused while the gate list is empty; the bead was not claimed, so nothing is lost by refusing. */
export const VERIFICATION_MISSING_MESSAGE = `no build or test commands are set for this project, so a bead started now would fail verification after its work was done. Choose "${SET_UP_VERIFICATION}" to agree them with Claude first; the bead was not claimed`;

/** The refusal, or undefined when the project has at least one gate command. */
export function verificationMissing(gateCommands: readonly string[]): string | undefined {
  return gateCommands.some((c) => c.trim() !== '') ? undefined : VERIFICATION_MISSING_MESSAGE;
}

/** Whether a launch refusal's text is the one that offers the action (so a toast can carry its button). */
export function offersVerificationSetup(message: string): boolean {
  return message.includes(`"${SET_UP_VERIFICATION}"`);
}

/**
 * The shell command of the setup session, run in the main checkout: the launch-scoped flags (`verificationSetupFlags`), the
 * extension's own plugin (which carries `/setup-verification`) and that command with the script's path as its argument. Undefined
 * when the script or plugin path is not shell-inert (a path with a space cannot ride in a prompt or a permission rule).
 */
export function verificationSetupCommand(setGateScript: string, pluginDir: string, tableFile?: string): string | undefined {
  if (!SCRIPT_PATH.test(setGateScript) || !SCRIPT_PATH.test(pluginDir)) {
    return undefined;
  }
  // bw-smtx: a second argument is the file holding the project's current validations table (a rerun, "Set Up Validations...");
  // one whose path is not shell-inert is left out, and the session reads the table itself with `--show`.
  const table = tableFile !== undefined && SCRIPT_PATH.test(tableFile) ? ` ${tableFile}` : '';
  return `claude ${verificationSetupFlags(setGateScript)} --plugin-dir "${pluginDir}" "/${PLUGIN_NAME}:setup-verification ${setGateScript}${table}"`;
}
