'use strict';

/*
 * The journal for the metrics scripts (bw-kszn events, bw-puau measurements). `bd export` and `bd list` rows do not
 * carry what lives in `<beads dir>/bw-events/`, so a script lays it back over its rows: events as comments (its own
 * parsing is unchanged), measurements over `metadata` (a journaled value wins; a bead not yet converted keeps its own).
 * No layout knowledge lives here: this re-exports the kit's one reader and one writer (kit/hooks/lib).
 */

const { beadsDirOf } = require('../../kit/hooks/lib/local-events');
const reader = require('../../kit/hooks/lib/journal-reader');

/** `rows` with each bead's local events appended as comments and its journaled measurements laid over its metadata. */
function withLocalEvents(rows, beadsDir) {
  return reader.withMeasurements(reader.withEvents(rows, beadsDir), beadsDir);
}

module.exports = {
  beadsDirOf,
  localEventTexts: reader.eventTexts,
  withLocalEvents,
  withMeasurements: reader.withMeasurements,
};
