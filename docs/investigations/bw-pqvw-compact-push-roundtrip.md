# bw-pqvw: compact, batch commit and backup push in server mode against a scratch remote

Measurement only, no production code. 2026-11-17, bd 1.3.1, dolt 2.4.0, Windows 11. Everything ran in
the session scratchpad: a server-mode scratch store (own dolt sql-server, port 58273, not the live
65267), a scratch bare git repo as the remote (`git+file:///...remote.git`), and a second clone made
with `dolt clone`. The live store, `bw-demo`, any real repo and the GitHub backup were not written.
Setup: `bd init --server --prefix bw`, `bd import` of `.beads/issues.jsonl` (1,728 issues, 43 s,
185 commits with the writes below), `bd dolt remote add origin file:///...`; the bare remote needed
one initial commit on a branch (made with `git commit-tree` + `update-ref`) or the first push fails
with "git remote has no branches".

## AC1: does `bd dolt push` succeed after `bd compact`?

No. A plain push is rejected; only a force push succeeds, and later pushes are fast-forwards again.

```
$ bd compact --days 0 --force
Compacting: 185 old commits → 1, preserving 0 recent
  Pruned 1 remote-tracking ref(s): remotes/origin/main
✓ Compacted 185 commits → 1
  Store: 128.5 MB → 24.3 MB (freed 104.2 MB)   (4.2 s wall)

$ bd dolt push
Error: dolt push failed: ... Error 1105 (HY000): To git+file:///.../remote.git
 ! [rejected]            main -> main (non-fast-forward)
hint: Updates were rejected because the tip of your current branch is behind its remote counterpart.

$ bd dolt push --force      (15.2 s, scratch remote only)
Push complete.
```

After that, 200 further writes then plain `bd dolt push`: "Push complete." (7.5 s). Before the
compact a push of the 185-commit store took 6.7 s (first) and 8.5 s (incremental). The remote's
`refs/dolt/data` is overwritten by the force push; the bare repo grew 12.4 MB → 13.6 MB (old
objects stay until the remote is gc'd).

## AC2: what must a second clone do after the compact?

Cloned before the compact (`dolt clone git+file:///...remote.git bw`: 48 s, 185 commits, 1,728
issues; `bd bootstrap` could not be used, it fails on Windows paths: `'git+C:/...' is not valid` /
`$GIT_DIR too big`). After the force push:

- `dolt pull origin main` (what `bd dolt pull` does) **succeeds but is wrong**: it merges the old
  and new histories into a merge commit, keeps all 185 old commits and reports "ahead of
  origin/main by 184 commits". Pushing from that clone would put the old history back on the remote.
- Correct recovery, worked: `dolt fetch origin`, `dolt reset --hard origin/main` (log back to the
  remote's commit count, "up to date with origin/main", clean tree, 1,728 issues), then
  `dolt gc --full` to reclaim the old objects (1.6 s). Any unpushed local work on that clone is lost
  by the reset, so push or export it first. Re-cloning is the equivalent.

So every other clone and machine needs an explicit resync step after each compact; a scheduled
compaction must tell them (or the compaction bead must make the resync automatic).

## AC3: write timing, 100 `bd update --set-metadata` per series, server mode

| run | commit-per-write median / p95 ms | batch (`--dolt-auto-commit=batch`) median / p95 ms |
|---|---|---|
| 1 (pre-compact) | 392 / 845 | 350 / 804 |
| 2 (post-compact) | 759 / 1,696 | 1,173 / 2,779 |
| 3 (batch first) | 633 / 1,344 | 756 / 1,942 |
| 4 | 473 / 1,386 | 509 / 1,466 |
| 5 (growth runs) | 580 / 1,486 | 548 / 1,617 |

All 100 of 100 succeeded in every series. The machine was shared with other sessions and the runs
vary 2x between rounds; within a round batch is faster once, slower twice and equal twice. **Batch
does not measurably speed up a write in server mode.** Batch committed at push time: 100 batched
writes added 0 commits (402 before and after), `bd dolt commit` then made 1 commit (1.8 s), and
`bd dolt push` took 8.5 s. Note a later commit-per-write series commits any pending batched changes
too ("Nothing to commit" at push time after run 4).

Growth after `bd gc` (full GC), 100 writes each: commit-per-write 36.3 → 38.4 MB (about 21 KB per
write, 100 commits); batch 38.4 → 39.4 MB (about 10 KB per write, 0 commits, +1 on commit).

## AC4: which to build

**Build compact on a threshold. Batch commit is not needed for the first version.**

- Store size and fsck time follow commit count (bw-vctn: 1,561 MB at 69k commits, 336 MB after
  compact). Here compact took 4.2 s on 185 commits and freed 104 MB of 128.5 MB (the journal,
  not data). Batch cuts growth per write by about half (21 → 10 KB) and commits by 100x but has
  no write-time gain, and leaves up to a push interval of writes uncommitted, so a crash or a
  `bd dolt push` from another process sees a stale head.
- The cost the compaction bead must plan for is not compact time but the push: every compact
  needs `bd dolt push --force` to the backup (the project forbids force pushes from Claude
  sessions, so the extension host does it) and every other clone must fetch, `reset --hard` and
  gc. A threshold (rather than a short interval) keeps those events rare. Batch commit lowers how
  fast the threshold is reached, so it can be added later if compactions are too frequent.
