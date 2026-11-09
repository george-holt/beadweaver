# Untagged manual criteria migration (bw-uvke.23, split from bw-jjmt AC9)

Query: `node scripts/untagged-manual-query.js` (read-only). It runs `bd list --status=open,in_progress --json`
and keeps beads where `manualCriteria()` (kit/hooks/lib/manual-criteria.js) finds an untagged criterion.

- Before (2026-11-07): scanned 355, matched 41.
- After (2026-11-08): scanned 392, matched 24. The store grew by 37 beads meanwhile.

## Retagged with the user's approval (20 of the 22 approved)

`[review]` (12): bw-gkqm, bw-zttx, bw-zwjp, bw-ypkh, bw-vkgh, bw-ajwn (demo line only), bw-vzgs, bw-hete, bw-kurj,
bw-zdzd, bw-dbjw, bw-unfy.
`[after-merge]` (8): bw-mjzh, bw-yzwf, bw-983 (the "explicit yes" line only), bw-1wr, bw-hs8, bw-n4c, bw-mdcf, bw-reys.

Rewording needed only so the phrase heuristic stops matching an unrelated line (meaning unchanged):
bw-ajwn criterion 1 ("observed" -> "recorded by the system"); bw-983 ("clicking it" -> "selecting it").

## Approved for retag, not applied (2): bw-thax.2, bw-suxd.8

The create guard cannot read a dotted bead id as the update target, so the user's typed confirmation never matches
(bug bw-tbnx). They stay in the query output until that is fixed, then take `[review]`.

## Left alone, with reasons (22)

| Bead | Reason |
|---|---|
| bw-vgab, bw-qhzm, bw-vwgq, bw-uvke, bw-tvpv, bw-uvke.23, bw-wvct, bw-msxj.9, bw-ebar, bw-ftwk | "the human" / "a human" is in prose or describes behaviour under test; the criterion is automated |
| bw-uczr, bw-xrya.5, bw-ctqj.4, bw-suxd, bw-hjrn.17, bw-rfpc | "click" describes a UI action; verified by a named `npm test` grep or unit tests |
| bw-hkht, bw-apry, bw-uzkw | "manually" / "by hand" is an alternative or the requirement itself; reproduced automatically |
| bw-fffn, bw-ztnw | "click" is UI behaviour; the live-window screenshot can be automated with extest |
| bw-thax.3 | Genuinely manual step; the user chose to leave it as manual (2026-11-08) |

bw-yrka: already closed with an automated check (`npm run demo:merge-cleanup`, run twice, exit 0) as evidence.
