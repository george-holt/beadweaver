'use strict';

/*
 * Manual acceptance criteria (bw-jjmt). A criterion a dispatched session cannot do itself (no GUI, no merge rights) strands the bead
 * in dispatch-failed even though no code was wrong, and nobody asked the human before an agent gave them the work. So the create
 * guard reads the --acceptance text of `bd create` / `bd update`:
 *
 *   - a criterion tagged [review] (a human judgement made before merge, at Merge) or [after-merge] (a human action or observation
 *     only possible once the queue has merged) needs the human's yes first, for that bead (or the pending create) and that session;
 *   - an UNTAGGED criterion that reads as manual (the heuristic below) is denied until it is rewritten as an automated UI/integration
 *     check, or tagged and confirmed.
 *
 * The heuristic is deliberate and documented, not clever: a phrase list. A false positive is cheap -- the deny says how to reword
 * the criterion -- so the list leans broad. A tagged criterion is never run through it (the tag already asked the human).
 */

const TAG = /^\[(review|after-merge)\]/i;

/** The criteria of an acceptance text: one per non-blank line, list marker stripped (as lib/handoff.js criteriaOf). */
function criteriaOf(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
}

/** [name shown to the agent, regex]. Matched against an untagged criterion.
 * @type {Array<[string, RegExp]>} */
const MANUAL_PHRASES = [
  ['Manual:', /^manual\b/i],
  ['"manually"', /\bmanually\b/i],
  ['"a human"', /\ba human\b/i],
  ['"the human"', /\bthe human\b/i],
  ['"in a real window"', /\bin a real (?:vs ?code )?window\b/i],
  ['"visually confirm"', /\bvisually (?:confirm|verif|check|inspect)/i],
  ['"observe"', /\bobserv(?:e|es|ed|ing)\b/i],
  ['"click"', /\bclick(?:s|ed|ing)?\b/i],
  ['"by hand"', /\bby hand\b/i],
  ['"eyeball"', /\beyeball/i],
];

/** The tagged ([review] / [after-merge]) criteria and the untagged ones that read as manual, in an acceptance text. */
function manualCriteria(text) {
  const tagged = [];
  const untagged = [];
  for (const c of criteriaOf(text)) {
    const m = TAG.exec(c);
    if (m) {
      tagged.push({ tag: m[1].toLowerCase(), text: c });
      continue;
    }
    const hit = MANUAL_PHRASES.find(([, re]) => re.test(c));
    if (hit) untagged.push({ phrase: hit[0], text: c });
  }
  return { tagged, untagged };
}

/** The label a human confirmation is stored under (lib/store-guard-state.js), lower-case as every label is. */
const confirmLabelFor = (key) => `manual criteria ${key}`.toLowerCase();

module.exports = { criteriaOf, manualCriteria, confirmLabelFor, MANUAL_PHRASES };
