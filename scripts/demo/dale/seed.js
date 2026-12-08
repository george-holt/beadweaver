'use strict';
// The Dale cut's demo workspace (bw-dbjw.3; the recording setup at the top of docs/demos/flagship-dale/script.md).
//   node scripts/demo/dale/seed.js [path-to-bw-demo] [--profile <dir>] [--home <dir>]
// Without a path, builds a fresh workspace (createDemoWorkspace) and keeps it; with one, reseeds that bw-demo first.
// Either way the only work left in it is one epic with a "Customer value:" first paragraph and three children (.2
// blocked by .1), one criterion starting [review], all open: what /plan-epic creates once the human says yes (bw-vjtr;
// the draft-labelled variant went with bw-pyyk). Section 2's take starts from clearBeads instead, and the planning
// chat (plan-chat.js) creates the same beads on camera with importDale.
// --profile writes a VS Code user-data directory for the recording: beadweaver.lite.maxSessions 2 and the dispatch
// permission policy already acknowledged (src/dispatch/actions.ts sling), so the first Sling does not stop for it.
// --home is the BEADWEAVER_HOME whose per-project file carries the cap the extension actually enforces.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { createDemoWorkspace } = require('../../demo-workspace.js');
const { seed, BD } = require('../../seed-bw-demo.js');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');

const EXTENSION_ID = 'george-holt.beadweaver'; // package.json publisher.name: the key context.globalState is stored under
const POLICY_ACK_KEY = 'beadweaver.dispatchPolicyAcknowledged'; // src/extension.ts DISPATCH_POLICY_ACK_KEY
const SESSION_CAP = 2;
const EPIC_ID = 'demo-farewell'; // not the basic seed's demo-bye, which this replaces
// bd's own per-project Dolt server, the mode the real repo runs in (bw-tvbc, the human's call): under the embedded
// store every bd process takes the store in turn, and a 3-bead promo run measured ~5x slower start to merged.
const DALE_STORE = 'server';

const EPIC = {
  id: EPIC_ID,
  title: 'Say goodbye as well as hello',
  description:
    'Customer value: people who run greet to welcome a visitor have no way to see them off -- the app only says hello, ' +
    'so every goodbye is typed by hand.\n\n' +
    'Untracked paths: none.\n\n' +
    'A farewell() function, a --bye flag on greet.py that uses it, and a README section showing both.',
};

const CHILDREN = [
  {
    id: `${EPIC_ID}.1`,
    title: 'Add a farewell function',
    description: 'Add farewell.py with farewell(name) returning "Goodbye, <name>!", plus its own test file. Touches farewell.py and test_farewell.py only.',
    acceptance: '1. farewell("Ada") returns "Goodbye, Ada!"\n2. `python -m pytest -q test_farewell.py` passes',
  },
  {
    id: `${EPIC_ID}.2`,
    title: 'Add a --bye flag to greet',
    description: 'greet.py prints "Hello, <name>!". Add a --bye flag that prints farewell(name) instead. Touches greet.py and test_greet.py.',
    acceptance: '1. `python greet.py --bye Ada` prints `Goodbye, Ada!`\n2. `python greet.py Ada` still prints `Hello, Ada!`\n3. `python -m pytest -q` passes',
    after: `${EPIC_ID}.1`,
  },
  {
    id: `${EPIC_ID}.3`,
    title: 'Show goodbye in the README',
    description: 'README.md shows only the greeting. Add a "Saying goodbye" section with the --bye example. Touches README.md only.',
    acceptance: '1. README.md has a "Saying goodbye" section showing `python greet.py --bye Ada`\n2. [review] the README reads well to someone who has never run greet',
    // Not after .2 (bw-dbjw.5): .1 and this [review] bead are Ready and only .2 waits, so the script's section 3
    // Sling twice launches two beads, one of them the bead its decision screen merges.
  },
];

const bd = (cwd, ...args) => execFileSync(BD, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Deletes every bead in `dir`. */
function clearBeads(dir) {
  const existing = JSON.parse(bd(dir, 'list', '--all', '--json', '--limit', '0')).map((b) => b.id);
  if (existing.length) bd(dir, 'delete', ...existing, '--cascade', '--force');
}

/** Adds the Dale epic and its three open children to `dir`, in one `bd import`. */
function importDale(dir) {
  const rows = [
    { id: EPIC.id, title: EPIC.title, description: EPIC.description, issue_type: 'epic', priority: 2, status: 'open', dependencies: [] },
    ...CHILDREN.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      acceptance_criteria: c.acceptance,
      issue_type: 'task',
      priority: 2,
      status: 'open',
      dependencies: [
        { issue_id: c.id, depends_on_id: EPIC.id, type: 'parent-child' },
        ...(c.after ? [{ issue_id: c.id, depends_on_id: c.after, type: 'blocks' }] : []),
      ],
    })),
  ];
  const file = path.join(tempWorkspace('bw-dale-seed-'), 'dale.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  try {
    bd(dir, 'import', file);
  } finally {
    removeTempWorkspace(path.dirname(file));
  }
  return { epic: EPIC.id, children: CHILDREN.map((c) => c.id) };
}

/** Replaces every bead in `dir` with the Dale epic and its three children. */
function seedDale(dir) {
  clearBeads(dir);
  return importDale(dir);
}

/**
 * A fresh isolated bw-demo (createDemoWorkspace, DALE_STORE) holding only the Dale beads: `{ path, root, runId, store,
 * cleanup }`; cleanup() stops its Dolt server too.
 */
function createDaleWorkspace() {
  const ws = createDemoWorkspace({ scenario: 'basic', store: DALE_STORE });
  try {
    seedDale(ws.path);
  } catch (e) {
    ws.cleanup();
    throw e;
  }
  return ws;
}

const stateDb = (profile) => path.join(profile, 'User', 'globalStorage', 'state.vscdb');

function openState(profile) {
  const { DatabaseSync } = require('node:sqlite'); // experimental in Node 22: loaded only when a profile is touched
  fs.mkdirSync(path.dirname(stateDb(profile)), { recursive: true });
  const db = new DatabaseSync(stateDb(profile));
  // VS Code's own schema for state.vscdb (its SQLite storage), so a launch reads this file rather than replacing it.
  db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
  return db;
}

/** This extension's context.globalState in `profile`, as VS Code stores it: one JSON row keyed by the extension id. */
function readGlobalState(profile) {
  const db = openState(profile);
  try {
    const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(EXTENSION_ID);
    return row ? JSON.parse(Buffer.isBuffer(row.value) || row.value instanceof Uint8Array ? Buffer.from(row.value).toString('utf8') : row.value) : {};
  } finally {
    db.close();
  }
}

function writeGlobalState(profile, values) {
  const merged = { ...readGlobalState(profile), ...values };
  const db = openState(profile);
  try {
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(EXTENSION_ID, JSON.stringify(merged));
  } finally {
    db.close();
  }
}

/**
 * The recording's VS Code user-data directory `profile`: display settings plus beadweaver.lite.maxSessions 2, and the
 * dispatch policy recorded as acknowledged. Also writes `home`/projects/<workspace's basename>.json with sessionCap 2:
 * the extension reads its cap from there (src/settings/projectSettings.ts), so a runner passes `home` as BEADWEAVER_HOME.
 * A runner must launch VS Code with --user-data-dir `profile` directly (as run-flagship-demo.js does): extest wipes its
 * own settings directory on start, which would drop the acknowledgement.
 */
function writeDaleProfile(profile, { home, workspace, sessionCap = SESSION_CAP }) {
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.maxSessions': sessionCap,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
      },
      null,
      2,
    ),
  );
  writeGlobalState(profile, { [POLICY_ACK_KEY]: true });
  const projectKeys = require('../../../kit/hooks/lib/project-key.js');
  const settingsFile = projectKeys.projectSettingsFile(home, projectKeys.projectKey(workspace));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ gateCommands: ['python -m pytest -q'], sessionCap }, null, 2),
  );
}

module.exports = { seedDale, clearBeads, importDale, createDaleWorkspace, writeDaleProfile, readGlobalState, EPIC, CHILDREN, EPIC_ID, EXTENSION_ID, POLICY_ACK_KEY, SESSION_CAP, DALE_STORE };

if (require.main === module) (async () => {
  require('../../demo-workspace.js').bdNoTelemetry(); // bw-ttnk: the CLI run's later bd calls, as createDemoWorkspace used to set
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
    await seed(workspace, 'basic');
    seedDale(workspace);
  } else {
    workspace = createDaleWorkspace().path; // kept: the caller records in it
  }
  console.log(`Dale workspace: ${workspace}${args[0] ? '' : ' (its Dolt server keeps running: bd dolt stop there stops it)'}`);
  console.log(`  ${EPIC.id}  ${EPIC.title} (epic)`);
  for (const c of CHILDREN) console.log(`  ${c.id}  ${c.title}`);
  if (profile) {
    if (!home) throw new Error('--profile needs --home (the BEADWEAVER_HOME holding the session cap)');
    writeDaleProfile(profile, { home, workspace });
    console.log(`Profile: ${profile} (maxSessions ${SESSION_CAP}, dispatch policy acknowledged); BEADWEAVER_HOME: ${home}`);
  }
})().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
