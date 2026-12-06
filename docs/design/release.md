# Release: one command publishes to both stores

Status: **built (bw-0mc)**. `npm run release` (`scripts/release/publish.js`, tests in `publish.test.js`).

The user publishes by running this one command on the user's machine, with tokens from the environment. No token is
stored in GitHub, and no workflow or agent publishes: the forbidden-actions guard denies publishing and is unchanged.
Creating the `george-holt` publisher accounts (VS Code Marketplace, Open VSX) and their tokens is the user's step.

`npm run release` publishes. `npm run release -- --dry-run` does everything except publish; it is what tests and
agents use.

| step | passes when |
|---|---|
| tokens | `VSCE_PAT` and `OVSX_PAT` are both set in the environment (each tool reads its own; neither is put on a command line) |
| release check | `npm run release:check` ([release-check.md](release-check.md)) exits 0 |
| package | `npm run package` writes one universal `out/release/beadweaver-<version>.vsix` |
| validate, Marketplace | not `private`, publisher `george-holt`, `"preview": true` |
| validate, Open VSX | not `private`, namespace `george-holt`, a license, plain `major.minor.patch` version |
| publish | `vsce publish --packagePath <vsix>`, then `ovsx publish <vsix>`, the same file |

**A real run refuses at the first failed gate**, before packaging or publishing anything. **A dry run keeps going past a
failed gate**, reports every failure and still exits 1, so it shows exactly what a real run would refuse; with every gate
met it prints `DRY RUN OK: nothing was published` and exits 0.

**Order and partial failure.** The Marketplace goes first; if it fails, Open VSX is not tried. If Open VSX fails after the
Marketplace succeeded, the report says that version is already live on the Marketplace (a published version cannot be
republished, so the next release bumps the version).

**Why validation is offline.** Neither store offers a dry-run publish, and `ovsx verify-pat` needs the token and the
network. The manifest rules above are what the stores reject most often; the real publish is the final proof.

**Why `ovsx` is run through `npx`.** It is only needed on the user's machine at release time, so it is not a dev
dependency of the repo.
