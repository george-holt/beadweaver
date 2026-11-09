'use strict';
/*
 * Lists every open or in-progress bead whose acceptance has an untagged criterion matching MANUAL_PHRASES
 * (kit/hooks/lib/manual-criteria.js). Read-only. bw-uvke.23 (split from bw-jjmt AC9).
 * Usage: node scripts/untagged-manual-query.js
 */
const { execFileSync } = require('child_process');
const path = require('path');
const { manualCriteria } = require(path.resolve(__dirname, '../kit/hooks/lib/manual-criteria.js'));

const out = execFileSync('bd', ['list', '--status=open,in_progress', '--limit', '0', '--json'], {
  encoding: 'utf8',
  shell: true,
  maxBuffer: 1 << 28,
});
const issues = JSON.parse(out);
let matched = 0;
for (const b of issues) {
  const { untagged } = manualCriteria(b.acceptance_criteria || b.acceptance || '');
  if (!untagged.length) continue;
  matched++;
  console.log(`${b.id} [${b.status}] ${b.title}`);
  for (const u of untagged) console.log(`   (${u.phrase}) ${u.text}`);
}
console.log(`scanned ${issues.length}, matched ${matched}`);
