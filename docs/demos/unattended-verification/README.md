# Unattended verification demo (bw-phxb.5) — PARTIAL

Done: `harness-report.txt` (+ `harness-out/` event streams) — `npm`-less run of
`node scripts/clean-install/run.js` at main 6a78c34, claude 2.1.295, haiku: 18 runs, RESULT: PASS, exit 0
(S0,S1,S2,S3,S1b,S5a,S5b,S7 under empty and polluted profiles; S9; S10 empty profile). Satisfies criterion 3.

Not done (needs a human at a real VS Code window): the walkthrough with screenshots of three beads slung
together in bw-demo (criteria 1, 2) and the human's viewing (criterion 4). Procedure: reset bw-demo with
`node scripts/seed-bw-demo.js`; install the build with `code.cmd --install-extension` (not Code.exe); check
`grep -c launchCovers` > 0 in the loaded dist/extension.js; sling three beads (one with a UI-test criterion);
screenshot each reaching Ready to merge; count Asking entries per command shape and human actions.
