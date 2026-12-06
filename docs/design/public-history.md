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

Not here: pushing, GitHub settings, the secret scan (bw-vbsy.8).
