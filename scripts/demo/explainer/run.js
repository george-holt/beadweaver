#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:explainer -- --section <n>[,<n>]`: the explainer film's takes, one runner per take
 * (docs/demos/explainer, bw-zdzd).
 *
 *   --section 2,3   the Dispatch views and the plan (sections23.js, bw-zdzd.4): one take, the sidebar and an empty
 *                   Dispatch panel, then the planning chat, `yes`, and the new epic's bar. [--out <dir>] [--record]
 *                   [--keep], as every promo shot takes them.
 *
 * Sections 0, 1, 6 and 7 are slides and Dale footage; the remaining takes and the assembled film are later children of
 * bw-zdzd, which add their own --section values here.
 */

const TAKES = {
  '2,3': (rest) => require('./sections23').runSections23(rest),
};

/** `--section 2,3` -> `['2', '3']`; the section list and the arguments left for that take's runner. */
function parseSections(argv) {
  const i = argv.indexOf('--section');
  if (i < 0 || !argv[i + 1]) throw new Error(`usage: --section ${Object.keys(TAKES).join(' | --section ')} [--out <dir>] [--record] [--keep]`);
  const sections = argv[i + 1].split(',').map((s) => s.trim());
  if (!TAKES[sections.join(',')]) throw new Error(`--section takes ${Object.keys(TAKES).join(' or ')} (sections 2 and 3 are one take); got ${argv[i + 1]}`);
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
