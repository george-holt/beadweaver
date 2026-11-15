'use strict';

/*
 * Manual acceptance criteria (bw-jjmt). A criterion a dispatched session cannot do itself (no GUI, no merge rights) strands the bead
 * in dispatch-failed even though no code was wrong, and nobody asked the human before an agent gave them the work. So the create
 * guard reads the --acceptance text of `bd create` / `bd update`:
 *
 *   - a criterion tagged [review] (a human judgement made before merge, at Merge) or [after-merge] (a human action or observation
 *     only possible once the queue has merged) is allowed as is: the person reviews it at the end (bw-xgfc dropped the
 *     confirm-at-creation gate bw-jjmt had put here);
 *   - an UNTAGGED criterion that reads as manual (the heuristic below) is denied until it is rewritten as an automated UI/integration
 *     check, or tagged.
 *
 * The heuristic is deliberate and documented, not clever: a phrase list. A false positive is cheap -- the deny says how to reword
 * the criterion -- so the list leans broad. A tagged criterion is never run through it.
 */

const TAG = /^\[(review|after-merge)\]/i;

// The criteria of an acceptance text: lib/handoff.js criteriaOf, shared so the two cannot disagree (bw-xmqt).
const { criteriaOf } = require('./handoff.js');

/** [name shown to the agent, regex]. Matched against an untagged criterion.
 * @type {Array<[string, RegExp]>} */
const MANUAL_PHRASES = [
  ['Manual:', /^manual\b/i],
  ['"manually"', /\bmanually\b/i],
  // The party is named 'user' everywhere (bw-eaey, bw-bztz), so the word alone is not a manual step ("the user sees the label,
  // asserted by test X" is automated); only a user DOING something is (confirms, judges, opens, ...). 'human' still matches
  // so older criteria keep being caught.
  ['"a user <does something>"', /\b(?:a|the) (?:human|user) (?:must |should |needs? to |has to |then |first )?(?:confirm|judg|check|verif|inspect|look|open|read|review|approv|decid|click|run|try|test|compar|eyebal|observ)/i],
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

module.exports = { criteriaOf, manualCriteria, MANUAL_PHRASES };
