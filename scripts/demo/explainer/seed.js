'use strict';
// The explainer film's demo workspace (bw-zdzd.2): sections 2-5 are Dale's beats, so it is Dale's workspace
// (scripts/demo/dale/seed.js, reused as-is) plus the one thing Dale's cut lacked -- cost data on the bead the film
// merges, so its decision screen's Bill shows tokens and dollars rather than nothing.
//   node scripts/demo/explainer/seed.js [path-to-bw-demo] [--profile <dir>] [--home <dir>]
// Same arguments as Dale's seed: without a path, builds a fresh workspace and keeps it; with one, reseeds that bw-demo.
//
// Why seed it: the Bill's tokens and dollars are the bead's `dispatch_usage` metadata (src/dispatch/bill.ts usageOf),
// which a session end writes only from a real Claude transcript (src/dispatch/sessionEndChain.ts recordUsage) -- a
// scripted demo session has none, so nothing ever overwrites the seeded value. Wall-clock and human interactions need
// no seeding: Sling, the handoff and the Ask form record them during the take as they would for real.
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dale = require('../dale/seed.js');
const { seed, BD } = require('../../seed-bw-demo.js');

/** The bead the film's decision screen merges: Dale's [review] README bead (scripts/demo/dale/sections.js REVIEW_BEAD). */
const MERGE_BEAD = `${dale.EPIC_ID}.3`;

/**
 * What a short single-file docs bead costs a real dispatched Opus session, in DispatchUsage's shape
 * (src/dispatch/capacity.ts): mostly cache reads, as every real session's is.
 */
const MODEL = 'claude-opus-5-5';
const PER_MODEL = { input_tokens: 2_140, output_tokens: 6_380, cache_read_input_tokens: 412_600, cache_creation_input_tokens: 38_450, cost_usd: 1.37 };
const SEEDED_USAGE = {
  total_cost_usd: PER_MODEL.cost_usd,
  input_tokens: PER_MODEL.input_tokens,
  output_tokens: PER_MODEL.output_tokens,
  cache_read_input_tokens: PER_MODEL.cache_read_input_tokens,
  cache_creation_input_tokens: PER_MODEL.cache_creation_input_tokens,
  per_model: { [MODEL]: PER_MODEL },
};

const bd = (cwd, ...args) => execFileSync(BD, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Dale's beads in `dir`, with {@link SEEDED_USAGE} as the merged bead's `dispatch_usage`; returns `{ epic, children, mergeBead }`. */
function seedExplainer(dir) {
  const seeded = dale.seedDale(dir);
  // A JSON string, as a session end writes it (sessionEndChain.ts recordUsage); bd merges it into the bead's metadata.
  bd(dir, 'update', MERGE_BEAD, '--set-metadata', `dispatch_usage=${JSON.stringify(SEEDED_USAGE)}`);
  return { ...seeded, mergeBead: MERGE_BEAD };
}

/** A fresh isolated bw-demo holding the explainer's beads: `{ path, root, runId, store, cleanup }`, as createDaleWorkspace's. */
function createExplainerWorkspace() {
  const ws = dale.createDaleWorkspace();
  try {
    seedExplainer(ws.path);
  } catch (e) {
    ws.cleanup();
    throw e;
  }
  return ws;
}

module.exports = {
  seedExplainer,
  createExplainerWorkspace,
  writeExplainerProfile: dale.writeDaleProfile,
  readGlobalState: dale.readGlobalState,
  POLICY_ACK_KEY: dale.POLICY_ACK_KEY,
  SESSION_CAP: dale.SESSION_CAP,
  EPIC_ID: dale.EPIC_ID,
  MERGE_BEAD,
  SEEDED_USAGE,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const take = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : path.resolve(args.splice(i, 2)[1]);
  };
  const profile = take('--profile');
  const home = take('--home');
  let workspace;
  if (args[0]) {
    workspace = path.resolve(args[0]);
    seed(workspace, 'basic');
    seedExplainer(workspace);
  } else {
    workspace = createExplainerWorkspace().path; // kept: the caller records in it
  }
  console.log(`Explainer workspace: ${workspace}${args[0] ? '' : ' (its Dolt server keeps running: bd dolt stop there stops it)'}`);
  console.log(`  ${dale.EPIC_ID} (epic) and its three children, as the planning chat's yes creates them; ${MERGE_BEAD} carries $${SEEDED_USAGE.total_cost_usd.toFixed(2)} of seeded usage for its Bill`);
  if (profile) {
    if (!home) throw new Error('--profile needs --home (the BEADWEAVER_HOME holding the session cap)');
    dale.writeDaleProfile(profile, { home, workspace });
    console.log(`Profile: ${profile} (maxSessions ${dale.SESSION_CAP}, dispatch policy acknowledged); BEADWEAVER_HOME: ${home}`);
  }
}
