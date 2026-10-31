/**
 * What a cockpit page is sent on a store change (bw-mysd.2): only what differs from the last model it was
 * given, and, after a failed read, the last good model marked stale rather than a bare message -- a `message`
 * makes the page unmount every component and lose zoom, expanded chains, level, Peek and scroll.
 *
 * `DispatchStore` still unsets `model` while a read has failed (store.ts); the panels keep the last good
 * model here themselves.
 */
export class PostGate<M extends { type: string }> {
  private lastKey: string | undefined;
  private good: M | undefined;

  /**
   * `fresh`: the model message built from the store now, or undefined when the store has none. `describe`: the
   * text for the page when there is nothing good to keep. Returns the message to post, or undefined when the
   * page already has exactly this.
   */
  next(
    fresh: M | undefined,
    error: unknown,
    describe: (error: unknown) => string,
    message: (text: string) => M,
    stale: (good: M, text: string) => M,
  ): M | undefined {
    let out: M;
    if (fresh) {
      this.good = fresh;
      out = fresh;
    } else if (this.good) {
      out = stale(this.good, error ? describe(error) : 'Reading beads…');
    } else {
      out = message(error ? describe(error) : 'Reading beads…');
    }
    const key = JSON.stringify(out);
    if (key === this.lastKey) {
      return undefined;
    }
    this.lastKey = key;
    return out;
  }

  /** The page was reloaded (it says `ready` again) and holds nothing: the next message is sent whatever it is. */
  reset(): void {
    this.lastKey = undefined;
  }
}
