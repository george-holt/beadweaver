#!/usr/bin/env bash
# Build a fresh, token-capped Gas City in WSL under <target-dir> (bw-gesb.2).
#   wsl --cd ~ -- bash /mnt/c/<repo>/scripts/gas/setup-city.sh ~/gas-ci-1 [--dolt-port N]
# Layout: <target>/bin (pinned gc, bd, dolt, jq), <target>/city (the city).
# Side effects beyond <target>: dolt GLOBAL author identity if unset. The city gets its OWN
# supervisor (GC_HOME=<target>/gc-home, own loopback port) so nothing depends on the machine's
# gascity-supervisor unit or ~/gas-exp's gc (bw-ddnm); the unit is neither read nor touched.
# Spends no model quota by itself (cap: haiku, effort low); land-hello.sh spends a little.
# Prerequisites of a clean WSL: docs/testing.md, Gas City section, paragraph "Clean-machine prerequisites".
# Exit 2 = a safety rail refused (nothing installed); other non-zero = a step failed.
set -euo pipefail

GC_V=1.5.0 BD_V=1.3.1 DOLT_V=2.4.2 JQ_V=1.7.1
# Pins checked against upstream 2026-10-09 (bw-gesb.5): gc/bd/jq against the release checksum lists, dolt against the
# sha256 digest GitHub publishes for the release asset (API assets[].digest); all four matched.
GC_SHA=0ff5cfc3f1cb2e4260d3d93fcce7a4e40bb5675b74eb9de185156757d4f7fa9c   # gascity_1.5.0_checksums.txt
BD_SHA=3219443a9734b89b93fb16ee8d65844759fa1b3cd3cf139c606b7353cfb0715c   # beads v1.3.1 checksums.txt
DOLT_SHA=5d95a271149dc6ea97f47157af7ba9a0df5e8d4e9bbac4d79c169f2faa3cfb9e # GitHub release-asset digest, v2.4.2 (dolt publishes no checksum file)
JQ_SHA=5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5   # jq-1.7.1 sha256sum.txt

refuse() { echo "setup-city: REFUSED: $*" >&2; exit 2; }

TARGET= PORT=
while [ $# -gt 0 ]; do
  case $1 in
    --dolt-port) PORT=${2:-}; shift 2 ;;
    -*) refuse "unknown option $1" ;;
    *) [ -z "$TARGET" ] || refuse "more than one target"; TARGET=$1; shift ;;
  esac
done
[ -n "$TARGET" ] || refuse "usage: setup-city.sh <target-dir> [--dolt-port N]"

# --- safety rails: all before anything is downloaded or written ---
case "$(pwd -P)" in /mnt/*) refuse "cwd is under /mnt (a Windows tree): WSL tools there fire this repo's bd prime hook and start a stray Dolt in its .beads. Use: wsl --cd ~ -- bash ..." ;; esac
TARGET=$(realpath -m -- "$TARGET")
case "$TARGET" in /mnt/*) refuse "target $TARGET is under /mnt (Windows filesystem)" ;; esac
case "$TARGET" in "$HOME/gas-exp"|"$HOME/gas-exp"/*) refuse "~/gas-exp is the shared spike city (bw-qygp.1); never touched" ;; esac
[ "$PORT" != 3308 ] || refuse "port 3308 is held by this repo's Windows Dolt"
[ -z "$PORT" ] || refuse "--dolt-port $PORT unsupported: the city's Dolt takes an ephemeral port (only 3308 is refused)"
[ ! -e "$TARGET/city" ] || refuse "$TARGET/city already exists; tear it down and pick a new target"

# clean-machine prerequisites (bw-ddnm): fail clearly, before anything is downloaded
for c in curl tar sha256sum python3 tmux git; do command -v "$c" >/dev/null || refuse "prerequisite '$c' not installed in WSL"; done
systemctl --user show-environment >/dev/null 2>&1 || refuse "no systemd user manager: set [boot] systemd=true in /etc/wsl.conf, then wsl --shutdown (the city's own supervisor runs as a systemd user unit)"
[ -x "$HOME/.local/bin/claude" ] || refuse "claude not at ~/.local/bin/claude: install Claude Code natively in WSL and log in (claude auth status)"
[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ] || echo "setup-city: warning: linger is off for $USER; the supervisor unit stops when your last WSL session ends (loginctl enable-linger $USER)" >&2

BIN=$TARGET/bin CITY=$TARGET/city DL=$TARGET/dl
mkdir -p "$BIN" "$DL"
# WSL inherits the Windows PATH; drop it so no Windows bd/claude shim is found. Native claude is in ~/.local/bin.
PATH=$(printf %s "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd:)
export PATH="$BIN:$HOME/.local/bin:$PATH"

fetch() { # url sha256 out
  curl -fsSL -o "$3" "$1"
  echo "$2  $3" | sha256sum -c - >/dev/null || { echo "setup-city: sha256 mismatch for $1" >&2; exit 1; }
}
unpack() { # tarball name
  mkdir -p "x-$2" && tar -xzf "$1" -C "x-$2"
  install -m755 "$(find "x-$2" -type f -name "$2" | head -1)" "$BIN/$2"
}
cd "$DL"
fetch "https://github.com/gastownhall/gascity/releases/download/v$GC_V/gascity_${GC_V}_linux_amd64.tar.gz" $GC_SHA gc.tgz
fetch "https://github.com/gastownhall/beads/releases/download/v$BD_V/beads_${BD_V}_linux_amd64.tar.gz" $BD_SHA bd.tgz
fetch "https://github.com/dolthub/dolt/releases/download/v$DOLT_V/dolt-linux-amd64.tar.gz" $DOLT_SHA dolt.tgz
fetch "https://github.com/jqlang/jq/releases/download/jq-$JQ_V/jq-linux-amd64" $JQ_SHA "$BIN/jq"
chmod +x "$BIN/jq"
unpack gc.tgz gc; unpack bd.tgz bd; unpack dolt.tgz dolt
cd "$TARGET"; rm -rf "$DL"

# --- this city's own supervisor: isolated GC_HOME + its own port, never the machine's 8372 ---
export GC_HOME=$TARGET/gc-home
mkdir -p "$GC_HOME"
SPORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
printf '[supervisor]\nport = %s\n' "$SPORT" > "$GC_HOME/supervisor.toml"
printf 'export GC_HOME=%q\nexport PATH=%q\n' "$GC_HOME" "$BIN:$HOME/.local/bin:$PATH" > "$TARGET/env.sh"

echo "setup-city: gc $(gc version 2>&1 | head -1); $(bd version 2>&1 | head -1); $(dolt version 2>&1 | head -1); $(jq --version)"

# gc start is blocked without a dolt author identity
if [ -z "$(dolt config --global --get user.name 2>/dev/null || true)" ]; then
  dolt config --global --add user.name "Gas Scratch"
  dolt config --global --add user.email "gas-scratch@localhost"
fi

# --- the city ---
cd "$TARGET"
gc init --template gascity --default-provider claude --skip-provider-readiness --yes --no-start "$CITY" >/dev/null
# no always-on mayor: an idle conversational agent only burns quota
python3 - "$CITY/pack.toml" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p).read()
s = re.sub(r'\n?\[\[named_session\]\]\s*\ntemplate = "mayor"\s*\nmode = "always"\s*\n?', '\n', s)
open(p, 'w').write(s)
PY
cd "$CITY"
# bw-gesb.2: cap the provider so a scratch city cannot spend real quota. gc init already
# writes [providers.claude]; add option_defaults to that table (a second table is a TOML error).
python3 - city.toml <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
old = 'ready_delay_ms = 0\n'
assert s.count(old) == 1 and 'option_defaults' not in s, 'unexpected city.toml shape'
open(p, 'w').write(s.replace(old, old + 'option_defaults = { model = "haiku", effort = "low" }\n'))
PY
gc agent add --name worker >/dev/null
cat > agents/worker/prompt.template.md <<'MD'
You are the {{ .AgentName }} agent, a small worker. Do exactly one task, then exit.

## Startup
Claim your work with the hook (do not query for work yourself):

```bash
gc hook --claim --drain-ack --json
```

If the result action is `drain`, there is no work: exit. If it is `work`, read the returned
`bead_id` with `gc bd show <id>`.

## Do the work
Follow the bead's title and description literally. Work only inside your current working
directory. Do not touch anything outside it.

## Finish
Close the bead with `gc bd close <id> --reason "<what you did>"`, then exit.
MD
gc start "$CITY" 2>&1 | tail -5
echo "setup-city: city ready at $CITY (own supervisor on 127.0.0.1:$SPORT). Use its tools with: . $TARGET/env.sh"
