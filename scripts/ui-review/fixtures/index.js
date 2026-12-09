'use strict';
/**
 * Every screen's fixtures in one registry, for the MCP server: the Gates page's (gates.js) and the bead panel's Runs list
 * (beadRuns.js, bw-vezu). A fixture that names a `screen` is for that screen only; one that names none is the Gates page's.
 */
const gates = require('./gates.js');
const beadRuns = require('./beadRuns.js');

const FIXTURES = { ...gates.FIXTURES, ...beadRuns.FIXTURES };

function applyFixture(workspace, home, name) {
  return name in beadRuns.FIXTURES ? beadRuns.applyFixture(workspace, home, name) : gates.applyFixture(workspace, home, name);
}

module.exports = { FIXTURES, applyFixture };
