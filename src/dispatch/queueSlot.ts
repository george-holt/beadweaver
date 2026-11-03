/**
 * The merge queue's machine-wide test slot (bw-unfy.8): scripts/test-slot.js `acquire`, as a merging-class run. The
 * queue starts its runs with `BW_RUN_SOURCE=queue`, which `runClass` reads as merging, so the slot waits in the class
 * `testPriority` gives the queue. The held slot's `env` (`BW_TEST_SLOT_HELD`) goes to the gate commands, whose own
 * `acquire` then takes nothing more.
 */
import type { HeldSlot } from './mergeQueue';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testSlot = require('../../scripts/test-slot.js') as {
  acquire(opts: { env: NodeJS.ProcessEnv; cwd: string; log?: (m: string) => void }): Promise<{ env: Record<string, string>; release(): void }>;
};

/** Waits for a slot for the project at `repoRoot`; `log` hears the script's "waiting for a test slot" lines. */
export async function acquireQueueSlot(repoRoot: string, log?: (m: string) => void): Promise<HeldSlot> {
  const slot = await testSlot.acquire({ env: { ...process.env, BW_RUN_SOURCE: 'queue' }, cwd: repoRoot, ...(log ? { log } : {}) });
  return { env: slot.env, release: () => slot.release() };
}
