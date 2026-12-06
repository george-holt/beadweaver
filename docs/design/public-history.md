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

Not here: pushing, GitHub settings, the secret scan (bw-vbsy.8), rewriting `merged_commit` ids (bw-vbsy.9).
