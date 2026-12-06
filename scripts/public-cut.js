'use strict';

/*
 * The gate before the cut (bw-vbsy.8): the rewritten history (public-history.js's output) is scanned for secrets and
 * personal details, and the cut does not go on while any finding has no recorded decision.
 *
 *   node scripts/public-cut.js --repo <rewritten history> --private <private.json> [--decisions <file>] [--report <dir>] [--ref main]
 *
 * Exit 0 prints "ready to cut"; exit 1 names every undecided finding on stderr and writes findings.json and images.txt
 * to --report. It pushes nowhere: the later steps of the cut (bw-vbsy.13) run only after this exits 0. A finding is
 * never waved through by this script: it is decided by the user, in the decisions file (see history-scan.js).
 */

const { scanAndCheck, parseArgs, describe } = require('./history-scan');

function main(argv) {
  const opt = parseArgs(argv);
  if (!opt.report) throw new Error('--report <dir> is required: the findings are written there for the user to read');
  const { result, undecided } = scanAndCheck(opt);
  if (undecided.length) {
    process.stderr.write(`the cut stops: ${undecided.length} of ${result.findings.length} findings have no valid decision (see ${opt.report}/findings.json)\n`);
    for (const u of undecided) process.stderr.write(`  ${describe(u.finding)}  [${u.problem}]\n`);
    process.stderr.write('Each needs {"id", "decision": "accepted", "reason": "<the user\'s reason>"} in the decisions file.\n');
    process.exit(1);
  }
  process.stdout.write(`ready to cut: ${result.commits} commits scanned, ${result.findings.length} findings all decided; ${result.images.length} images listed in ${opt.report}/images.txt for a check by eye\n`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}

module.exports = { main };
