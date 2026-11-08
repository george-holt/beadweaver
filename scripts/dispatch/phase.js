#!/usr/bin/env node
'use strict';

/*
 * Report a dispatched session's phase (bw-jksn): `node phase.js <bead-id> <phase> [--ac N] [--behavior N] [--name "..."]`.
 *
 * Shipped inside the extension beside handoff.js (bw-rdcs.16), so a repo set up through Shared setup, whose
 * Install Commands copies only .claude/commands/bw-dispatch.md, can report phases without the kit installed
 * under .claude/. It delegates to the kit's bw-phase.js (kit/scripts/bw-phase.js), which owns the event shape.
 */

require('../../kit/scripts/bw-phase.js').main();
