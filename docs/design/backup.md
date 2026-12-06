# Backup before the cut

*(built, bw-vbsy.16)* `scripts/backup/backup.js` copies everything that exists only on this machine to a drive
the user chooses, reads it back, and writes a dated record. Part of the public-repo epic bw-vbsy; the tree
cleanup, untracking the store's files and the cut (bw-vbsy.5, .6, .14) are blocked on it. Run it again
immediately before the cut.

```
node scripts/backup/backup.js --dest <folder on another drive> [--repo <main checkout>] [--home <~/.beadweaver>]
node scripts/backup/backup.js --verify <a backup folder>      # read an earlier backup back again
```

Each run makes `<dest>/<local timestamp>/`, so a rerun never overwrites an earlier backup:

| Item | What it is |
|---|---|
| `repo/` | The whole repo folder, tracked, untracked and ignored (including `.git`, `.beads/bw-events`, `.beads/bw-media`, the explainer takes and voiceover). Left out: `node_modules` (any depth), `dist`, `out`, `coverage`, `.vscode-test`, `.stryker-tmp`, `.beads/worktrees`. |
| `repo.bundle`, `refs.txt` | `git bundle create --all`: every local and remote branch, tag, bead branch, `refs/dolt/data`. `refs.txt` lists each ref and sha at bundle time. |
| `bead-store/` | A fresh `bd backup sync` of the live store. |
| `beadweaver-home/` | `~/.beadweaver`, minus `tts-venv` and `vscode-test-cache`. |
| `manifest.json` | Path, size and sha256 of every copied file, hashed from the bytes as they were written. |
| `RECORD.md`, `record.json` | What was copied where, counts, sizes, files that could not be copied, and verify's result. |

**Verify** runs straight after the copy, and exits 1 unless all of it holds: every manifest file is re-read and
matches (and the copy holds nothing the manifest does not list); `git bundle verify` passes and a mirror clone
from the bundle has every recorded ref at the recorded sha; and the bead store is restored into a scratch folder
under the OS temp directory (`git init`, `bd init`, `bd backup restore --force`) where `bd list --all` shows at
least as many issues as the live store had.

- **The destination has no default.** It is refused if it is inside the repo or on the repo's disk (same
  device id). `--allow-same-disk` exists for tests only.
- **Bead worktrees are not copied** (their committed work is in the bundle). A worktree with uncommitted work
  is named in the record as not backed up.
- **The live store is touched once:** `bd backup init <dest>/bead-store` repoints the store's configured
  backup for the sync, and the previous destination (`.beads/dolt-backup.json`) is put back afterwards; the
  record says whether it was.
- **Lock files** a running tool will not release are skipped and counted; any other file that cannot be read
  is a failure.

*Why a copy and a bundle and a store backup, not one:* the folder copy is the only thing that holds the
untracked and ignored files; the bundle is the only thing that is a checked, restorable git history with every
ref; `bd backup` is the only restorable form of the bead store (the live Dolt files are copied too, but a copy of
files in use is not a consistent database).
