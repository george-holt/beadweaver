/**
 * Settings that belong to this machine, shared by every project on it: `~/.beadweaver/machine.json` (bw-unfy.6).
 * Pure, no `vscode` import, like projectSettings.ts. scripts/test-slot.js reads the same file in plain JS.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface MachineSettings {
  /** How many test runs the whole machine runs at once, across every project (was `BW_TEST_SLOTS`). */
  testSlots: number;
}

export const DEFAULT_TEST_SLOTS = 2;

export function machineSettingsPath(home: string): string {
  return path.join(home, 'machine.json');
}

/** Reads `home`'s machine.json; a missing file, bad JSON or an invalid value reads as the default, never throws. */
export function readMachineSettings(home: string): MachineSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(machineSettingsPath(home), 'utf8'));
  } catch {
    return { testSlots: DEFAULT_TEST_SLOTS };
  }
  const n = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>).testSlots : undefined;
  return { testSlots: typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : DEFAULT_TEST_SLOTS };
}
