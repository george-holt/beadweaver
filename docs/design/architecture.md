# Architecture

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g)

*(partly built: the extension skeleton ([package.json](../../package.json), [src/extension.ts](../../src/extension.ts)), the backend interface ([src/backend/types.ts](../../src/backend/types.ts)) and the `bd` adapter ([src/backend/bdBackend.ts](../../src/backend/bdBackend.ts)) exist, covering `list`, `show` and `ready` only. The views below are not built.)*

## Shape

```
VS Code views & commands  (tree views, detail panel, create/edit/close)
            │
            ▼
   Backend / provider interface   ← views depend only on this
            │
   ┌────────┴─────────┬──────────────────┐
   ▼                  ▼                  ▼
 bd CLI adapter    Gas Town backend   Gas City backend
 (bw-1vx.2)  (later, n4c)       (later, hs8)
```

## Rules

- **Views never call `bd` directly.** They go through the backend interface,
  so another work-tracking backend can be added without reworking them.
- **The `bd` adapter drives the CLI with JSON output** (`bd ... --json`)
  rather than reading Beads' Dolt storage directly, so Beadweaver doesn't
  depend on storage internals.
- **The interface is designed from evidence.** Before `bw-1vx.2`
  fixes the interface, `bw-7hi` establishes what Gas Town and Gas
  City expose. Until then, keep the interface to what the MVP views need.

## The `bd` adapter

- `BdBackend` takes a workspace root and an injectable runner (`BdRunner`), so
  parsing and error mapping are unit-tested without `bd` installed; `execBd` is
  the real runner.
- Errors are a typed `BackendError` with kind `bd-missing`, `no-workspace`,
  `command-failed` or `bad-output`, so views can show a specific message.
- **No-workspace is detected by the `.beads/` directory, not by `bd`**: outside
  a workspace `bd list --json` exits 0 and prints `[]` (plus warnings on
  stderr), which is indistinguishable from an empty workspace.
- `bd show --json` returns an array; `show` unwraps the single element.
- `ready` passes `--exclude-type=epic,decision`, the project's ready query for
  picking work.
- On Windows `bd` is an npm `.cmd` shim, which `execFile` cannot run without a
  shell, so `execBd` uses `shell: true` there. That is why `show` rejects ids
  outside `[A-Za-z0-9._-]`, and why cmd.exe's exit code 9009 maps to `bd-missing`.

- **`list` is not truncated at 50 (bw-anju, bd 1.2.2).** `bd list --help` says
  "default 50", but on a synthetic 5000-issue workspace `bd list --json` with no
  flags returned all 4468 non-closed issues; `--limit 50` returned 50, `--limit 0`
  4468. The adapter therefore passes no `--limit`. Closed issues are hidden by
  default (`--all` adds them: 4964 returned; 36 of the 5000 imported were
  missing from that count, cause not investigated). Re-check if a bd upgrade
  changes this.
- **List cost at ~5000 issues (bd 1.2.2, Windows):** `bd list --json` takes
  ~0.8-0.9 s (919/811/834 ms) and emits ~4.6 MB of JSON (issues with ~500-char
  descriptions). The adapter's `list()` itself was not timed. Cache or page the
  tree view only if real workspaces approach this size; none do today.

## Open questions

- Which `bd` version is the minimum supported, and how is it detected?
- How do views learn about changes made outside VS Code (another terminal,
  an AI agent)? File watching on `.beads/`, polling, or something `bd`
  provides?
- One backend instance per workspace folder, or per `.beads/` workspace?
