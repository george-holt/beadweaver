#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:explainer -- --section <n>[,<n>]`: the explainer film's takes, one runner per take
 * (docs/demos/explainer, bw-zdzd).
 *
 *   --section 2,3   the Dispatch views and the plan (sections23.js, bw-zdzd.4): one take, the sidebar and an empty
 *                   Dispatch panel, then the planning chat, `yes`, and the new epic's bar. [--out <dir>] [--record]
 *                   [--keep], as every promo shot takes them.
 *   --section 4,5,7 Sling twice, the Ask form, the verify log, the decision screen with its Bill, Merge, and section 7's
 *                   hold on the Dispatch panel (sections457.js, bw-zdzd.5). Same options.
 *
 * Sections 0, 1 and 6 are slides and Dale footage; the assembled film is a later child of bw-zdzd.
 */

const TAKES = {
  '2,3': (rest) => require('./sections23').runSections23(rest),
  '4,5,7': (rest) => require('./sections457').runSections457(rest),
};

/** `--section 2,3` -> `['2', '3']`; the section list and the arguments left for that take's runner. */
function parseSections(argv) {
  const i = argv.indexOf('--section');
  if (i < 0 || !argv[i + 1]) throw new Error(`usage: --section ${Object.keys(TAKES).join(' | --section ')} [--out <dir>] [--record] [--keep]`);
  const sections = argv[i + 1].split(',').map((s) => s.trim());
  if (!TAKES[sections.join(',')]) throw new Error(`--section takes ${Object.keys(TAKES).join(' or ')} (sections 2 and 3 are one take, as are 4, 5 and 7); got ${argv[i + 1]}`);
  return { sections, rest: [...argv.slice(0, i), ...argv.slice(i + 2)] };
}

async function main(argv) {
  const { sections, rest } = parseSections(argv);
  return TAKES[sections.join(',')](rest);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('explainer failed:', err);
    process.exit(1);
  });
}

module.exports = { main, parseSections };
