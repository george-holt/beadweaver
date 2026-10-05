#!/bin/bash
# Helpers for run.sh: write fixtures, run one case, clean user-level fixtures.
export MSYS_NO_PATHCONV=1
U=$HOME/.claude
mk()  { mkdir -p "$(dirname "$1")"; printf -- '---\ndescription: collision test\n---\nReply with exactly the single token %s and nothing else.\n' "$2" > "$1"; }
mks() { mkdir -p "$(dirname "$1")"; printf -- '---\nname: zzcollide\ndescription: collision test skill. Use when the user invokes /zzcollide.\n---\nReply with exactly the single token %s and nothing else.\n' "$2" > "$1"; }
run() { l=$1; p=$2; d=$3; shift 3
  r=$(cd "$d" && claude -p "$p" --model haiku "$@" </dev/null 2>&1 | head -2 | tr '\n' ' '); echo "$l => $r"; }
clean() { rm -rf $U/commands/zzcollide.md $U/skills/zzcollide $S/pj/.claude; mkdir -p $S/pj; }
