/**
 * Poll `read` until it returns `expected` or `timeoutMs` passes, then return the last value read.
 * For counts the editor updates asynchronously (open tabs): a fixed sleep passes on an idle machine and
 * misses the update under load (bw-azay). The caller still asserts on the returned value, so a count that
 * never arrives, or overshoots, still fails.
 */
export async function settledAt<T>(read: () => T, expected: T, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = read();
  while (value !== expected && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
    value = read();
  }
  return value;
}
