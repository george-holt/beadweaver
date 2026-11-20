'use strict';
// The explainer film's demo workspace (bw-zdzd.2, bw-yhez): Dale's workspace (scripts/demo/dale/seed.js createDaleWorkspace,
// its basic git repo, session cap and dispatch-policy profile) holding the epic the spec-driven sequence plans (spec.js:
// "Hello, visitor", eight pieces), plus the one thing Dale's cut lacked -- cost data on the bead the film merges, so its
// decision screen's Bill shows tokens and dollars rather than nothing.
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
const spec = require('./spec.js');
const { seed, BD } = require('../../seed-bw-demo.js');

/** The explainer's agents at once: the plan has three roots, so Sling epic starts three pieces (bw-kcmp; Dale's own cap stays 2). */
const SESSION_CAP = 3;
/** The bead the film's decision screen merges: piece 1, Parse arguments (the one that hands off and passes; spec.js). */
const MERGE_BEAD = `${spec.EPIC_ID}.1`;
/** The bead that asks its question in section 6 and stays Working: piece 3, Say goodbye (its question is Dale's farewell one). */
const ASK_BEAD = `${spec.EPIC_ID}.3`;
/** The bead already landed when the film opens, so the Now tab's Done column is not empty in Awareness (bw-jewa). */
const LANDED_BEAD = 'demo-spec';
/** The open bead, outside the epic, that the landed one unblocked: Done's "unblocked" line names it (bw-jewa). */
const UNBLOCKED_BEAD = 'demo-outline';
/** The [review] README, the end of the chain: piece 8. */
const README_BEAD = `${spec.EPIC_ID}.8`;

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

/**
 * Awareness (script.md section 6, 5:09) shows the Dispatch panel's Now tab, whose Done column lists beads that landed in
 * the last 4 h with what each unblocked (src/dispatch/model/landed.ts). Nothing has merged by then (Merge is section 7), so
 * the seed lands one: the spec bead, closed as the film opens, which one open bead outside the epic waited on, so Done
 * reads "unblocked demo-outline". The epic keeps its three Ready and five Blocked; the workspace now has four Ready.
 * It is not a child of the epic, so the epic's eight pieces and their counts are unchanged (bw-jewa).
 */
function seedLanded(dir) {
  bd(dir, 'create', 'Write docs/spec.md', '--id', LANDED_BEAD, '--type', 'task', '--priority', '2', '--description', 'The spec the plan was drawn from; it landed before the plan.', '--acceptance', 'docs/spec.md lists what done looks like.');
  // The three roots are Working by 5:09 and Done names only beads that are still open (landed.ts), so the spec's
  // unblocked line is carried by one open bead of its own, outside the epic: it is the only thing the landing left ready.
  bd(dir, 'create', 'Draft the README outline', '--id', UNBLOCKED_BEAD, '--type', 'task', '--priority', '3', '--description', 'Waited on the spec; ready now.', '--acceptance', 'The outline lists the README sections.');
  bd(dir, 'dep', 'add', UNBLOCKED_BEAD, LANDED_BEAD);
  bd(dir, 'close', LANDED_BEAD, '--reason', 'Landed: the spec the plan was drawn from.');
}

/**
 * The epic /plan-epic creates from docs/spec.md on the film's yes (spec.js: eight pieces, three roots) in `dir`,
 * with {@link SEEDED_USAGE} as the merged bead's `dispatch_usage`; returns `{ epic, children, mergeBead }`.
 */
function seedExplainer(dir) {
  spec.clearBeads(dir);
  const seeded = spec.importEpic(dir);
  // A JSON string, as a session end writes it (sessionEndChain.ts recordUsage); bd merges it into the bead's metadata.
  bd(dir, 'update', MERGE_BEAD, '--set-metadata', `dispatch_usage=${JSON.stringify(SEEDED_USAGE)}`);
  seedLanded(dir);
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
  writeExplainerProfile: (profile, opts) => dale.writeDaleProfile(profile, { sessionCap: SESSION_CAP, ...opts }),
  readGlobalState: dale.readGlobalState,
  POLICY_ACK_KEY: dale.POLICY_ACK_KEY,
  SESSION_CAP,
  EPIC_ID: spec.EPIC_ID,
  MERGE_BEAD,
  ASK_BEAD,
  README_BEAD,
  LANDED_BEAD,
  UNBLOCKED_BEAD,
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
  console.log(`  ${spec.EPIC_ID} (epic) and its eight children, as the spec session's yes creates them; ${MERGE_BEAD} carries $${SEEDED_USAGE.total_cost_usd.toFixed(2)} of seeded usage for its Bill`);
  if (profile) {
    if (!home) throw new Error('--profile needs --home (the BEADWEAVER_HOME holding the session cap)');
    dale.writeDaleProfile(profile, { home, workspace, sessionCap: SESSION_CAP });
    console.log(`Profile: ${profile} (maxSessions ${SESSION_CAP}, dispatch policy acknowledged); BEADWEAVER_HOME: ${home}`);
  }
}
