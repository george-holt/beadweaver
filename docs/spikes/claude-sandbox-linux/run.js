'use strict';
/** node docs/spikes/claude-sandbox-linux/run.js  (from the repo root; needs Docker). Rebuilds and reruns every probe into results.txt. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DIR = 'docs/spikes/claude-sandbox-linux';
const OUT = path.join(__dirname, 'results.txt');
const SECCOMP = ['--security-opt', 'seccomp=unconfined'];
const PATHS = ['--security-opt', 'systempaths=unconfined'];
const image = 'bw-sandbox-spike';
const probe = (scenario, flags = SECCOMP) => ['run', '--rm', ...flags, image, 'node', '/spike/probe.js', scenario];
const asRoot = (script, flags = SECCOMP) => ['run', '--rm', ...flags, '-u', 'root', image, 'sh', '-c', script];
const without = (bin, scenario) => asRoot(`mv /usr/bin/${bin} /usr/bin/${bin}.gone && su probe -c 'cd && node /spike/probe.js ${scenario}'`);
const bwrap = (flags) => ['run', '--rm', ...flags, image, 'bwrap', '--ro-bind', '/', '/', 'true'];

const steps = [
  ['build', '-f', 'scripts/linux/Dockerfile', '--load', '-q', '-t', 'beadweaver-linux', '.'],
  ['build', '-f', `${DIR}/Dockerfile`, '--load', '-q', '-t', image, DIR],
  ['run', '--rm', 'beadweaver-linux', 'sh', '-c', 'command -v bwrap socat claude'],
  bwrap([]),
  bwrap(['--cap-add', 'SYS_ADMIN']),
  bwrap(SECCOMP),
  probe('env'),
  probe('start', []),
  probe('start'),
  without('bwrap', 'start'),
  without('socat', 'start'),
  asRoot('export HOME=/root; git config --global user.email p@example.invalid; git config --global user.name p; git config --global init.defaultBranch main; node /spike/probe.js start'),
  probe('tui', []),
  without('bwrap', 'tui'),
  probe('boundary'),
  probe('commit'),
  probe('refs'),
  probe('loosen'),
  probe('merge'),
  probe('protected'),
  probe('bd'),
  probe('bdserver', [...SECCOMP, ...PATHS]),
  probe('npmtest', [...SECCOMP, ...PATHS]),
];

fs.writeFileSync(OUT, '');
for (const args of steps) {
  const shown = `$ docker ${args.map((a) => (/[\s;&|]/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
  console.log(shown);
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1200000 });
  const text = `${r.stdout || ''}${r.stderr || ''}`.replace(/[\x00-\x08\x0b-\x1f]/g, '').replace(/[ \t]+$/gm, '');
  fs.appendFileSync(OUT, `${shown}\n${text.trimEnd()}\n[exit ${r.status}]\n\n`);
  console.log(`[exit ${r.status}]`);
}
