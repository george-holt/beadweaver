#!/bin/bash
# Empirical same-name test for Claude Code slash commands/skills (bw-gmak).
# Results and caveats: docs/design/command-names.md. Needs `claude` on PATH and costs a few haiku
# calls per case. Temporarily writes ~/.claude/commands/zzcollide.md and ~/.claude/skills/zzcollide/
# and removes them after each case. Usage: bash scripts/command-collisions/run.sh [repeats]
N=${1:-1}
here=$(cd "$(dirname "$0")" && pwd)
S=$(mktemp -d)
mkdir -p $S/plug/.claude-plugin $S/pj
printf '{"name":"zzplug","version":"0.0.1","description":"collision test"}' > $S/plug/.claude-plugin/plugin.json
PL=$(cygpath -m $S/plug 2>/dev/null || echo $S/plug)
source "$here/lib.sh"
mk $S/plug/commands/zzcollide.md PLUGIN-CMD
mks $S/plug/skills/zzcollide/SKILL.md PLUGIN-SKILL
for i in $(seq $N); do
  clean; mk $S/pj/.claude/commands/zzcollide.md PROJECT-CMD;   run "project cmd alone" /zzcollide $S/pj
  clean; mk $S/pj/.claude/commands/zzcollide.md PROJECT-CMD; mks $S/pj/.claude/skills/zzcollide/SKILL.md PROJECT-SKILL; run "project cmd vs project skill" /zzcollide $S/pj
  clean; mk $S/pj/.claude/commands/zzcollide.md PROJECT-CMD; mk $U/commands/zzcollide.md USER-CMD; run "project cmd vs user cmd" /zzcollide $S/pj
  clean; mks $S/pj/.claude/skills/zzcollide/SKILL.md PROJECT-SKILL; mk $U/commands/zzcollide.md USER-CMD; run "project skill vs user cmd" /zzcollide $S/pj
  clean; mk $S/pj/.claude/commands/zzcollide.md PROJECT-CMD; mks $U/skills/zzcollide/SKILL.md USER-SKILL; run "project cmd vs user skill" /zzcollide $S/pj
  clean; mks $S/pj/.claude/skills/zzcollide/SKILL.md PROJECT-SKILL; mks $U/skills/zzcollide/SKILL.md USER-SKILL; run "project skill vs user skill" /zzcollide $S/pj
  clean; mk $U/commands/zzcollide.md USER-CMD; mks $U/skills/zzcollide/SKILL.md USER-SKILL; run "user cmd vs user skill" /zzcollide $S/pj
  clean; run "plugin alone, bare" /zzcollide $S/pj --plugin-dir $PL
  clean; run "plugin alone, namespaced" /zzplug:zzcollide $S/pj --plugin-dir $PL
  clean; mk $S/pj/.claude/commands/zzcollide.md PROJECT-CMD; run "plugin vs project cmd, bare" /zzcollide $S/pj --plugin-dir $PL
  clean; mks $S/pj/.claude/skills/zzcollide/SKILL.md PROJECT-SKILL; run "plugin vs project skill, bare" /zzcollide $S/pj --plugin-dir $PL
  clean; mk $U/commands/zzcollide.md USER-CMD; run "plugin vs user cmd, bare" /zzcollide $S/pj --plugin-dir $PL
  clean; mks $U/skills/zzcollide/SKILL.md USER-SKILL; run "plugin vs user skill, bare" /zzcollide $S/pj --plugin-dir $PL
done | sort | uniq -c
clean
