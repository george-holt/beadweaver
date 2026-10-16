#!/usr/bin/env bash
# Install or update the Beadweaver pack (pack/; bw-hs8.8) in a scratch city, pinned to a commit of
# this repo, as a city-wide default rig import (bw-hs8.16):
#   wsl --cd ~ -- bash /mnt/c/<repo>/scripts/gas/install-pack.sh ~/gas-ci-1 [<revision>]
# <revision> is a commit-ish of THIS repo (default: HEAD), resolved to a full sha. The pack/ tree
# at that commit is extracted into <target>/packs/beadweaver-<sha> -- never the live checkout, so
# the install is a frozen, content-addressed copy, not a path into a branch that can move under
# it -- and that path is written as city.toml's [defaults.rig.imports.beadweaver], the same shape
# `gc init --template gastown` uses for its own [defaults.rig.imports.gastown]
# (docs/spikes/gas-install-findings.md section 2): every rig added to the city afterwards (`gc rig
# add`, no --include needed) picks up the bw-worker agent and the bw-verify/bw-land exec orders
# automatically, at the pinned revision (`gc import why beadweaver --rig <rig>` reports it).
# Re-running with the same revision against an already-current install is a no-op (prints "already
# installed", touches nothing); a different revision extracts a new snapshot and repoints the pin
# -- the previous snapshot is left on disk under its own sha, not deleted, so a rollback to it only
# needs city.toml's pin moved back (the shape npm run promote / bw-hs8.11 expects).
# Prerequisites: a city already built by setup-city.sh (this script does not create one).
# Exit 2 = a safety rail refused (nothing written); other non-zero = a step failed.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$HERE/../.." && pwd)

refuse() { echo "install-pack: REFUSED: $*" >&2; exit 2; }

TARGET=${1:?usage: install-pack.sh <target-dir> [<revision>]}
REVISION=${2:-HEAD}

# --- safety rails: same as setup-city.sh, before anything is read or written ---
case "$(pwd -P)" in /mnt/*) refuse "cwd is under /mnt (a Windows tree): WSL tools there fire this repo's bd prime hook and start a stray Dolt in its .beads. Use: wsl --cd ~ -- bash ..." ;; esac
TARGET=$(realpath -m -- "$TARGET")
case "$TARGET" in /mnt/*) refuse "target $TARGET is under /mnt (Windows filesystem)" ;; esac
case "$TARGET" in "$HOME/gas-exp"|"$HOME/gas-exp"/*) refuse "~/gas-exp is the shared spike city (bw-qygp.1); never touched" ;; esac

CITY=$TARGET/city
CITY_TOML=$CITY/city.toml
[ -f "$CITY_TOML" ] || refuse "no city at $CITY (no city.toml); run setup-city.sh first"

# Resolves <root>'s git directory ourselves rather than trusting `git -C <root>` to find it: a
# bead worktree's `.git` file holds a Windows-style path (`gitdir: C:/Users/.../worktrees/<id>`,
# written by Windows git), which WSL's native git cannot parse at all (confirmed hands-on: `git -C
# <worktree>` fails "not a git repository", trying to resolve it as a POSIX path literally). A
# linked worktree's own gitdir is two levels below the shared repo's `.git` (`.git/worktrees/<id>`)
# -- which holds the one object database every worktree's commits live in -- so resolving straight
# to that shared dir (skipping the worktree-specific one entirely) is enough for the read-only,
# commit-addressed operations this script needs (rev-parse, log, archive); no working tree or
# index is touched.
resolve_gitdir() {
  local root=$1 gitfile="$1/.git" line path drive
  if [ -d "$gitfile" ]; then printf '%s\n' "$gitfile"; return; fi
  [ -f "$gitfile" ] || { echo "install-pack: $root is not a git repository" >&2; return 1; }
  line=$(cat "$gitfile")
  path=${line#gitdir: }
  path=$(printf '%s' "$path" | tr '\\' '/')
  case "$path" in
    [A-Za-z]:/*)
      drive=$(printf '%s' "${path%%:*}" | tr '[:upper:]' '[:lower:]')
      path="/mnt/$drive${path#*:}"
      ;;
  esac
  case "$path" in
    */worktrees/*) path=$(dirname "$(dirname "$path")") ;;
  esac
  printf '%s\n' "$path"
}

GITDIR=$(resolve_gitdir "$REPO_ROOT")
gitarc() { git --git-dir="$GITDIR" "$@"; }

SHA=$(gitarc rev-parse "$REVISION^{commit}") || refuse "revision $REVISION not found via $GITDIR"
SUBJECT=$(gitarc log -1 --format=%s "$SHA")

DEST=$TARGET/packs/beadweaver-$SHA

CURRENT_VERSION=$(python3 - "$CITY_TOML" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
m = re.search(r'\[defaults\.rig\.imports\.beadweaver\]\nsource = "[^"\n]*"\nversion = "([^"\n]*)"\n', s)
print(m.group(1) if m else '')
PY
)

if [ "$CURRENT_VERSION" = "sha:$SHA" ] && [ -f "$DEST/pack.toml" ]; then
  echo "install-pack: already installed at sha:$SHA ($SUBJECT); no change"
  exit 0
fi

mkdir -p "$TARGET/packs"
rm -rf "$DEST.tmp" "$DEST"
mkdir -p "$DEST.tmp"
gitarc archive "$SHA" -- pack | tar -x --strip-components=1 -C "$DEST.tmp"
mv "$DEST.tmp" "$DEST"

python3 - "$CITY_TOML" "$DEST" "$SHA" <<'PY'
import re, sys
p, dest, sha = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(p).read()
block = f'[defaults.rig.imports.beadweaver]\nsource = "{dest}"\nversion = "sha:{sha}"\n'
exact = re.compile(r'\[defaults\.rig\.imports\.beadweaver\]\nsource = "[^"\n]*"\nversion = "[^"\n]*"\n')
if exact.search(s):
    s = exact.sub(block, s, count=1)
else:
    assert '[defaults.rig.imports.beadweaver]' not in s, 'unexpected existing [defaults.rig.imports.beadweaver] shape in city.toml'
    anchor = '[defaults.rig.imports]\n'
    assert anchor in s, 'city.toml missing [defaults.rig.imports]; unexpected shape (run setup-city.sh first)'
    idx = s.index(anchor) + len(anchor)
    s = s[:idx] + block + s[idx:]
open(p, 'w').write(s)
PY

# Picks up the city.toml edit in an already-running city; harmless if the city isn't running.
PATH=$(printf %s "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd:)
if PATH="$TARGET/bin:$PATH" GC_HOME="$TARGET/gc-home" command -v gc >/dev/null 2>&1; then
  PATH="$TARGET/bin:$PATH" GC_HOME="$TARGET/gc-home" gc --city "$CITY" reload >/dev/null 2>&1 || true
fi

echo "install-pack: beadweaver pack pinned at sha:$SHA ($SUBJECT)"
echo "install-pack: installed into $DEST"
echo "install-pack: city.toml defaults.rig.imports.beadweaver -> source=$DEST version=sha:$SHA"
