#!/usr/bin/env node
'use strict';
/**
 * Edge gallery and quality metrics (bw-gkqm.2): measurement before change. Routes every edge of a
 * fixed set of fixtures (today's demo graph plus deliberate stress cases) with the real
 * `routeEdges`, scores each fixture with `edgeMetrics.scoreFixture`, and renders it to a PNG so the
 * numbers can be read against a picture. No routing behaviour changes here.
 *
 *   npm run edges:gallery
 *
 * Reads the compiled `out/` (run `npm run compile:tests` first — the `edges:gallery` script does
 * this itself). Writes `test-results/edge-gallery/<fixture>.png` and
 * `test-results/edge-gallery/scores.json` (both gitignored).
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const { CARD_H, CARD_W } = require('../../out/views/dispatchGraphModel');
const { routeEdges } = require('../../out/views/dispatchEdges');
const { computeJumps, pathWithJumps } = require('../../out/views/edgeJumps');
const { scoreFixture } = require('../../out/views/edgeMetrics');
const { buildEdgeFixtures } = require('../../out/test/fixtures/edges/fixtures');

const OUT_DIR = path.join(__dirname, '..', '..', 'test-results', 'edge-gallery');
const PAD = 16;

/** The box every card and every route's control points fit in (bw-gkqm.9: a backward loop can run past the cards on any side, and a canvas sized to the cards alone cropped it out of the picture). */
function bounds(cards, routes) {
  let x0 = 0;
  let y0 = 0;
  let x1 = 0;
  let y1 = 0;
  for (const c of cards.values()) {
    x1 = Math.max(x1, c.x + CARD_W);
    y1 = Math.max(y1, c.y + CARD_H);
  }
  for (const r of routes.values()) {
    for (const s of r.segments) {
      for (const p of [s.p0, s.p1, s.p2, s.p3]) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
    }
  }
  return { x: x0 - PAD, y: y0 - PAD, width: x1 - x0 + 2 * PAD, height: y1 - y0 + 2 * PAD };
}

function renderSvg(fixture) {
  const rects = [...fixture.cards].map(
    ([id, c]) => `<rect x="${c.x}" y="${c.y}" width="${CARD_W}" height="${CARD_H}" rx="4" fill="#1e1e1e" stroke="#3c3c3c"><title>${id}</title></rect>`,
  );
  const edges = fixture.edges.filter((e) => fixture.cards.has(e.from) && fixture.cards.has(e.to));
  const routes = routeEdges(edges, fixture.cards);
  const { x, y, width, height } = bounds(fixture.cards, routes);
  const jumps = computeJumps(routes);
  const paths = edges.map((e) => {
    const key = `${e.from}>${e.to}`;
    const d = pathWithJumps(key, routes.get(key), jumps);
    return `<path d="${d}" fill="none" stroke="#4fc1ff" stroke-width="1.5"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}"><rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#0f0f0f"/>${rects.join('')}${paths.join('')}</svg>`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const fixtures = buildEdgeFixtures();
  const scores = [];
  for (const fixture of fixtures) {
    const svg = renderSvg(fixture);
    await sharp(Buffer.from(svg)).png().toFile(path.join(OUT_DIR, `${fixture.name}.png`));
    scores.push(scoreFixture(fixture.name, fixture.cards, fixture.edges));
    console.log(`${fixture.name}: ${JSON.stringify(scores[scores.length - 1])}`);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'scores.json'), `${JSON.stringify(scores, null, 2)}\n`);
  console.log(`wrote ${fixtures.length} PNG(s) and scores.json to ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
