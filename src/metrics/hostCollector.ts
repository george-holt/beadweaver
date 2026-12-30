/**
 * The host metrics collector, run inside the extension host (bw-erfe, docs/design/delivery-metrics.md "Host"): a memory,
 * CPU and process sample every 15 s for as long as a window is open. Nothing is installed on the machine. The collector
 * itself is scripts/metrics/host-collector.js, which also holds the one-collector-per-machine lock.
 */
import * as fs from 'fs';
import * as path from 'path';

interface CollectOptions {
  dir: string;
  signal: AbortSignal;
  log?: (message: string) => void;
}

const collector = require('../../scripts/metrics/host-collector.js') as {
  hostDir(home: string): string;
  keepCollecting(options: CollectOptions): Promise<void>;
};

export interface HostCollectorOptions {
  /** True only in production mode: the test host and F5 never sample or touch the home. */
  enabled: boolean;
  platform?: NodeJS.Platform;
  /** The open folder. Only a repository with the host report (`scripts/metrics/host.js`) is sampled for, since nothing
   * else reads the samples. */
  workspace: string | undefined;
  home: string;
  onError: (message: string) => void;
  keepCollecting?: (options: CollectOptions) => Promise<void>;
}

export function startHostCollector(opts: HostCollectorOptions): { dispose(): void } {
  const abort = new AbortController();
  const dispose = (): void => abort.abort();
  const { workspace } = opts;
  if (!opts.enabled || (opts.platform ?? process.platform) !== 'win32' || !workspace || !fs.existsSync(path.join(workspace, 'scripts', 'metrics', 'host.js'))) {
    return { dispose };
  }
  const run = opts.keepCollecting ?? collector.keepCollecting;
  void run({ dir: collector.hostDir(opts.home), signal: abort.signal, log: opts.onError }).catch((e: unknown) =>
    opts.onError(`host-collector: stopped (${e instanceof Error ? e.message : String(e)})`),
  );
  return { dispose };
}
