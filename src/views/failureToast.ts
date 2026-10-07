/** How an action failure is reported: a short toast, and the whole message for a details view. No `vscode` import. */

/** VS Code cuts a long error toast off with no way to read the rest, so the toast keeps to this many characters of the message. */
export const TOAST_LIMIT = 200;

export interface FailureDescription {
  toast: string;
  /** The whole message, for a document or output the user can read. */
  full: string;
  /** Whether the toast leaves something out (so the toast should offer the details). */
  hasMore: boolean;
}

export function describeFailure(what: string, id: string, message: string): FailureDescription {
  const head = `${what} ${id} failed: `;
  const hasMore = message.length > TOAST_LIMIT;
  return {
    toast: head + (hasMore ? `${message.slice(0, TOAST_LIMIT).trimEnd()}…` : message),
    full: `${head}${message}`,
    hasMore,
  };
}
