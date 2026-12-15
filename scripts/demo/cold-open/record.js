#!/usr/bin/env node
'use strict';

/*
 * Records the cold open's own footage (bw-ysqd), the shots the explainer's takes cannot give at one steady 1.4x crop:
 *
 *   npm run demo:cold-open-spec [-- --scene spec|questions] [--record] [--out <dir>] [--hold <seconds>] [--font <size>]
 *
 *   spec        (default) docs/spec.md as its preview alone, full width: no source editor, no terminal beside it
 *   questions   the agent's two questions, answered, in a terminal drawn large (scripts/demo/explainer/spec-chat.js)
 *
 * A dry run (no --record) drives the scenario off screen and writes only evidence. --record places the window on the primary
 * screen at the explainer's frame shape and films it, so the screen is in use for the take: do not touch it. The scenarios are
 * src/test/demo/coldOpenSpec.demo.ts and coldOpenQuestions.demo.ts. The recording and its evidence land in
 * docs/demos/cold-open/footage/<scene>/ by default.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DALE_STORE } = require('../dale/seed.js');
const spec = require('../explainer/spec.js');
const { WINDOW_SHAPE } = require('../explainer/frame.js');
const { takeSettings } = require('../explainer/sections23.js');

const FOOTAGE = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'cold-open', 'footage');
/** The preview's text size: the preview now spans the window, so its lines need to be larger than beside an editor to read at film size. */
const PREVIEW_FONT_SIZE = 34;
/** The terminal's text size, for the same reason: the explainer's take leaves it small and zooms in on it. */
const TERMINAL_FONT_SIZE = 30;

const SCENES = {
  spec: { demoScript: 'coldOpenSpec.demo.js', hold: 10, settings: (font) => ({ 'markdown.preview.fontSize': font ?? PREVIEW_FONT_SIZE }) },
  questions: { demoScript: 'coldOpenQuestions.demo.js', hold: 3, settings: (font) => ({ 'terminal.integrated.fontSize': font ?? TERMINAL_FONT_SIZE }) },
};

/** The workspace with the small spec in docs/spec.md (the spec scene), and nothing else of the film's. */
function seedSpec(demo) {
  fs.mkdirSync(path.join(demo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(demo, 'docs', 'spec.md'), spec.SPEC);
  return {};
}

/** The questions scene needs no spec on disk: the scripted session writes none before its last stage, which this scene never reaches. */
function seedQuestions(demo) {
  spec.clearBeads(demo);
  fs.rmSync(path.join(demo, 'docs', 'spec.md'), { force: true });
  return {};
}

function parseArgs(argv) {
  const a = { scene: 'spec', record: false, out: undefined, hold: undefined, font: undefined, keep: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--record') a.record = true;
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--scene') a.scene = argv[++i];
    else if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--hold') a.hold = Number(argv[++i]);
    else if (argv[i] === '--font') a.font = Number(argv[++i]);
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--scene spec|questions] [--record] [--out <dir>] [--hold <seconds>] [--font <size>] [--keep]`);
  }
  if (!SCENES[a.scene]) throw new Error(`--scene is ${Object.keys(SCENES).join(' or ')}, not ${a.scene}`);
  return a;
}

async function main(argv) {
  const { runPromoScenario } = require('../promo/harness');
  const args = parseArgs(argv);
  const scene = SCENES[args.scene];
  const out = args.out ?? path.join(FOOTAGE, args.scene);
  const stageDir = require('../../temp-workspace').tempWorkspace('bw-cold-open-');
  try {
    await runPromoScenario({
      demoScript: scene.demoScript,
      seed: args.scene === 'spec' ? seedSpec : seedQuestions,
      env: {
        // Never the machine's own ~/.beadweaver: its notices would be in the picture (sections23.js, bw-djga).
        BEADWEAVER_HOME: path.join(stageDir, 'home'),
        BW_COLD_OPEN_HOLD: String(args.hold ?? scene.hold),
        BW_EXPLAINER_NODE: process.execPath,
        BW_EXPLAINER_SPEC_CHAT: path.join(__dirname, '..', 'explainer', 'spec-chat.js'),
        BW_EXPLAINER_STAGE_FILE: path.join(stageDir, 'stage'),
      },
      settings: { ...takeSettings({ record: args.record }), ...scene.settings(args.font) },
      shape: WINDOW_SHAPE,
      out,
      record: args.record,
      keep: args.keep,
      store: DALE_STORE,
    });
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
  console.log(`cold open ${args.scene}: wrote ${out}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}

module.exports = { main, seedSpec, seedQuestions, parseArgs, PREVIEW_FONT_SIZE, TERMINAL_FONT_SIZE, SCENES };
