#!/usr/bin/env node
/**
 * Prints the effective mode of one gate (bw-uvke.13): `node scripts/gates/show.js <gate> [--bead <id>]`, where gate is
 * plan | launch | merge | afterMerge and the mode is human-before | human-after | sampled | automatic, alone on a line.
 *
 * It asks the built `bw` (`bw gates show`), which calls G4's reader (`effectiveGates`, src/gates/readPolicy.ts), so
 * the kit never reads the settings layers itself. BW_BIN overrides the path to the bundle (default dist/bw.js, from
 * `npm run compile`). Exit 0 and the mode on stdout; exit 2 on bad usage; exit 1 when bw cannot be run, with the reason on stderr.
 * /plan-epic runs it for `plan` (kit/commands/plan-epic.md).
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GATES = ['plan', 'launch', 'merge', 'afterMerge', 'close'];
const MODES = ['human-before', 'human-after', 'sampled', 'automatic'];

/** Runs bw and returns {mode, warnings}; throws an Error saying why it could not. */
function showGate(gate, { bead, bin, cwd } = {}) {
  const script = bin || process.env.BW_BIN || path.join(__dirname, '..', '..', 'dist', 'bw.js');
  const args = [script, 'gates', 'show', gate, ...(bead ? ['--bead', bead] : [])];
  const r = spawnSync(process.execPath, args, { cwd: cwd || process.cwd(), encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    throw new Error(`could not read the ${gate} gate via ${script}: ${(r.error && r.error.message) || r.stderr.trim() || r.stdout.trim() || `exit ${r.status}`} (run npm run compile first?)`);
  }
  const lines = r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  const mode = lines[0];
  if (!MODES.includes(mode)) { throw new Error(`bw printed "${mode}" for the ${gate} gate, not one of ${MODES.join(', ')}`); }
  return { mode, warnings: lines.slice(1) };
}

function main(argv) {
  const [gate, ...rest] = argv;
  const at = rest.indexOf('--bead');
  if (!GATES.includes(gate) || (at !== -1 && !rest[at + 1])) {
    process.stderr.write(`usage: node scripts/gates/show.js <${GATES.join('|')}> [--bead <id>]\n`);
    return 2;
  }
  try {
    const { mode, warnings } = showGate(gate, { bead: at === -1 ? undefined : rest[at + 1] });
    process.stdout.write(`${mode}\n`);
    for (const w of warnings) { process.stderr.write(`${w}\n`); }
    return 0;
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
}

if (require.main === module) { process.exitCode = main(process.argv.slice(2)); }

module.exports = { showGate, main, GATES, MODES };
