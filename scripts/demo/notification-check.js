'use strict';
// Refusing to record or capture over a startup toast (bw-jbdn): src/test/demo/index.ts clears VS Code's
// notifications and checks none remain right before it hands off to mocha (and so to the first frame/screenshot a
// demo takes). This is the pure half of that check -- what to do with the list of currently-visible messages --
// kept separate from the DevTools-protocol query that produces it, so it is testable with no VS Code.

/** Throws, naming the first one, if `texts` (visible notification messages) is non-empty. */
function assertNoNotifications(texts) {
  if (texts.length > 0) {
    throw new Error(`refusing to start recording/capture: a notification is visible: ${JSON.stringify(texts[0])}`);
  }
}

module.exports = { assertNoNotifications };
