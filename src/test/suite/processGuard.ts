import { promisify } from 'util';

/**
 * The unit tier may not start processes (bw-qhru.4): index.ts installs this on the real child_process module
 * before any test file loads, and turns it on for every suite outside src/test/integration.
 */
export const GUARD_MESSAGE = 'unit tests may not start processes: move this test to the integration tier';

const GUARDED = ['spawn', 'exec', 'execFile', 'fork', 'spawnSync', 'execSync', 'execFileSync'];

export interface ProcessGuard {
  /** On: the guarded functions throw GUARD_MESSAGE. Off: they call the originals. */
  setActive(on: boolean): void;
  /** Put the original functions back. */
  restore(): void;
}

type Fn = ((...args: unknown[]) => unknown) & { [promisify.custom]?: (...args: unknown[]) => unknown };

export function installProcessGuard(target?: Record<string, unknown>): ProcessGuard {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = (target ?? require('child_process')) as Record<string, unknown>;
  let active = false;
  const check = (): void => {
    if (active) throw new Error(GUARD_MESSAGE);
  };
  const originals = new Map<string, unknown>();
  for (const name of GUARDED) {
    const original = mod[name] as Fn | undefined;
    if (typeof original !== 'function') continue;
    const wrapper: Fn = (...args) => {
      check();
      return original.apply(mod, args);
    };
    const custom = original[promisify.custom];
    if (custom) {
      // exec/execFile resolve {stdout, stderr} through a custom promisify that would otherwise bypass the guard.
      wrapper[promisify.custom] = (...args) => {
        check();
        return custom.apply(mod, args);
      };
    }
    originals.set(name, original);
    mod[name] = wrapper;
  }
  return {
    setActive(on) {
      active = on;
    },
    restore() {
      for (const [name, original] of originals) mod[name] = original;
    },
  };
}
