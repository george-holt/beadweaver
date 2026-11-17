'use strict';

/*
 * Moves the bw-event comments still in the Dolt store into the local per-bead log (bw-mmfm).
 *
 *   npm run compile:tests
 *   node scripts/migrate-local-events.js --dry-run     # per-bead counts, writes nothing
 *   node scripts/migrate-local-events.js               # copy, verify, delete from the store
 *
 * Run it from the repo whose store you are shrinking, with the cockpit closed. Afterwards run
 * `bd sql "CALL DOLT_GC()"` (or `dolt gc`) to reclaim the space. The logic is src/backend/migrateLocalEvents.ts.
 */

const { execFileSync, execSync } = require('child_process');
const { migrateLocalEvents, formatReport } = require('../out/backend/migrateLocalEvents');
const { beadsDirOf } = require('../out/backend/localEvents');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sql(query, cwd) {
  // On Windows bd is an npm `.cmd` shim, which needs a shell; the queries here hold no double quote, so one pair quotes them.
  const opts = { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 };
  return process.platform === 'win32' ? execSync(`bd sql --json "${query}"`, opts) : execFileSync('bd', ['sql', '--json', query], opts);
}

function bdStore(cwd) {
  return {
    async eventComments() {
      return JSON.parse(sql("SELECT id, issue_id, text FROM comments WHERE text LIKE 'bw-event %'", cwd));
    },
    async deleteComments(ids) {
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        if (!chunk.every((id) => UUID.test(id))) {
          throw new Error('a comment id is not a uuid; refusing to build a DELETE from it');
        }
        sql(`DELETE FROM comments WHERE id IN (${chunk.map((id) => `'${id}'`).join(',')})`, cwd);
      }
    },
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const root = process.cwd();
  const report = await migrateLocalEvents(beadsDirOf(root), bdStore(root), { dryRun });
  console.log(formatReport(report));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { bdStore };
