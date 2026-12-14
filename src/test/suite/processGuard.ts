import * as path from 'path';
import { fileURLToPath } from 'url';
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

export interface ProcessGuardOptions {
  /**
   * bw-zfgy: directories whose code may still start processes while the guard is on. The extension host shares one
   * child_process module with VS Code's built-in extensions (JSON Language Features forks its server lazily), so
   * index.ts exempts vscode.env.appRoot. Matched against the immediate caller's file, case-insensitively.
   */
  exemptRoots?: string[];
}

/** The file of the first stack frame outside this module: the code that called the guarded function. */
function callerFile(): string | undefined {
  const frames = (new Error().stack ?? '').split('\n').slice(1);
  for (const frame of frames) {
    // A path may hold spaces (macOS: "Visual Studio Code.app"), so take everything up to the final :line:col.
    const m = /\((.+?):\d+:\d+\)\s*$/.exec(frame) ?? /^\s*at (.+?):\d+:\d+\s*$/.exec(frame);
    if (!m) continue;
    const file = m[1].startsWith('file://') ? fileURLToPath(m[1]) : m[1];
    if (path.resolve(file) !== __filename) return file;
  }
  return undefined;
}

export function installProcessGuard(target?: Record<string, unknown>, opts: ProcessGuardOptions = {}): ProcessGuard {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = (target ?? require('child_process')) as Record<string, unknown>;
  const roots = (opts.exemptRoots ?? []).map((r) => path.resolve(r).toLowerCase() + path.sep);
  let active = false;
  const check = (): void => {
    if (!active) return;
    const file = roots.length ? callerFile() : undefined;
    if (file && roots.some((r) => path.resolve(file).toLowerCase().startsWith(r))) return;
    throw new Error(GUARD_MESSAGE);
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
