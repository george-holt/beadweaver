'use strict';
/**
 * How the integration and kit suites are divided (bw-rhme): the shard counts, the measured weight of each file and the
 * balancing. No node imports, since src/dispatch/testSelection.ts (which uses `splitFiles`) is also bundled for a
 * browser. The disk and command side is scripts/test-shards.js.
 */

const SHARDS = { integration: 3, kit: 3 };

const DEFAULT_WEIGHT = { integration: 8, kit: 30 };

/**
 * Seconds per file: the median `perFile.durationMs` of the last 20 full runs in test-results/runs*.jsonl, measured
 * 2027-01-01 on Windows, for the files above the default. Only the proportions matter. A file not listed counts as the
 * tier's DEFAULT_WEIGHT, so a new test file needs no entry here.
 */
const WEIGHTS = {
  integration: {
    sessionEndChain: 307, 'backend.real': 155, mergeQueue: 86, 'queueGit.real': 84, 'textWrite.real': 71, verifyWorkspace: 69,
    landStrategy: 60, bdBackendRealBd: 58, storeRestore: 48, mergeSequences: 40, 'localMainGit.real': 35, landChecks: 29,
    storeBackup: 27, 'batchGit.real': 25, stealth: 22, mergeGit: 22, 'mergeRevertGit.real': 22, folderInitBeads: 21,
    landOnRef: 18, beadWorkspaces: 18, catchUp: 18, mergePathInvariants: 18, rerunFailed: 16, mergeFaults: 14,
    storeCompaction: 14, bdBackendDelete: 13, stealthLocalLand: 13, bdProcessReal: 12, sharedDependencies: 12,
    targetBranch: 12, beadStoreUntracked: 11, bdVersionFacts: 10, autoRevert: 9, verifyReuse: 9,
  },
  kit: {
    'test-bead-workspace': 333, 'test-close-guard': 293, 'test-kit-protection': 290, 'test-gate-approval-guard': 223,
    'test-close-cleanup': 145, 'test-rule-ids': 128, 'test-bead-abandon': 126, 'test-corpus': 117,
    'test-session-boundary': 112, 'test-submit': 109, 'test-prepared-store': 105, 'test-claim-guard-invariants': 96,
    'test-subagent-owner': 91, 'test-sweep-litter': 91, 'test-bead-workspace-retire': 84,
    'test-bead-workspace-retire-edges': 81, 'test-bd-start': 79, 'test-dispatch-human': 77, 'test-multi-repo-workspace': 76,
    'test-stop-guard': 75, 'test-bead-workspace-placement': 73, 'test-release-attempt': 68, 'test-store-health': 56,
    'test-one-write': 50, 'test-claim-guard-cache': 44, 'test-dolt-autopush': 42, 'test-forbidden-actions-guard': 41,
    'test-session-recover-remotes': 40, 'test-explain-cost': 35, 'test-bead-id': 34,
  },
};

const stem = (f) => f.slice(f.lastIndexOf('/') + 1).replace(/\.test\.ts$|\.js$/, '');
const weight = (tier, f) => WEIGHTS[tier][stem(f)] ?? DEFAULT_WEIGHT[tier];
const load = (tier, files) => files.reduce((sum, f) => sum + weight(tier, f), 0);

/** `files` in `n` groups of about equal weight (heaviest first onto the lightest), each group in the input's order. */
function balance(tier, files, n) {
  const bins = Array.from({ length: n }, () => ({ load: 0, files: new Set() }));
  for (const f of [...files].sort((a, b) => weight(tier, b) - weight(tier, a) || a.localeCompare(b))) {
    const bin = bins.reduce((min, b) => (b.load < min.load ? b : min));
    bin.load += weight(tier, f);
    bin.files.add(f);
  }
  return bins.map((b) => files.filter((f) => b.files.has(f)));
}

/**
 * `files` of `tier` as the groups to run as separate commands: about one whole-suite shard's weight per group, where the
 * whole suite's weight is taken as that of its listed files. One group for a tier without shards or a selection that
 * fits in one.
 */
function splitFiles(tier, files) {
  if (!SHARDS[tier]) return [files];
  const share = load(tier, Object.keys(WEIGHTS[tier])) / SHARDS[tier];
  const n = Math.min(SHARDS[tier], Math.ceil(load(tier, files) / share));
  return n <= 1 ? [files] : balance(tier, files, n);
}

module.exports = { SHARDS, load, balance, splitFiles };
