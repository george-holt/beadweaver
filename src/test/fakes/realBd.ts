/**
 * How a test starts the real `bd` (bw-ecuc): bd.exe itself with plain argv, never the npm launcher (`bd.cmd`) and the
 * shell it needs, which re-splits a multi-word argument. The implementation is scripts/real-bd.js (plain CommonJS, so
 * the script tier shares it); this file only gives it types.
 *
 * Tests never write `shell: process.platform === 'win32'` for bd themselves: `src/test/suite/realBdLint.test.ts`
 * fails the build if one does. Use `bdSpawn()` / `runBd()` / `bdAvailable()`.
 */
import type { SpawnSyncOptions, SpawnSyncReturns, StdioOptions } from 'child_process';
import * as path from 'path';

export interface BdCommand {
  /** The program to spawn: bd.exe's full path, or `bd`. */
  readonly command: string;
  /** True only for the launcher fallback on Windows, which cannot be spawned without a shell. */
  readonly shell: boolean;
}

interface RealBd {
  exeBesideLauncher(dir: string, exists?: (p: string) => boolean): string | undefined;
  resolveBdCommand(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists?: (p: string) => boolean): BdCommand;
  bdCommand(): BdCommand;
  bdSpawn(args: string[], opts?: Omit<SpawnSyncOptions, 'encoding' | 'shell'>): SpawnSyncReturns<string>;
  runBd(args: string[], opts?: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: StdioOptions }): string;
  bdAvailable(): boolean;
}

// From out/test/fakes (compiled) and src/test/fakes alike, the repo root is three levels up.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const real = require(path.join(__dirname, '..', '..', '..', 'scripts', 'real-bd.js')) as RealBd;

export const { exeBesideLauncher, resolveBdCommand, bdCommand, bdSpawn, runBd, bdAvailable } = real;
