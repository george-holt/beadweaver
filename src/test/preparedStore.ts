/**
 * A test's fresh bead store, from a prepared copy instead of a `bd init` per test (bw-jnuc).
 *
 * `bd init` costs 6-12 s a call and the integration tier runs it in a dozen suites. The kit's helper runs the
 * real init once per (bd binary, arguments, git setup) and copies what it wrote into each caller's directory;
 * every caller still gets a store of its own. It is the same module the kit and script tests use, reached from
 * here because kit/ requires nothing outside itself. A test that is about store setup itself (server mode,
 * external, stealth, version facts) keeps calling `bd init` directly: those flags are never copied anyway.
 * See docs/testing.md, "A test gets its bead store from a prepared copy".
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const kit = require('../../kit/test/prepared-store.js') as {
  initStore(initArgs: string[], opts?: { cwd?: string; env?: NodeJS.ProcessEnv; [k: string]: unknown }): { copied: boolean };
};

/** What `bd init <initArgs>` does in `opts.cwd`, as a copy of a prepared store; `initArgs` are the arguments after `init`. */
export function initPreparedStore(initArgs: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; [k: string]: unknown } = {}): { copied: boolean } {
  return kit.initStore(initArgs, opts);
}
