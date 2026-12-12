# Release: one command publishes to both stores

Status: **built (bw-0mc)**. `npm run release` (`scripts/release/publish.js`, tests in `publish.test.js`).

The user publishes by running this one command on the user's machine, with tokens from the environment. No token is
stored in GitHub, and no workflow or agent publishes: the forbidden-actions guard denies publishing and is unchanged.
The publisher is `Beadweaver` (bw-dwpm): the Marketplace publisher ID, which cannot be changed, so the extension ID is
`Beadweaver.beadweaver` and VS Code keeps its global storage in `beadweaver.beadweaver/`. The user created the Marketplace
publisher and claims the Open VSX namespace `Beadweaver`; creating the tokens is also the user's step.

`npm run release` publishes. `npm run release -- --dry-run` does everything except publish; it is what tests and
agents use.

| step | passes when |
|---|---|
| tokens | `VSCE_PAT` and `OVSX_PAT` are both set in the environment (each tool reads its own; neither is put on a command line) |
| release check | `npm run release:check` ([release-check.md](release-check.md)) exits 0 |
| package | `npm run package` writes one universal `out/release/beadweaver-<version>.vsix` |
| validate, Marketplace | not `private`, publisher exactly `Beadweaver` (the old `george-holt` or another spelling is refused), `"preview": true` |
| validate, Open VSX | not `private`, namespace exactly `Beadweaver` (the manifest's publisher), a license, plain `major.minor.patch` version |
| GitHub preflight (bw-cdtm), before packaging | `gh` is installed and signed in (the user's own `gh auth`), `CHANGELOG.md` has a section for the version, and no release or tag `v<version>` exists on `george-holt/beadweaver` |
| publish | `vsce publish --packagePath <vsix>`, then `ovsx publish <vsix>`, the same file |
| GitHub release (bw-cdtm), last | `gh release create v<version> <vsix> --target <packaged commit> --title v<version> --notes-file out/release/notes-<version>.md`, plus `--prerelease` while `package.json` has `"preview": true`; the notes are the version's `CHANGELOG.md` section |

**A real run refuses at the first failed gate**, before packaging or publishing anything. **A dry run keeps going past a
failed gate**, reports every failure and still exits 1, so it shows exactly what a real run would refuse; with every gate
met it prints `DRY RUN OK: nothing was published` and exits 0.

**The outside-trial kit (bw-egej.13).** `npm run trial:kit` (`scripts/release/trial-kit.js`, tests in `trial-kit.test.js`)
builds `out/trial-kit/`: the packaged `beadweaver-<version>.vsix` and `listing.html`, the Marketplace listing
(`docs/marketplace/README.md`) rendered with `marked`, its images copied beside it under `images/`. The user sends that
folder directly to one outside person while the repo is private; the tester works from the listing alone and reaches a
first merged bead unassisted. `-- --no-pack` reuses an existing `out/release/*.vsix`. Choosing the person, sending the kit and
recording the outcome are the user's steps: `bd update bw-egej.13 --set-metadata trial_result=reached-merged-bead`
(what the release check reads), with where they stumbled and what they asked in a bead comment; each stumble becomes a bead.

**Order and partial failure.** The Marketplace goes first; if it fails, Open VSX is not tried. If Open VSX fails after the
Marketplace succeeded, the report says that version is already live on the Marketplace (a published version cannot be
republished, so the next release bumps the version). The GitHub release goes last, so a store failure never leaves a
release pointing at nothing. If it fails after both stores succeeded, the report says that version is already live on the
VS Code Marketplace and Open VSX and prints the exact `gh release create ...` command to finish by hand. If `v<version>`
already exists (release or tag), the run says so at the preflight, before packaging, and publishes nothing; `--dry-run`
runs the same preflight (gh installed and signed in, changelog section present, tag free) and creates nothing. No token
is stored: `gh` uses the user's own login, and no workflow or agent creates the release.

**Why validation is offline.** Neither store offers a dry-run publish, and `ovsx verify-pat` needs the token and the
network. The manifest rules above are what the stores reject most often; the real publish is the final proof.

**Why `ovsx` is run through `npx`.** It is only needed on the user's machine at release time, so it is not a dev
dependency of the repo.
