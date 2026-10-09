#!/usr/bin/env bash
# Offline test of setup-city.sh's safety rails: each must exit 2 before installing anything.
#   wsl --cd ~ -- bash /mnt/c/<repo>/scripts/gas/test-guards.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
fail=0
expect2() { # label, cwd, args...
  local label=$1 cwd=$2; shift 2
  (cd "$cwd" && bash "$HERE/setup-city.sh" "$@" >/dev/null 2>&1); local rc=$?
  if [ $rc -eq 2 ]; then echo "ok   $label (exit $rc)"; else echo "FAIL $label (exit $rc, want 2)"; fail=1; fi
}
expect2 "cwd under /mnt/c" /mnt/c "$HOME/gas-guard-test"
expect2 "target under /mnt/c" "$HOME" /mnt/c/gas-guard-test
expect2 "port 3308" "$HOME" "$HOME/gas-guard-test" --dolt-port 3308
expect2 "target ~/gas-exp" "$HOME" "$HOME/gas-exp"
for d in "$HOME/gas-guard-test" /mnt/c/gas-guard-test; do
  [ ! -e "$d" ] || { echo "FAIL guard left $d behind"; fail=1; }
done
exit $fail
