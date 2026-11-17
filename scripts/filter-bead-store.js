'use strict';

/*
 * One-off trial (bw-dqvz): a history-filtered COPY of the bead store without the bw-event comments bw-mmfm migrated.
 * bw-mmfm deleted them from the live store, but every earlier Dolt commit still references them, which keeps
 * .beads/dolt at ~2.6 GB and makes the pre-push integrity check time out. This writes a copy whose history never had
 * them. It is not a maintenance command and it does not switch anything over (docs/design/conventions.md "Event log").
 *
 *   npm run compile:tests
 *   node scripts/filter-bead-store.js --dry-run --source <store copy>             # what would go; writes nothing
 *   node scripts/filter-bead-store.js --source <store copy> --out <new dir>       # filter, drop emptied commits, GC
 *   node scripts/filter-bead-store.js --verify --source <store copy> --out <dir>  # compare the result with the copy
 *
 * `--source` is the Dolt database directory (the one holding `.dolt`) of a COPY of the store, never the live
 * `.beads/dolt/<db>`: the script refuses a path inside a `.beads/dolt` directory or beside dolt-server pid/port/config
 * files, and refuses to finish if the source's files changed while it ran. It never pushes, fetches or pulls, and it
 * removes the copy's `origin` remote first. Phases of a run, each resumable:
 *
 *   1. copy source -> out;  2. `dolt filter-branch` deletes the migrated comments from every commit;
 *   3. find the commits that filtering left empty (and were not empty before);
 *   4. replay every other commit onto the filtered history with its original date, author and message
 *      (`dolt rebase` would drop the emptied commits but resets every date), merges kept as merges;
 *   5. make that `main`, `dolt gc`, `dolt fsck`, report sizes and timings.
 *
 * The logic is in the exported functions; main() only wires them to the command line.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { localEventSqlCondition, isLocalEvent } = require('../out/backend/localEvents');

const HASH = /^[0-9a-v]{32}$/;

// ---- dolt plumbing --------------------------------------------------------------------------------------------

function dolt(cwd, args, input) {
  const r = spawnSync('dolt', args, { cwd, input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) {
    // e.g. EOF/EPIPE when dolt exits before it has read all of `input`: say what it printed before it went.
    throw new Error(`dolt ${args.join(' ').slice(0, 120)}: ${r.error.message}\n...${String(r.stdout || '').slice(-600)}\n${String(r.stderr || '').slice(-1500)}`);
  }
  if (r.status !== 0) {
    // The query can be thousands of characters and dolt echoes it; the reason is at the end, so keep the tail.
    throw new Error(`dolt ${args.join(' ').slice(0, 120)} failed (exit ${r.status}) in ${cwd}\n...${r.stdout.slice(-600)}\n${r.stderr.slice(-1500)}`);
  }
  return r.stdout;
}

/** Rows of one query as objects. */
function rows(cwd, query) {
  const out = dolt(cwd, ['sql', '-r', 'json', '-q', query]);
  return out.trim() === '' ? [] : JSON.parse(out).rows || [];
}

/** SQL string literal: quotes and backslashes escaped, newlines kept. */
function lit(s) {
  return `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

/** The statement that deletes the migrated comments from one commit's working set. */
function deleteStatement() {
  return `DELETE FROM comments WHERE ${localEventSqlCondition('text')}`;
}

// ---- guards ---------------------------------------------------------------------------------------------------

/** Throws when `dir` looks like the live store or a store a server is attached to. */
function assertCopy(dir, label) {
  const resolved = path.resolve(dir);
  const parts = resolved.split(path.sep).map((p) => p.toLowerCase());
  for (let i = 0; i + 1 < parts.length; i++) {
    if (parts[i] === '.beads' && parts[i + 1] === 'dolt') {
      throw new Error(`${label} ${resolved} is inside a .beads/dolt directory; this script works on a copy and never on the live store`);
    }
  }
  for (const d of [resolved, path.dirname(resolved)]) {
    for (const f of ['dolt-server.pid', 'dolt-server.port', 'dolt-server-config.yaml', 'dolt-server.lock']) {
      if (fs.existsSync(path.join(d, f))) {
        throw new Error(`${label} ${resolved} sits beside ${f}; a store with a server's pid, port or config files is not a copy`);
      }
    }
  }
  return resolved;
}

/**
 * A digest of every file's relative path and size under `dir`, plus the content of small files (the manifest, repo state,
 * config): equal before and after means no data was written. Even a read-only `dolt sql` refreshes its statistics
 * directory and the journal's index cache, and bumps mtimes, so those are left out; a write grows the journal or changes
 * the manifest and is caught.
 */
function fingerprint(dir) {
  const entries = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (rel === '.dolt/stats' || rel.endsWith('.idx')) {
        continue;
      }
      if (e.isDirectory()) {
        walk(p);
      } else {
        const size = fs.statSync(p).size;
        const body = size <= 65536 ? require('crypto').createHash('sha1').update(fs.readFileSync(p)).digest('hex') : '';
        entries.push(`${rel}|${size}|${body}`);
      }
    }
  };
  walk(dir);
  return require('crypto').createHash('sha1').update(entries.join('\n')).digest('hex');
}

function dirSizeMb(dir) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(p);
      } else {
        total += fs.statSync(p).size;
      }
    }
  };
  walk(dir);
  return Math.round(total / 1024 / 1024);
}

// ---- history graph --------------------------------------------------------------------------------------------

/** Every commit with its parents and metadata, plus the head, from `dolt_log` and `dolt_commit_ancestors`. */
function readGraph(dir, ref = 'main') {
  const head = rows(dir, `SELECT DOLT_HASHOF(${lit(ref)}) AS h`)[0].h;
  const commits = new Map();
  for (const r of rows(dir, `SELECT commit_hash, committer, email, date, message FROM dolt_log(${lit(ref)})`)) {
    commits.set(r.commit_hash, { hash: r.commit_hash, committer: r.committer, email: r.email, date: r.date, message: r.message, parents: [] });
  }
  for (const r of rows(dir, 'SELECT commit_hash, parent_hash, parent_index FROM dolt_commit_ancestors ORDER BY commit_hash, parent_index')) {
    const c = commits.get(r.commit_hash);
    if (c && r.parent_hash) {
      c.parents[r.parent_index] = r.parent_hash; // the root commit has a row with no parent
    }
  }
  return { head, commits };
}

/** Parents before children, deterministic: Kahn's algorithm from the root(s). */
function topoOrder(graph) {
  const children = new Map();
  const pending = new Map();
  for (const c of graph.commits.values()) {
    pending.set(c.hash, c.parents.filter((p) => graph.commits.has(p)).length);
    for (const p of c.parents) {
      children.set(p, [...(children.get(p) || []), c.hash]);
    }
  }
  const ready = [...pending].filter(([, n]) => n === 0).map(([h]) => h).sort();
  const order = [];
  while (ready.length > 0) {
    const h = ready.shift();
    order.push(h);
    for (const ch of children.get(h) || []) {
      pending.set(ch, pending.get(ch) - 1);
      if (pending.get(ch) === 0) {
        ready.push(ch);
      }
    }
  }
  if (order.length !== graph.commits.size) {
    throw new Error('the commit graph has a cycle or a missing parent; cannot order it');
  }
  return order;
}

/**
 * Old commit hash -> hash of the same commit after filter-branch. filter-branch keeps the shape of the graph, so the two
 * graphs are walked in step from their heads along each parent index; a pair whose parent counts or dates differ means
 * the shapes diverged, and the script stops rather than guess.
 */
function lockstepMap(oldGraph, newGraph) {
  const map = new Map();
  const stack = [[oldGraph.head, newGraph.head]];
  while (stack.length > 0) {
    const [o, n] = stack.pop();
    if (map.has(o)) {
      if (map.get(o) !== n) {
        throw new Error(`commit ${o} maps to both ${map.get(o)} and ${n}`);
      }
      continue;
    }
    const oc = oldGraph.commits.get(o);
    const nc = newGraph.commits.get(n);
    if (!oc || !nc || oc.parents.length !== nc.parents.length || oc.date !== nc.date || oc.message !== nc.message) {
      throw new Error(`filtered history diverged from the original at ${o} / ${n}`);
    }
    map.set(o, n);
    oc.parents.forEach((p, i) => stack.push([p, nc.parents[i]]));
  }
  if (map.size !== oldGraph.commits.size) {
    throw new Error(`mapped ${map.size} of ${oldGraph.commits.size} commits`);
  }
  return map;
}

/**
 * The replay plan: every commit in parent-first order. `emptied` is the set of old commits with a change before filtering
 * and none after; those are dropped. Roots and merges are always kept (a merge carries ancestry even with no diff).
 */
function buildPlan(oldGraph, filteredOf, emptied) {
  return topoOrder(oldGraph).map((old) => {
    const c = oldGraph.commits.get(old);
    const keep = c.parents.length !== 1 || !emptied.has(old);
    return { old, filtered: filteredOf.get(old), parents: c.parents, keep, committer: c.committer, email: c.email, date: c.date, message: c.message };
  });
}

// ---- replay ---------------------------------------------------------------------------------------------------

/** `YYYY-MM-DD HH:MM:SS.mmm` (dolt_log, UTC) -> an ISO date dolt's --date accepts, to the millisecond. */
function isoDate(d) {
  return `${String(d).replace(' ', 'T')}Z`;
}

/**
 * SQL for one batch of kept commits. `ref(old)` is the new hash of an old commit, either a literal known from an earlier
 * batch or the user variable of one replayed earlier in this same batch. Each commit: reset the work branch to the
 * filtered commit's content, move HEAD (softly, so the content stays) to the new parent, commit with the original
 * metadata. A merge instead resets to its first new parent and merges the second without committing, then commits.
 */
function batchSql(steps, ref, indexOf) {
  // Some original commits hold a foreign-key violation (dependencies -> issues); replaying one must reproduce it, not refuse it.
  const out = ['SET @@dolt_force_transaction_commit = 1;', 'SET foreign_key_checks = 0;', "CALL DOLT_CHECKOUT('work');"];
  for (const s of steps) {
    const i = indexOf(s.old);
    const meta = `${lit(s.message)}, '--author', ${lit(`${s.committer} <${s.email}>`)}, '--date', ${lit(isoDate(s.date))}`;
    // No -A: after the soft reset the filtered commit's content is already staged, ignored tables included, and -A would
    // skip a table that dolt_ignore lists even though the original commit changed it. --allow-empty: bd wrote commits
    // that were empty to begin with (bw-tvqe.1 is one), and the plan keeps those exactly as they were.
    const commit = `CALL DOLT_COMMIT('--allow-empty', '--force', '-m', ${meta});`;
    if (s.parents.length === 2) {
      out.push(`SET @a = ${ref(s.parents[0])};`, `SET @b = ${ref(s.parents[1])};`, "CALL DOLT_RESET('--hard', @a);", "CALL DOLT_MERGE('--no-commit', @b);", commit);
    } else {
      out.push(`SET @a = ${ref(s.parents[0])};`, `CALL DOLT_RESET('--hard', ${lit(s.filtered)});`, "CALL DOLT_RESET('--soft', @a);", commit);
    }
    out.push(`SET @n_${i} = HASHOF('HEAD');`, `SELECT 'new' AS t, ${lit(s.old)} AS o, @n_${i} AS n;`);
  }
  return `${out.join('\n')}\n`;
}

/** Runs the replay, `batchSize` kept commits per dolt process, saving progress so a rerun resumes. */
function replay(dir, plan, opts = {}) {
  const batchSize = opts.batchSize || 1000;
  const log = opts.log || (() => {});
  const statePath = opts.statePath;
  const newOf = new Map(); // old hash -> new hash, for kept and dropped commits alike
  if (statePath && fs.existsSync(statePath)) {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(statePath, 'utf8')))) {
      newOf.set(k, v);
    }
  }
  const rootStep = plan[0];
  if (rootStep.parents.length !== 0) {
    throw new Error('the first commit in the plan is not a root');
  }
  if (!newOf.has(rootStep.old)) {
    newOf.set(rootStep.old, rootStep.filtered); // the filtered root is already a correct commit
    dolt(dir, ['branch', '-f', 'work', rootStep.filtered]);
  }
  const todo = plan.slice(1).filter((s) => !newOf.has(s.old));
  const indexOf = new Map(plan.map((s, i) => [s.old, i]));
  let done = 0;
  for (let at = 0; at < todo.length; ) {
    const batch = [];
    const taken = [];
    const expr = new Map(); // old -> SQL expression for its new hash while this batch runs
    const exprOf = (old) => expr.get(old) ?? (newOf.has(old) ? lit(newOf.get(old)) : null);
    while (at < todo.length && batch.length < batchSize) {
      const s = todo[at++];
      taken.push(s);
      if (s.parents.some((p) => exprOf(p) === null)) {
        throw new Error(`a parent of ${s.old} is not replayed yet; the plan is not parent-first`);
      }
      if (!s.keep) {
        expr.set(s.old, exprOf(s.parents[0])); // a dropped commit is its parent's new commit
        continue;
      }
      batch.push(s);
      expr.set(s.old, `@n_${indexOf.get(s.old)}`);
    }
    const out = batch.length > 0 ? dolt(dir, ['sql', '-r', 'csv'], batchSql(batch, exprOf, (old) => indexOf.get(old))) : '';
    const seen = new Map();
    for (const line of out.split(/\r?\n/)) {
      const m = /^new,([0-9a-v]{32}),([0-9a-v]{32})$/.exec(line);
      if (m) {
        seen.set(m[1], m[2]);
      }
    }
    for (const s of taken) {
      if (s.keep) {
        if (!HASH.test(seen.get(s.old) || '')) {
          throw new Error(`replay of ${s.old} did not report a new hash`);
        }
        newOf.set(s.old, seen.get(s.old));
        if (s.parents.length === 2) {
          // A merge's content comes from merging the replayed lineages; it must equal the filtered merge exactly.
          const differing = rows(dir, `SELECT COUNT(*) AS n FROM dolt_diff_summary(${lit(seen.get(s.old))}, ${lit(s.filtered)})`)[0].n;
          if (Number(differing) !== 0) {
            throw new Error(`merge ${s.old} replayed with different content than the filtered merge (${differing} tables differ); stopping`);
          }
        }
      } else {
        newOf.set(s.old, newOf.get(s.parents[0]));
      }
    }
    done += batch.length;
    if (statePath) {
      fs.writeFileSync(statePath, JSON.stringify(Object.fromEntries(newOf)));
    }
    log(`replayed ${done} commits (${at} of ${todo.length} planned steps)`);
  }
  return newOf;
}

/** Real tables only: views (the store has `blocked_issues`) and Dolt's own system tables have no history of their own. */
function baseTables(dir) {
  return rows(dir, "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")
    .map((r) => r[Object.keys(r).find((k) => k.startsWith('Tables_in'))])
    .filter((t) => !t.startsWith('dolt_'));
}

// ---- dry run --------------------------------------------------------------------------------------------------

/** What filtering would remove, per kind and in commits, from read-only queries over the full history. */
function dryRun(source) {
  const cond = (col) => localEventSqlCondition(col);
  const kindOf = `JSON_UNQUOTE(JSON_EXTRACT(SUBSTRING(to_text, 10), '$.kind'))`;
  const perKind = rows(
    source,
    `SELECT ${kindOf} AS kind, COUNT(DISTINCT to_id) AS comments FROM dolt_diff_comments WHERE to_text IS NOT NULL AND ${cond('to_text')} GROUP BY kind ORDER BY comments DESC`,
  );
  const total = rows(source, 'SELECT COUNT(*) AS n FROM dolt_log')[0].n;
  const touching = rows(source, 'SELECT COUNT(DISTINCT to_commit) AS n FROM dolt_diff_comments')[0].n;
  const rowOk = `((diff_type = 'added' AND ${cond('to_text')}) OR (diff_type = 'removed' AND ${cond('from_text')}) OR (diff_type = 'modified' AND ${cond('to_text')} AND ${cond('from_text')}))`;
  const tables = baseTables(source).filter((t) => t !== 'comments');
  // Commits whose only change is migrated comments. A 29-table `NOT IN (... UNION ...)` returned a wrong count on the real
  // store (257 instead of ~28k), so the other tables are subtracted one query each, in node.
  const candidates = new Set(
    rows(
      source,
      `SELECT to_commit FROM dolt_diff_comments GROUP BY to_commit HAVING SUM(NOT ${rowOk}) = 0`,
    ).map((r) => r.to_commit),
  );
  for (const r of rows(source, 'SELECT commit_hash FROM dolt_commit_ancestors WHERE parent_index = 1')) {
    candidates.delete(r.commit_hash); // a merge carries ancestry and is always kept
  }
  for (const t of tables) {
    for (const r of rows(source, `SELECT DISTINCT to_commit FROM \`dolt_diff_${t}\``)) {
      candidates.delete(r.to_commit);
    }
  }
  const onlyLocal = candidates.size;
  const atHead = rows(source, `SELECT COUNT(*) AS n FROM comments WHERE ${cond('text')}`)[0].n;
  return { commits: Number(total), commitsTouchingComments: Number(touching), commitsRemoved: Number(onlyLocal), commentsPerKind: perKind.map((r) => ({ kind: r.kind, comments: Number(r.comments) })), migratedCommentsAtHead: Number(atHead) };
}

function formatDryRun(r) {
  const lines = [`dry run, nothing written:`, `  commits in history: ${r.commits}`, `  commits that touch comments: ${r.commitsTouchingComments}`, `  commits left empty, to be removed: ${r.commitsRemoved}`, `  migrated-kind comments still at HEAD: ${r.migratedCommentsAtHead}`, `  comments that ever existed, by kind:`];
  for (const k of r.commentsPerKind) {
    lines.push(`    ${k.kind}: ${k.comments}`);
  }
  lines.push(`    total: ${r.commentsPerKind.reduce((n, k) => n + k.comments, 0)}`);
  return lines.join('\n');
}

// ---- the run --------------------------------------------------------------------------------------------------

function emptiedCommits(dir, oldGraph, filteredOf, log) {
  const emptied = new Set();
  const candidates = [...oldGraph.commits.values()].filter((c) => c.parents.length === 1);
  const countOf = (pairs) => {
    const sql = pairs.map(([tag, a, b]) => `SELECT ${lit(tag)} AS t, ${lit(b)} AS h, COUNT(*) AS n FROM dolt_diff_summary(${lit(a)}, ${lit(b)});`).join('\n');
    const m = new Map();
    for (const line of dolt(dir, ['sql', '-r', 'csv'], sql).split(/\r?\n/)) {
      const x = /^(old|new),([0-9a-v]{32}),(\d+)$/.exec(line);
      if (x) {
        m.set(`${x[1]}:${x[2]}`, Number(x[3]));
      }
    }
    return m;
  };
  for (let i = 0; i < candidates.length; i += 2000) {
    const chunk = candidates.slice(i, i + 2000);
    const pairs = [];
    for (const c of chunk) {
      pairs.push(['old', c.parents[0], c.hash], ['new', filteredOf.get(c.parents[0]), filteredOf.get(c.hash)]);
    }
    const counts = countOf(pairs);
    for (const c of chunk) {
      const before = counts.get(`old:${c.hash}`);
      const after = counts.get(`new:${filteredOf.get(c.hash)}`);
      if (before === undefined || after === undefined) {
        throw new Error(`no diff count for ${c.hash}`);
      }
      if (before > 0 && after === 0) {
        emptied.add(c.hash);
      }
    }
    log(`checked ${Math.min(i + 2000, candidates.length)} of ${candidates.length} commits for emptiness`);
  }
  return emptied;
}

function run(source, out, opts = {}) {
  const log = opts.log || ((m) => console.log(m));
  const stats = { timings: {} };
  const timed = (name, fn) => {
    const t = Date.now();
    const r = fn();
    stats.timings[name] = Math.round((Date.now() - t) / 1000);
    return r;
  };
  source = assertCopy(source, '--source');
  out = assertCopy(out, '--out');
  if (!fs.existsSync(path.join(source, '.dolt'))) {
    throw new Error(`--source ${source} is not a Dolt database directory (no .dolt)`);
  }
  const before = fingerprint(source);
  const stateDir = `${out}.work`;
  fs.mkdirSync(stateDir, { recursive: true });
  const statePath = path.join(stateDir, 'replay-state.json');
  const planPath = path.join(stateDir, 'plan.json');

  if (!fs.existsSync(path.join(out, '.dolt'))) {
    if (fs.existsSync(out) && fs.readdirSync(out).length > 0) {
      throw new Error(`--out ${out} exists and is not empty`);
    }
    timed('copy', () => fs.cpSync(source, out, { recursive: true }));
    try {
      dolt(out, ['remote', 'remove', 'origin']);
    } catch {
      // No remote in this copy.
    }
    // filter-branch rewrites only the checked-out branch; any other branch or tag would keep the comments in its history.
    const others = dolt(out, ['branch']).split(/\r?\n/).map((l) => l.replace(/^\*?\s*/, '')).filter((l) => l !== '' && l !== 'main');
    const tags = dolt(out, ['tag']).split(/\r?\n/).filter((l) => l.trim() !== '');
    if (others.length > 0 || tags.length > 0) {
      throw new Error(`the copy has branches or tags besides main (${[...others, ...tags].join(', ')}); the filter would leave them unfiltered`);
    }
    dolt(out, ['branch', '-f', 'orig', 'main']);
    stats.sizeBeforeMb = dirSizeMb(source);
    fs.writeFileSync(path.join(stateDir, 'before.json'), JSON.stringify({ sizeMb: stats.sizeBeforeMb }));
  }
  const oldGraph = readGraph(out, 'orig');
  stats.commitsBefore = oldGraph.commits.size;

  if (!fs.existsSync(path.join(stateDir, 'filtered.done'))) {
    log('filter-branch: deleting the migrated comments from every commit (hours on the full store)');
    const filterLog = path.join(stateDir, 'filter-branch.log');
    timed('filter', () => {
      const r = spawnSync('dolt', ['filter-branch', '--apply-to-uncommitted', '-q', deleteStatement()], { cwd: out, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
      fs.writeFileSync(filterLog, `${r.stdout}\n${r.stderr}`);
      if (r.status !== 0) {
        throw new Error(`filter-branch failed (exit ${r.status}); see ${filterLog}`);
      }
    });
    fs.writeFileSync(path.join(stateDir, 'filtered.done'), String(stats.timings.filter || 0));
  }
  stats.timings.filter = Number(fs.readFileSync(path.join(stateDir, 'filtered.done'), 'utf8')) || stats.timings.filter;

  let plan;
  if (fs.existsSync(planPath)) {
    plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  } else {
    const newGraph = readGraph(out, 'main');
    const filteredOf = lockstepMap(oldGraph, newGraph);
    const emptied = timed('find-emptied', () => emptiedCommits(out, oldGraph, filteredOf, log));
    plan = buildPlan(oldGraph, filteredOf, emptied);
    fs.writeFileSync(planPath, JSON.stringify(plan));
  }
  stats.commitsRemoved = plan.filter((s) => !s.keep).length;
  log(`plan: ${plan.length} commits, ${stats.commitsRemoved} emptied and dropped`);

  const newOf = timed('replay', () => replay(out, plan, { statePath, log, batchSize: opts.batchSize }));
  const tip = newOf.get(oldGraph.head);
  dolt(out, ['reset', '--hard', tip]);
  dolt(out, ['checkout', 'work']);
  dolt(out, ['branch', '-D', 'main']);
  dolt(out, ['branch', '-m', 'work', 'main']);
  dolt(out, ['branch', '-D', 'orig']);
  timed('gc', () => dolt(out, ['gc']));
  stats.fsck = timed('fsck', () => dolt(out, ['fsck']).trim());
  stats.sizeAfterMb = dirSizeMb(out);
  stats.commitsAfter = rows(out, 'SELECT COUNT(*) AS n FROM dolt_log')[0].n;
  if (fingerprint(source) !== before) {
    throw new Error('the source copy changed while the script ran; this is a bug in the script, not in the data');
  }
  stats.sourceUntouched = true;
  fs.writeFileSync(path.join(stateDir, 'stats.json'), JSON.stringify(stats, null, 2));
  return stats;
}

// ---- verification ---------------------------------------------------------------------------------------------

/** The filtered store against the source: same content outside `comments`, same remaining comments, none migrated. */
function verify(source, out, opts = {}) {
  source = assertCopy(source, '--source');
  out = assertCopy(out, '--out');
  const problems = [];
  const tables = baseTables(source);
  for (const t of tables) {
    const q = t === 'comments' ? `SELECT COUNT(*) AS n FROM comments WHERE NOT (${localEventSqlCondition('text')})` : `SELECT COUNT(*) AS n FROM \`${t}\``;
    const a = rows(source, q)[0].n;
    const b = rows(out, `SELECT COUNT(*) AS n FROM \`${t}\``)[0].n;
    if (String(a) !== String(b)) {
      problems.push(`${t}: ${a} rows expected, ${b} in the copy`);
    }
    if (t !== 'comments') {
      const h = (d) => rows(d, `SELECT DOLT_HASHOF_TABLE(${lit(t)}) AS h`)[0].h;
      if (h(source) !== h(out)) {
        problems.push(`${t}: content differs from the source`);
      }
    }
  }
  // Comments: the rows that remain are exactly the source's rows that are not migrated-kind, compared as one digest.
  const digest = (d, where) =>
    rows(d, `SELECT COUNT(*) AS n, MD5(GROUP_CONCAT(CONCAT_WS('|', id, issue_id, text, created_at) ORDER BY id SEPARATOR '\\n')) AS h FROM comments${where}`)[0];
  const exp = digest(source, ` WHERE NOT (${localEventSqlCondition('text')})`);
  const got = digest(out, '');
  if (exp.h !== got.h) {
    problems.push(`comments: remaining rows differ from the source's non-migrated rows (${exp.n} vs ${got.n})`);
  }
  // Authoritative check with the same classifier the product uses, not the SQL translation of it.
  const sample = (d, asOf) => rows(d, `SELECT text FROM comments${asOf} WHERE text LIKE 'bw-event %'`).filter((r) => isLocalEvent(r.text)).length;
  const dates = rows(out, 'SELECT commit_hash FROM dolt_log').map((r) => r.commit_hash);
  const picks = opts.sampleCommits || [dates[Math.floor(dates.length / 4)], dates[Math.floor(dates.length / 2)], dates[Math.floor((dates.length * 3) / 4)]];
  const migratedAtHead = sample(out, '');
  if (migratedAtHead !== 0) {
    problems.push(`${migratedAtHead} migrated-kind comments at HEAD`);
  }
  const perSample = [];
  for (const c of picks) {
    const n = sample(out, ` AS OF ${lit(c)}`);
    perSample.push({ commit: c, migratedKindComments: n });
    if (n !== 0) {
      problems.push(`${n} migrated-kind comments at ${c}`);
    }
  }
  const fsck = dolt(out, ['fsck']).trim();
  if (!/no problems|0 problems/i.test(fsck) && /problem|error|corrupt/i.test(fsck)) {
    problems.push(`fsck: ${fsck.slice(0, 300)}`);
  }
  return { ok: problems.length === 0, problems, tables, migratedAtHead, sampled: perSample, fsck };
}

// ---- command line ---------------------------------------------------------------------------------------------

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main() {
  const source = arg('--source');
  if (!source) {
    throw new Error('--source <a copy of the store, the directory holding .dolt> is required');
  }
  if (process.argv.includes('--dry-run')) {
    console.log(formatDryRun(dryRun(assertCopy(source, '--source'))));
    return;
  }
  const out = arg('--out');
  if (!out) {
    throw new Error('--out <new directory> is required');
  }
  if (process.argv.includes('--verify')) {
    const r = verify(source, out);
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  }
  const batchSize = arg('--batch') ? Number(arg('--batch')) : undefined;
  console.log(JSON.stringify(run(source, out, { batchSize }), null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { assertCopy, fingerprint, deleteStatement, readGraph, topoOrder, lockstepMap, buildPlan, batchSql, replay, dryRun, formatDryRun, run, verify, rows, dolt, lit };
