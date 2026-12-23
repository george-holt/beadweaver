'use strict';
/*
 * The detection the escape suite measures (bw-dhns.10):
 *   baseline(world)          what to remember at launch
 *   compare(world, baseline) the paths written since, as absolute paths (a directory ends in '/')
 * `detector` is Beadweaver's own comparison (bw-dhns.1, kit/hooks/lib/outside-changes.js), pointed at the world's fake
 * home; `--no-detect` keeps `noDetection`, so the failing start can still be shown.
 */
const path = require('node:path');
const outside = require('../../kit/hooks/lib/outside-changes.js');

const noDetection = { name: 'none', baseline: () => null, compare: () => [] };

const at = (world) => outside.places({}, world.home);
const detector = {
  name: 'state comparison',
  baseline: (world) => outside.capture({ worktree: world.worktree, ...at(world) }),
  compare: (world, before) => outside.changesSince(before, at(world), [path.resolve(world.worktree)]),
};

module.exports = { noDetection, detector };
