# The public history

*(built, bw-vbsy.7)* `scripts/public-history.js` turns a fresh clone of the source repo into the history
that is published, the same way every time. Part of the public-repo epic bw-vbsy.

```
node scripts/public-history.js --source <repo path or url> --out <new dir> --private <private.json> [--report <dir>]
```

- **Works only on a fresh clone.** `--source` is cloned (`--no-local`, `main` only, no tags, so no bead
  branch and no `refs/dolt/data`); all rewriting happens in `--out`, which must be new or empty. The
  working repo is never opened for writing. It pushes nowhere.
- **Removes**, at every point in history, with git filter-repo: media (png, jpg, jpeg, gif, webp, wav,
  mp3, mp4, webm) outside `ALLOWED_MEDIA_DIRS` and fixture folders (the media rule, bw-vbsy.4), and
  everything under `.beads/` except `.gitignore` and `README.md`. Everything else stays.
- **Replaces** the user's home path (any drive, slash style, `/mnt/c`, JSON-escaped) with `~`, and the
  user's emails with a replacement address, in file contents, commit messages and the author and committer
  fields. The strings come from the `--private` JSON (`homeUser`, `emails`, `replacementEmail`), kept
  outside the repo: the script is published, the strings it hides must not be.
- **Deterministic.** filter-repo reads no clock or random input, so the same starting commit and private
  file give the same commit ids; a rehearsal therefore proves the real cut
  (`scripts/public-history.test.js` runs it twice on a fixture repo and compares the ids).
- **Reports** in `--report` (default `<out>.report`): `commit-map.txt` (old id, new id), `removed.txt`
  (every path in the old history and not the new), `size.txt` (pack size and commit count before and
  after, the 20 largest blobs).

## The media rule at verify *(built, bw-vbsy.4)*

The rule the rewrite applies to old history is enforced on new work too, or demo screenshots return one bead at a
time. Verify's `media` check (`src/dispatch/mediaRule.ts`, after `test-integrity`) fails a bead branch that **adds**
an image, audio or video file (png, jpg, jpeg, gif, webp, wav, mp3, mp4, webm) outside the allowed folders. The
failure is an ordinary failed check (`checks-failed`), so the bead goes back to its own session with the check's
detail, which names each file, states the rule and says where demo output goes instead (`.beads/bw-media/<id>/`).

- **One list.** `scripts/media-rule.js` holds the extensions and allowed folders (`docs/images/`, `docs/design/`,
  `resources/`, `media/`, the film sources under `docs/demos/`, and any `fixture(s)/` folder); both
  `public-history.js` and verify read it, so the rewrite and the check cannot disagree.
- **Project setting.** `mediaFolders` in `~/.beadweaver/projects/<name>.json` (schemas/project-settings.schema.json) adds
  repo-relative folders to the built-in list. Local and user files only: a branch cannot widen its own rule.
- **Every repo.** Unlike the Stealth leak check it runs in Shared repos too. A modified or deleted file never fails it.
- **Test.** `src/test/integration/mediaRuleGit.test.ts` verifies real git branches adding `docs/demos/x/shot.png`
  (sent back, file named) and `docs/images/x.png` (passes).

## The scan before the cut

*(built, bw-vbsy.8)* `scripts/history-scan.js` scans every commit of the rewritten history;
`scripts/public-cut.js` is the gate that stops the cut while anything it finds is undecided.

```
node scripts/public-cut.js --repo <rewritten history> --private <private.json> --report <dir> [--decisions <file>] [--ref main]
```

- **What it reads:** every blob that ever existed (text up to 2 MB, so a secret a later commit deleted is still
  found), every file name, and every commit message and author/committer field.
- **What it looks for:** token shapes (private keys, AWS, GitHub, Anthropic, OpenAI, Slack, Google, Stripe, npm,
  JWT, credentials in a URL, a high-entropy `secret = "..."` assignment), and from the private file the home
  path, the emails and `machineNames` (optional list).
- **Scanner choice:** the rules in `history-scan.js` itself, not gitleaks (not installed where the cut runs). The
  file is the pin: the rule set changes only by editing it, and the scan needs only git and node.
- **Findings:** `findings.json` in `--report`, one per distinct string with a stable id (a hash of rule and
  string, so a decision survives a re-scan), where it first occurs, and a count. A secret is written only in
  part. `images.txt` lists every committed image and recording for the user to check by eye.
- **Decisions:** the user adds `{"id", "decision": "accepted", "reason"}` to the decisions file. Only a reasoned
  `accepted` decides a finding; `fixed-by-rewrite` does not, because a finding the scan reports is still in the
  history. To fix one, change the rewrite rules and run the whole cut again; the finding then disappears.
- **The stop:** `public-cut.js` exits 1 and names every undecided finding while any lacks a decision; exit 0
  prints "ready to cut". Findings are brought to the user, never waved through.

*Why the home path becomes `~`:* the remainder of a path (`\proj\x`) stays readable, and `~` cannot be
mistaken for another person's name.

## Merged beads follow the rewrite *(built, bw-vbsy.9)*

```
node scripts/rewrite-merged-commits.js --repo <repo with the bead store> --map <commit-map.txt> [--apply]
```

The rewrite changes every commit id, so each bead's `merged_commit` would point at nothing in the public
repo. This reads `commit-map.txt` and, for each bead (any status) with a `merged_commit`, writes the new id
under `merged_commit` and keeps the old one under `merged_commit_old`.

- **Readers need no change.** The kit's close guard, `scripts/dispatch/check-merged-commits.js` and
  `scripts/metrics` read `merged_commit`; it now names a commit that exists in the public history.
  Nothing reads `merged_commit_old`; it records what the bead said before the cut.
- **Listed, not guessed.** A bead whose commit is not in the table (or is an abbreviation matching more than
  one entry), or which the rewrite dropped (new id all zeros), is printed with the reason and left as it is;
  the exit code is 1.
- **Dry run by default.** Without `--apply` it writes nothing and reports counts. Run it against a copy of the
  store first; `--apply` on the live store is a step in the cut. A rerun skips beads already rewritten.
- **Verify** with `scripts/dispatch/check-merged-commits.js` in the public repo: it reports none missing.
  `scripts/rewrite-merged-commits.test.js` does this on a fixture store and table.

## The rehearsal *(built, bw-vbsy.13)*

```
node scripts/public-cut-rehearsal.js --source <repo> --private <private.json> --scratch <empty private repo> --report <dir> --work <new short dir> [--store <dir>] [--decisions <file>] [--verify "<cmd>"]...
```

`--work` is required and should be short on Windows (`C:/bwcut`): `npm test` passes every test file's absolute path to
mocha on one command line, and from a long path that line exceeds the OS limit and the run exits 1 silently.

Runs the cut's sequence against a private scratch repo: rewrite, scan, push to the scratch repo, clone it back
(same head and commit count as what was pushed) and measure it, remap `merged_commit` on a **copy** of the store's
`.beads`, then run the verify commands (default `npm ci`, `npm run compile`, `npm test`) in the clone. It writes
`report.json` and `report.md` (clone size, undecided findings, remapped beads, a row per step) and exits 0 only
when every step passed, no finding is undecided and no bead is left unmapped. The report holds no private string.

- **No second way to publish.** It refuses a `--scratch` that is the source or already has a branch, and never
  forces a push.
- **The store is copied, not opened.** Stop the store's Dolt server first if the store has one: a copy of running
  files is not a store. `scripts/public-cut-rehearsal.test.js` checks the original bead is unchanged.
- The real cut's steps, who does each and how to undo them: [runbooks/public-cut.md](../runbooks/public-cut.md).

Not here: pushing the real repo and GitHub settings (the runbook's USER steps).
