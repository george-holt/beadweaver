/**
 * Remembers what `beadsFolder()` worked out (bw-caec). It runs on every cockpit refresh and has 125 call sites, and each
 * call read the project settings file synchronously on the extension host thread: a read that blocked froze every
 * extension in the window (VS Code's own freeze profile exthost-576cde, 8.3 s inside it).
 *
 * The answer depends only on its key (the workspace folder, the `beadweaver.repository.path` setting, and the
 * settings-write generation from `projectSettingsGeneration`), so it is served from memory until the key changes. The
 * `maxAgeMs` bound is only for an edit made outside Beadweaver (the user changing settings.json in an editor), which no
 * write here announces.
 */
export class RootMemo {
  private entry: { key: string; value: string; at: number } | undefined;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxAgeMs = 30_000,
  ) {}

  get(key: string, compute: () => string): string {
    const now = this.now();
    if (this.entry && this.entry.key === key && now - this.entry.at < this.maxAgeMs) {
      return this.entry.value;
    }
    const value = compute();
    this.entry = { key, value, at: now };
    return value;
  }
}
