'use strict';

/*
 * The dispatch-* label names the kit's hooks use (bw-mhaj). The kit ships as plain JS with no build step, so it cannot
 * import src/dispatch/conventions.ts; instead this is the ONE place the kit spells a label, and
 * src/test/suite/dispatch/labelParity.test.ts asserts each entry equals its LABEL_* constant there. A kit hook
 * imports from here and never writes a 'dispatch-...' literal of its own.
 */

const LABELS = {
  LABEL_RUNNING: 'dispatch-running',
  LABEL_VERIFYING: 'dispatch-verifying',
  LABEL_MERGING: 'dispatch-merging',
  LABEL_PARKED: 'dispatch-parked',
  LABEL_QUEUED: 'dispatch-queued',
  LABEL_CLEANUP_PENDING: 'dispatch-cleanup-pending',
};

/** The prefix every dispatch label shares. */
const DISPATCH_LABEL_PREFIX = 'dispatch-';

module.exports = { ...LABELS, LABELS, DISPATCH_LABEL_PREFIX };
