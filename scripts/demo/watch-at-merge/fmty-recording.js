'use strict';
/*
 * The record script of bw-fmty, a real UI fix in this repo ("in a narrow epic lane the header's 'N / M done' is drawn
 * over the bar"), for `npm run demo:record` (scripts/demo/record.js). demo:watch-at-merge records it and then reviews
 * that recording on the decision page. The clips are numbered as the fix's own acceptance criteria: 2, the narrow lane,
 * and 4, the wide one.
 */
const { execFileSync } = require('node:child_process');
const { BD } = require('../../seed-bw-demo.js');

/** One epic with a one-card lane (one child open, twelve closed) and one with a wide lane (five open). */
async function setup({ workspace }) {
  const bd = (...args) => execFileSync(BD, args, { cwd: workspace, encoding: 'utf8' }).trim();
  const epic = (id, title, children, closed) => {
    bd('create', '--id', id, '--title', title, '--description', title, '--acceptance', '1. Every child is closed', '-t', 'epic', '-p', '0', '--silent');
    for (let i = 1; i <= children; i++) {
      const child = `${id}.${i}`;
      bd('create', '--id', child, '--title', `${title}: step ${i}`, '--description', 'A step.', '--acceptance', '1. The step is done', '-t', 'task', '-p', '0', '--silent');
      bd('update', child, '--parent', id);
      if (i <= closed) bd('close', child, '--reason', 'done');
    }
  };
  epic('demo-narrow', 'Rank the beads by how much work each one frees', 13, 12);
  epic('demo-wide', 'Review a change by watching it', 7, 2);
  // Several steps waiting on the same one sit side by side, which is what makes this lane wide.
  for (const i of [4, 5, 6, 7]) bd('dep', 'add', `demo-wide.${i}`, 'demo-wide.3');
  // bd's automatic export is throttled, so the last writes may not be in the file the extension reads: write it now.
  bd('export', '-o', '.beads/issues.jsonl');
}

const GRAPH = "(() => { const b = [...document_.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Graph'); if (!b) throw new Error('no Graph button'); b.click(); return 'Graph'; })()";
const head = (id) => `(() => { const h = document_.querySelector('main.graph .dep-box.strip[data-epic="${id}"]'); if (!h) throw new Error('no lane for ${id}'); h.scrollIntoView({ block: 'center', inline: 'center' }); return h.offsetWidth + 'px wide'; })()`;

module.exports = {
  panel: { open: 'beadweaver.openDispatch', expect: 'Graph' },
  setup,
  criteria: [
    { criterion: 2, steps: [{ eval: GRAPH }, { wait: 2500 }, { eval: head('demo-narrow') }, { wait: 2500 }] },
    { criterion: 4, steps: [{ eval: head('demo-wide') }, { wait: 3000 }] },
  ],
};
