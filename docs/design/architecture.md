# Architecture

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g)

*(partly built: only the extension skeleton exists — [package.json](../../package.json), [src/extension.ts](../../src/extension.ts) registering `beadweaver.ping`. The backend interface, adapter and views below are not built.)*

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

## Open questions

- Which `bd` version is the minimum supported, and how is it detected?
- How do views learn about changes made outside VS Code (another terminal,
  an AI agent)? File watching on `.beads/`, polling, or something `bd`
  provides?
- One backend instance per workspace folder, or per `.beads/` workspace?
