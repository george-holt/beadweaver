#!/usr/bin/env node
// Reads `bd blocked --json` from stdin and ranks the beads blocking the most
// other work, so /ready-beads can answer "what should I clear next" instead
// of just listing what's stuck. See .claude/kit/commands/ready-beads.md.

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  let blocked;
  try {
    blocked = JSON.parse(input);
  } catch (err) {
    console.error('ready-beads: could not parse bd blocked --json output:', err.message);
    process.exit(1);
  }

  if (!Array.isArray(blocked) || blocked.length === 0) {
    console.log('No blocked beads (`bd blocked` returned none). Use `bd ready` directly.');
    return;
  }

  const blockedBy = new Map();
  const meta = new Map();
  for (const b of blocked) {
    blockedBy.set(b.id, new Set((b.blocked_by || []).map(d => (d && d.id) || d)));
    meta.set(b.id, b);
  }

  const allBlockers = new Set();
  for (const s of blockedBy.values()) for (const x of s) allBlockers.add(x);
  const roots = [...allBlockers].filter(x => !blockedBy.has(x));

  // Shorten ids for the table by dropping the project prefix ("beadweaver-"),
  // but only when every id shares it -- mixed-prefix graphs keep full ids.
  const allIds = [...blockedBy.keys(), ...allBlockers];
  const prefixMatch = allIds.length && /^(.+?-)/.exec(allIds[0]);
  const prefix = prefixMatch && allIds.every(id => id.startsWith(prefixMatch[1])) ? prefixMatch[1] : '';
  const short = id => (prefix ? id.slice(prefix.length) : id);

  function reach(root) {
    const closed = new Set([root]);
    const freed = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, blockers] of blockedBy) {
        if (closed.has(id)) continue;
        if ([...blockers].every(x => closed.has(x))) {
          closed.add(id);
          freed.push(id);
          changed = true;
        }
      }
    }
    return freed;
  }

  const rows = roots.map(root => {
    const freed = reach(root);
    const immediate = freed.filter(id => blockedBy.get(id).size === 1 && blockedBy.get(id).has(root));
    return { root, immediate: immediate.length, cascade: freed.length, freed };
  }).sort((a, b) => b.cascade - a.cascade || b.immediate - a.immediate);

  console.log(`${blocked.length} beads currently blocked by an unresolved dependency.\n`);
  console.log('Root blockers ranked by leverage (closing them unblocks the most work):\n');
  console.log('| Root | Frees now | Cascade total |');
  console.log('|---|---|---|');
  for (const r of rows) {
    console.log(`| \`${short(r.root)}\` | ${r.immediate} | ${r.cascade} |`);
  }

  console.log('\nDetail (what each root actually frees):\n');
  for (const r of rows) {
    const m = meta.get(r.root);
    const rootLabel = m
      ? `${r.root}  P${m.priority}  [${(m.labels || []).join(',') || '-'}]`
      : `${r.root}  (not itself in the blocked set -- check \`bd show ${r.root}\`)`;
    console.log(`- **${rootLabel}**`);
    if (r.freed.length) {
      console.log(`  frees: ${r.freed.map(short).join(', ')}`);
    }
  }

  const counts = {};
  for (const s of blockedBy.values()) counts[s.size] = (counts[s.size] || 0) + 1;
  console.log('\nBlocked beads by number of distinct remaining blockers:', JSON.stringify(counts));
});
