/**
 * What a Stealth repo changes about the launch command (bw-dfsv.3). Lives in dispatch, not backend/stealth.ts, because
 * it reads dispatch's conventions and shipped commands and backend must not import dispatch (bw-hsmx).
 */

import { isStealth } from '../backend/stealth';
import { DISPATCH_COMMAND, DISPATCH_STEALTH_COMMAND, PLUGIN_NAME } from './conventions';
import { SHIPPED_COMMANDS } from './installCommands';

/**
 * The slash command a dispatched session runs: always the plugin-delivered one (every launch loads the bundled plugin,
 * bw-jhhv.1), the Stealth variant in Stealth. Shared used to run the repo's committed `.claude/commands/bw-dispatch.md`,
 * which a bead branch cut before that file existed does not have (bw-aqmr).
 */
export function dispatchCommandName(home: string, repoRoot: string): string {
  return `${PLUGIN_NAME}:${isStealth(home, repoRoot) ? DISPATCH_STEALTH_COMMAND : DISPATCH_COMMAND}`;
}

/** Whether Install Commands is offered: never, since the plugin delivers every command a launch runs (bw-aqmr; Stealth since bw-dfsv.3). */
export function installCommandsOffered(_home: string, _repoRoot: string): boolean {
  return SHIPPED_COMMANDS.length > 0;
}
