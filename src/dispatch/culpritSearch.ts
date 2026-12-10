/**
 * A culprit search is one run (bw-dtux, docs/design/checks.md "The main row"): `check: culprit`, one step per commit tested,
 * one log holding every step's output. `bisectCulprits` asks for a commit's result through `BisectDeps.run`; this gives it
 * a `run` that tests the commit in a clean checkout as a step of the search's run, so the Checks view shows the search as a
 * running row ("step 3 of 3: test a1b2c3d") and the finished search keeps its log. The run is made at the first commit
 * tested, so a search with nothing to bisect leaves no record. No `vscode` import.
 */

import type { BisectDeps } from './culprit';
import { pruneRunsQuietly, RunHandle } from './runRecord';
import { GitVerifyOptions, runInCleanCheckout, runsDir } from './verifyWorkspace';

export const CULPRIT_CHECK = 'culprit';

/** The step's name: the commit tested. */
export const culpritStepName = (sha: string): string => `test ${sha.slice(0, 7)}`;

/**
 * Runs `search` with a `run` for `BisectDeps` whose every call is a step of one culprit-search run, and ends that run
 * when `search` does: passed when it finished (a step whose tests failed is a bad commit, not a failed search), could not
 * run when it threw.
 */
export async function withCulpritSearch<T>(
  repo: string,
  tag: string,
  search: (run: BisectDeps['run']) => Promise<T>,
  options: GitVerifyOptions = {},
): Promise<T> {
  const dir = await runsDir(repo).catch(() => undefined);
  let handle: RunHandle | undefined;
  const run: BisectDeps['run'] = async (sha, commands) => {
    handle ??= dir ? new RunHandle(dir, { check: CULPRIT_CHECK, source: CULPRIT_CHECK }) : undefined;
    const clean = (stream?: (chunk: string) => void) => runInCleanCheckout(repo, sha, commands, { ...options, ...(stream ? { stream } : {}) }, tag);
    if (!handle) {
      return clean();
    }
    let outcome: Awaited<ReturnType<typeof clean>> | undefined;
    await handle.command(culpritStepName(sha), async (onOutput) => {
      outcome = await clean(onOutput);
      return { exitCode: outcome.failingTests.length > 0 || outcome.failedCommands.length > 0 ? 1 : 0, output: '' };
    });
    return { ...outcome!, runId: handle.id, logPath: handle.logPath };
  };
  try {
    const result = await search(run);
    handle?.finish('passed');
    return result;
  } catch (e) {
    handle?.couldNotRun(e instanceof Error ? e.message : String(e));
    throw e;
  } finally {
    if (dir && handle) {
      await pruneRunsQuietly(dir);
    }
  }
}
