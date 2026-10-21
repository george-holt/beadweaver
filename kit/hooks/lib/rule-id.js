'use strict';

/*
 * The kit-version tag appended to every guard deny/block message (bw-vzgs.1), so the friction audit
 * can attribute a denial to the exact guard, rule and kit build that produced it without heuristics.
 *
 * kitVersion() reads this module's own installed location: two levels up from kit/hooks/lib/ is
 * .claude/kit/ once installed (scripts/kit/install.js writes .claude/kit/VERSION there, the kit
 * source's git commit) -- or kit/ itself when running uninstalled, straight from source, where no
 * VERSION file exists. Absence of the file means "uninstalled", not an error, hence 'src'.
 */
const fs = require('fs');
const path = require('path');

function kitVersion() {
  const file = path.join(__dirname, '..', '..', 'VERSION');
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    if (text) return text.slice(0, 7);
  } catch {
    /* not installed -- running from kit/ source */
  }
  return 'src';
}

let memo;
function cachedKitVersion() {
  if (memo === undefined) memo = kitVersion();
  return memo;
}

/**
 * `[rule:<guard>/<rule> kit:<sha7-or-src>]`. Throws if `guard` or `rule` is missing: a deny/block
 * site with no rule id is a bug to surface loudly (a crashed hook a test catches), not a blank tag
 * to paper over (bw-vzgs.1 AC2).
 */
function ruleId(guard, rule) {
  if (!guard || !rule) {
    throw new Error(`ruleId() needs both guard and rule (got guard=${JSON.stringify(guard)}, rule=${JSON.stringify(rule)})`);
  }
  return `[rule:${guard}/${rule} kit:${cachedKitVersion()}]`;
}

/** `reason` with the rule id appended as a trailing tag. */
function withRule(reason, guard, rule) {
  return `${reason} ${ruleId(guard, rule)}`;
}

module.exports = { kitVersion, ruleId, withRule };
