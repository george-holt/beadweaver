# Spike: Dolt topology under Gas Town and Gas City (bw-jwcu)

Answers bw-jwcu's four questions about how Gas Town and Gas City each run and discover their
Dolt store, and the NOTES follow-up (can prefix routing bridge to a Windows-hosted Dolt). Builds
on hands-on install findings in [gas-install-findings.md](gas-install-findings.md) (bw-nfjx) and
[gas-lifecycle.md](gas-lifecycle.md); feeds [bw-n4c](../decisions/archive/product.md),
[bw-hs8](../design/gas-city-bridge.md) and [bw-7hi](gas-integration-surfaces.md).

**Method.** Shallow clones of upstream, read in WSL (never this repo's `.beads`):
`github.com/gastownhall/gastown` at `649b832b7672bc7a2dbef26f5983aba6198b819b` (2026-07-23) and
`github.com/gastownhall/gascity` at `f63ca535eb11d147855d83dbb1ab10b66450d701` (2026-10-13), both
cloned into `~/jwcu-src/` in the existing WSL Ubuntu distro (the one used by bw-nfjx). `bd 1.3.1`
on Windows, release binaries `gc 1.5.0`/`gt 1.2.1`/`dolt 2.4.2` from bw-nfjx's `~/gas-exp/bin`
(still present). Every citation below is a line in one of those two clones unless marked
otherwise. A live cross-WSL/Windows Dolt connection test was not run in the session that wrote
this spike — see the NOTES section below — but was run in a follow-up session (bw-hs8.2,
2026-10-13).

## Q1. Is Gas City's per-city Dolt server a bd shared-server, or its own managed server?

**Its own managed server — never bd's `--shared-server` mode.** Confirmed two ways:

- Hands-on (bw-nfjx, already recorded): `bd dolt show --json` inside a running scratch city
  returned `shared_server: false` ([gas-install-findings.md:38-41](gas-install-findings.md)).
- Source: `gc init` accepts `--beads-target local|external` (default `local`) and
  `--beads-transport proxied|direct` (default `proxied`) — gascity's own vocabulary, not bd's
  (`cmd/gc/init_hosted_dolt.go:60-80`, `hostedDoltInitOptions.validateSelectors`). The *default*
  path (`proxied`/`local`) is gascity managing its own `dolt sql-server` process per city; `gc`
  never sets `dolt.shared-server: true` in the beads config it writes. The resulting
  `.beads/metadata.json` reports `dolt_mode: "proxied-server"` — a fourth value bd's own
  `embedded`/`server` distinction doesn't have (`internal/beads/factory.go:352-373`, which
  switches on exactly `"", "server", "embedded", "proxied-server"`).
- An *external* target is also first-class: `gc init --beads-target external --dolt-host
  --dolt-port --dolt-database` (confirmed working end-to-end in
  [gas-lifecycle.md:234-251](gas-lifecycle.md)) — still not bd's shared-server flag; it is
  gascity pointing its own client at an operator-supplied Dolt instance.

So the answer holds for both of gascity's own modes: a scratch city never becomes a participant
in bd's `--shared-server` singleton (fixed port 3308, one process for every bd project on the
machine, per [dolt-storage-modes.md:44](dolt-storage-modes.md)); it is always either a Gas
City-managed per-city server (`proxied`) or an explicitly external one (`external`), both
distinct from bd's own three-way `embedded | server | shared-server` split.

## Q2. Town and city topologies; side by side; client discovery

**Gas Town: one `dolt sql-server` process per town, port 3307 by default, serving `hq` plus one
database per rig in a single shared data directory.**

- Town install always runs `bd init --prefix hq --server --server-port <port>`
  (`internal/cmd/install.go:664-665`, `buildBdInitArgs`) — bd's classic per-repo **server** mode
  (never embedded: `bd init --prefix hq --server` cannot produce `dolt_mode: embedded`). Default
  port 3307, overridable (`internal/cmd/install.go:93` `--dolt-port` flag;
  `internal/config/env.go:443`).
- `gt rig add <name>` creates the rig's own *database* — not a new server — under the town's one
  data directory: `rigDir := filepath.Join(config.DataDir, rigName)`
  (`internal/doltserver/doltserver.go:2582-2607`, `InitRig`). This matches the bead description's
  "a town database 'hq' plus one database per rig" and the hands-on finding that rig beads land
  in a differently-named database from the rig's configured prefix unless renamed
  ([gas-install-findings.md:188-198](gas-install-findings.md), the `gt rig add` × `bd
  rename-prefix` workaround).
- **No embedded mode**: every code path that provisions town or rig beads goes through `bd init
  --server` or `InitRig`'s managed-server bootstrap; nothing in `internal/doltserver` or
  `internal/cmd/install.go` calls plain `bd init` without `--server`. Confirms the bead's premise
  for Gas Town.

**Gas City: one managed `dolt sql-server` process per city, ephemeral port by default (hashed
from the city path), host/port overridable per rig.**

- `DoltConfig.Port` doc comment, verbatim: "0 means use ephemeral port allocation (hashed from
  city path). Set explicitly to override." (`internal/config/config.go:2120-2126`). Matches the
  hands-on city1 Dolt landing on 35575 then a different ephemeral port on a second city
  ([gas-lifecycle.md:202](gas-lifecycle.md), [gas-install-findings.md:41](gas-install-findings.md)).
- **Per-rig override, and it is explicitly designed for cross-server use**: `RigConfig.DoltHost`
  / `DoltPort`, doc comment verbatim: "overrides the city-level Dolt host for this rig's beads.
  Use when the rig's database lives on a different Dolt server (e.g., shared from another city)."
  (`internal/config/config.go:656-663`). When set, gascity's own controller commands prefix their
  `bd` invocations with `BEADS_DOLT_SERVER_PORT=<port>` (same comment, :663) — the same
  `BEADS_DOLT_SERVER_HOST/_PORT` environment variables bd itself exposes
  ([dolt-storage-modes.md:108-110](dolt-storage-modes.md)). So this knob is not a gascity-internal
  convention; it is gascity driving bd's own remote-server client path per rig.

**Side by side:** confirmed by running, not just read — city and town ran concurrently with
independent Dolt servers and no conflict (ports 35575-ish and 3308/3399;
[gas-install-findings.md:38](gas-install-findings.md)).

**Client discovery of server + database for a rig**, in both systems, bottoms out in the same
place: a `.beads` directory's own `metadata.json` (`dolt_mode`, `dolt_database`,
`dolt_server_host/port` when set) or `dolt-server.port` file
([dolt-storage-modes.md:49-56](dolt-storage-modes.md)) — not a live RPC to a registry. Finding
*which* `.beads` directory answers for a given bead id is two independent, file-based mechanisms,
both of which this spike read in source:

1. **`routes.jsonl`** (town- or city-root level): a prefix → **relative path** map. "This mirrors
   the structure in bd's internal/routing package" (`internal/beads/routes.go:1-20`, doc comment)
   — the format originates with bd itself; gt only reads/writes it. Resolution is always
   `filepath.Join(townRoot, route.Path)` (`routes.go:269-286` `GetRigPathForPrefix`, `:483-518`
   `ResolveBeadsDirForID`) — Go's `filepath.Join` has no special case for an absolute second
   argument, so **the `path` field cannot itself name a remote host; it only ever picks a local
   directory**, whose *own* `metadata.json` is what actually determines host/port.
2. **`.beads/redirect`** (worktree level only — crew, polecats, refinery): a single-line plain-text
   file, resolved by `ResolveBeadsDir` (`internal/beads/beads_redirect.go:28-72`). Unlike routes,
   this one **does** support an absolute path as-is (`:51-55`, `:97-101`): `if
   filepath.IsAbs(redirectTarget) { resolved = filepath.Clean(redirectTarget) }`. gc/gt generate
   relative redirects in practice (`ComputeRedirectTarget`, `:225-368`, always builds
   `strings.Repeat("../", depth) + ".beads"` or similar), but the resolver itself places no
   restriction on an absolute target reaching outside the town root — confirmed by reading the
   function, not by a tool-enforced guard (`pathWithin` checks exist elsewhere in `routes.go`,
   e.g. `GetRigDirForName`, but `ResolveBeadsDir` itself has none).

## Q3. Does `bw` collide with any Gas Town/City rig prefix, and what must routing do about it?

**No collision observed, and the bridge design (bw-puhq) means one structurally cannot occur.**
Every prefix seen in any `routes.jsonl` across the bw-nfjx/bw-vafr/bw-ddnm spikes is `ci`, `hq`,
`pr`, `pb`, `qq`, or a rig name — `bw` appears in none
([gas-city-bridge.md:50](../design/gas-city-bridge.md)). More fundamentally: `gc sling` refuses a
cross-store route outright ([gas-install-findings.md:74-75](gas-install-findings.md)), and the
accepted bridge design never lets a `bw-` id enter a Gas store directly — it copies a snapshot
into a new city/rig-native bead with the city's own prefix
([gas-city-bridge.md "1. Identity"](../design/gas-city-bridge.md)). So the collision bw-jwcu was
asked to check for is prevented by that design choice, not by any registry: `CheckPrefixAvailable`
(`routes.go:196-221`) and `FindConflictingPrefixes` (`:223-246`) only check *within one town's own*
`routes.jsonl` — there is no cross-town or cross-installation prefix registry in either upstream
project. A human could still create a Gas Town rig and name its prefix `bw` with nothing in gt
stopping them (the check is local-uniqueness only); that would only matter if the bridge design
ever changed to route `bw-` ids directly into a Gas store, which it does not.

**What Gas backends must do about routing today: nothing extra for prefix collision** — the
relevant existing safeguard is the general one `bw-gwze`/`bw-qscg` already flagged (a shared Dolt
*server* hosting two differently-prefixed databases is the actual hazard, not Gas Town/City's own
prefix space, [architecture.md](../design/architecture.md#the-bd-adapter)), and that hazard does
not apply here because the city/town's Dolt server is never the same server as the user's.

## Q4. What the Beadweaver storage-mode abstraction must expose

Covered as **design** (not yet built) in
[gas-city-bridge.md §5](../design/gas-city-bridge.md#5-what-the-read-path-must-expose); this
spike adds the exact code locations that confirm the gap and narrows it:

- `src/backend/storageProfile.ts:70` treats any `dolt_mode` other than `"server"` as `embedded`.
  Gas City's own code enumerates `dolt_mode` as `"", "server", "embedded", "proxied-server"`
  (`internal/beads/factory.go:352-373`, cited above) — so a city/rig directory's `metadata.json`
  would be silently misclassified as `embedded` by the existing detector, exactly as
  gas-city-bridge.md already flagged, now with the upstream enum confirmed by source rather than
  by one observed JSON file.
- **Gas Town's own store would *not* hit this gap**: it is always literal `bd init --server`
  (confirmed under Q2), which already maps to `StorageMode = 'local-service'` under the existing
  three-way type (`src/backend/storageProfile.ts`, `types.ts:6`). The fourth `dolt_mode` value is
  a Gas-City-specific addition to the detector's input space, not a Gas-Town one.
- `src/backend/types.ts:58`'s fixed error union has no city-side kind, matching
  gas-city-bridge.md's "A distinct failure kind (`city-unreachable`)" ask — unchanged by this
  spike, just reconfirmed against the current code.

## The NOTES question: can `routes.jsonl`/redirect bridge to a Windows-hosted Dolt (127.0.0.1:3308)?

**In principle, yes, by two independent mechanisms confirmed in source — but not exercised live
in this session.** Reasoning, combining what Q2 established with the already-recorded
mirrored-networking fact ([bw-gesb.7](../decisions/archive/product.md#wsl-networking-is-mirrored-2026-10-10-bw-gesb7)):

1. **`routes.jsonl` cannot encode a remote host itself** (Q2, `filepath.Join` has no absolute-path
   special case) — so it cannot "bridge" directly. It can only ever select a *local-to-the-town*
   directory. For that directory to actually reach a Windows-hosted server, its own
   `metadata.json`/`dolt-server.port` would have to say `dolt_mode: server`, host `127.0.0.1`,
   port `3308` — which is a config fact, not a routing fact.
2. **`.beads/redirect` can encode an absolute path** (Q2, `ResolveBeadsDir`,
   `beads_redirect.go:51-55`), including one under `/mnt/c` (the 9p-mounted Windows filesystem,
   already used successfully for a rig in [gas-lifecycle.md:150-151](gas-lifecycle.md)). A
   redirect pointing at such a path would resolve to whatever `metadata.json` lives there.
3. **Gas City's `DoltHost`/`DoltPort` per-rig override is the cleanest of the three**: it is a
   first-class config field whose own doc comment names cross-server use as the intended case
   (Q2, `config.go:656-663`), consumed as `BEADS_DOLT_SERVER_HOST/_PORT` — the exact env vars bd's
   remote-server client reads (`dolt-storage-modes.md:108-110`, Q2 "external"/"local" direct
   mode). This needs no path trickery at all: set `dolt_host = "127.0.0.1"`, `dolt_port = "3308"`
   on a rig and gascity's shelled-out `bd` calls would, per the mirrored-networking fact, dial the
   Windows Dolt server exactly as a WSL-native `bd` pointed at the same host:port already does for
   a scratch workspace ([gas-lifecycle.md:213-225](gas-lifecycle.md), which is itself the
   plain-`bd`, not-through-`gc` precedent this answer extrapolates from).

All three readings are source-level inference plus an adjacent already-verified fact
(mirrored networking), not a reproduced end-to-end result on their own. **Update (bw-hs8.2,
2026-10-13): live-tested, interactively (human typed each store-topology-guard `confirm`) — a
genuinely Windows-hosted Dolt server, reached from WSL via `gc`'s external/direct Dolt mode
(mechanism 3's underlying connection path).** Method: a scratch `dolt sql-server --port 23308
--host 127.0.0.1` started on Windows (a throwaway temp dir, never this repo's own store), with a
scratch database `gcprobe2` created on it (`dolt --host 127.0.0.1 --port 23308 ... sql -q "create
database gcprobe2"`). From WSL (`~/gas-exp/bin`, same `gc 1.5.0`/`bd 1.3.1`/`dolt 2.4.2` as the rest
of this spike): confirmed reachability first (`exec 3<>/dev/tcp/127.0.0.1/23308` succeeded, same
mirrored-networking fact as bw-gesb.7 but against this new port), then:

```
gc init --template gascity --default-provider claude --skip-provider-readiness --yes --no-start \
  --beads-target external --beads-transport direct \
  --dolt-host 127.0.0.1 --dolt-port 23308 --dolt-database gcprobe2 ~/bw-hs82-city
```

succeeded ("Next: cd ~/bw-hs82-city && gc start") and wrote the full ~30-table bd schema into
`gcprobe2` (confirmed via `show tables` against the Windows server directly), with
`~/bw-hs82-city/.beads/metadata.json` recording `dolt_server_host: "127.0.0.1"`, `dolt_server_port:
23308`, `dolt_database: "gcprobe2"`. Then, from that WSL city directory, `bd create --id bw-zgaa
--title "bw-hs8.2 cross-boundary probe" --force --json` (`--force` only to override the scratch
database's own derived `bhc-` prefix check, unrelated to the cross-boundary question) succeeded,
and a separate `dolt` client run directly on the Windows side (`dolt --host 127.0.0.1 --port 23308
... sql -q "select id, title, status from issues where id='bw-zgaa'"`) showed the row — proving the
write made by the WSL `bd` process landed on the Windows-hosted server, not some WSL-local
fallback. Cleanup: `bd close bw-zgaa` from WSL, `rm -rf ~/bw-hs82-city`, the scratch `dolt
sql-server` process stopped and its temp data directory removed; this repo's own live store
(Windows `dolt.exe` PIDs unrelated to the scratch run) was never touched.

This combines bw-gesb.8 (plain WSL `bd` reads/writes the live Windows-hosted store via a manually
written `metadata.json`) with bw-gesb.9 (`gc`'s external-store mode works, but only tested against
a WSL-local disposable Dolt) into the one combination neither spike reached on its own: `gc`
itself, not just `bd`, driving a Windows-hosted server from WSL. This exercises the *city-level*
`--dolt-host`/`--dolt-port` flags, not the narrower *per-rig* `RigConfig.DoltHost`/`DoltPort`
override the NOTES question named — but both are the identical client-side mechanism
(`BEADS_DOLT_SERVER_HOST`/`_PORT`, per `config.go:656-663`'s own doc comment cited above), so this
result answers the underlying question (can gc's external-Dolt client path reach a Windows host
from WSL) without needing a full rig-level setup to re-confirm the same wire path. **Still not
established: the per-rig override specifically (a rig inside an otherwise-local city pointed at a
different server than its city's own)** and the `.beads/redirect` absolute-path mechanism — neither
was exercised, since the city-level result already answers the NOTES question's core yes/no and a
human's live-session time is the scarce resource here, not the mechanism.

## Not established

- The per-rig `DoltHost`/`DoltPort` override specifically, and the `.beads/redirect` absolute-path
  mechanism — the NOTES update above confirmed the city-level external-Dolt path instead (same
  underlying wire mechanism); neither of the other two was separately exercised.
- `wsl.exe gc bd ...` call latency from a Windows extension host (gas-city-bridge.md §5 already
  lists this as not measured; unchanged here).
- Whether a human operator could, in practice, end up with a Gas Town rig prefixed `bw` by
  accident — not tested, and per Q3 not currently a risk given the bridge design.
- Gas City's own `routes.jsonl` consumer code was read only enough to confirm it exists
  (`internal/storeref/resolve.go`, `internal/rig/provision.go`) and uses the same file name and
  prefix→path shape observed experimentally in gas-city-bridge.md; it was not read line-by-line
  the way gastown's `routes.go` was, on the judgment that the two are already confirmed
  interoperable in practice (gas-install-findings.md, gas-lifecycle.md) and the architectural
  question (can `path` encode a host) is answered either way.

## Recommendation / follow-ups

- File under **bw-hs8**: teach `storageProfile.ts` to classify `dolt_mode: "proxied-server"` as
  non-`embedded` (today it silently falls into `embedded`, Q4) before any Gas City read path is
  built on top of it.
- The live cross-boundary bridge test (NOTES question) is now done (bw-hs8.2) — no further
  follow-up needed unless a future design wants native routing instead of copy-and-link, in which
  case the per-rig override and `.beads/redirect` mechanisms (still unexercised, see "Not
  established") would need their own live test.
- No follow-up for Q3: the collision risk the bead asked about does not arise under the accepted
  bridge design; nothing to build.
