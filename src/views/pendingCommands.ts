/**
 * Which cataloged command shows which pending word (bw-gyke.10). The build check in `pendingCommands.test.ts` lists every
 * cataloged command that writes (`LATENCY_DEFINITIONS`' `bd write` class) and fails, naming it, when it is neither here nor
 * in `NO_PENDING_YET`: a new state-changing verb cannot be added without deciding what its row says while it runs.
 */

import type { PendingActionKind } from '../dispatch/pendingActions';

/** The command -> the pending kind it marks its bead with. */
export const PENDING_KIND_OF_COMMAND: Readonly<Record<string, PendingActionKind>> = {
  'beadweaver.launchBead': 'sling',
  'beadweaver.startSessionBead': 'sling',
  'beadweaver.mergeBead': 'merge',
  'beadweaver.verifyNowBead': 'verify',
  'beadweaver.relaunchBead': 'relaunch',
  'beadweaver.setAsideBead': 'setAside',
  'beadweaver.releaseHoldBead': 'release',
  'beadweaver.sortByScore': 'sort',
  'beadweaver.closeIssue': 'close',
  'beadweaver.retryCleanup': 'retryCleanup',
  'beadweaver.deleteOriginBranchAnyway': 'deleteBranch',
};

/**
 * Writing commands that had no pending word when the check was added. The list only shrinks: the test fails for an entry that
 * has since gained a kind above (delete it here) and for one that is no longer a cataloged writing command.
 */
export const NO_PENDING_YET: readonly string[] = [
  'beadweaver.stopBead',
  'beadweaver.holdBead',
  'beadweaver.denyAsk',
  'beadweaver.moveEpicUp',
  'beadweaver.moveEpicDown',
  'beadweaver.resolveLabelConflict',
  'beadweaver.confirmMergedUnverifiedBead',
  'beadweaver.confirmAlreadyMergedBead',
  'beadweaver.dismissRunawayBead',
  'beadweaver.approveLaunchBead',
  'beadweaver.reviewDoneBead',
  'beadweaver.closeNoChangeBead',
  'beadweaver.reviewDidntWorkBead',
  'beadweaver.forgetCleanup',
  'beadweaver.revertBead',
  'beadweaver.setEpicPriority',
  'beadweaver.fileGuardFrictionBeads',
  'beadweaver.capacityAskContinue',
  'beadweaver.capacityAskContinueOne',
  'beadweaver.capacityAskHold',
  'beadweaver.undeferIssue',
  'beadweaver.deleteIssue',
  'beadweaver.reopenIssue',
];
