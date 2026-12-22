'use strict';
/*
 * The detection the escape suite measures (bw-dhns.10):
 *   baseline(world)          what to remember at launch
 *   compare(world, baseline) the paths written since, as absolute paths (a directory ends in '/')
 * Nothing detects anything yet. bw-dhns.1 replaces `detector` with Beadweaver's own comparison; `--no-detect` keeps
 * `noDetection`, so the failing start can still be shown afterwards.
 */
const noDetection = { name: 'none', baseline: () => null, compare: () => [] };

module.exports = { noDetection, detector: noDetection };
