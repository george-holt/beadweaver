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

// The criteria of an acceptance text: lib/handoff.js criteriaOf, shared so the two cannot disagree (bw-xmqt).
const { criteriaOf } = require('./handoff.js');

/** [name shown to the agent, regex]. Matched against an untagged criterion.
 * @type {Array<[string, RegExp]>} */
const MANUAL_PHRASES = [
  ['Manual:', /^manual\b/i],
  ['"manually"', /\bmanually\b/i],
  // The party is named 'human' everywhere (bw-eaey), so the word alone is not a manual step ("the human sees the label,
  // asserted by test X" is automated); only a human DOING something is (confirms, judges, opens, ...).
  ['"a human <does something>"', /\b(?:a|the) human (?:must |should |needs? to |has to |then |first )?(?:confirm|judg|check|verif|inspect|look|open|read|review|approv|decid|click|run|try|test|compar|eyebal|observ)/i],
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
