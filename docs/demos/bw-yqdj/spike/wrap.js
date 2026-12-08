// Spike wrapper (bw-yqdj): runs the original command, keeps the full log and the true exit code,
// prints a short summary. usage: node wrap.js <bash|powershell> <recordsDir> <base64 command>
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const [shell, dir, b64] = process.argv.slice(2);
const cmd = Buffer.from(b64, 'base64').toString('utf8');
const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
const logPath = path.join(dir, id + '.log');
const log = fs.createWriteStream(logPath);
// PowerShell: `exit $LASTEXITCODE`, or merged stderr (2>&1) makes the exit code 1.
const argv = shell === 'bash' ? ['bash', ['-c', cmd]] : ['pwsh', ['-NoProfile', '-Command', cmd + '; exit $LASTEXITCODE']];
const started = Date.now();
const child = spawn(argv[0], argv[1], { stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
child.on('close', (code) => {
  log.end(() => {
    const text = fs.readFileSync(logPath, 'utf8');
    const lines = text.split(/\r?\n/).filter(Boolean);
    const failed = lines.filter((l) => /^(not ok|FAIL|✗)/.test(l));
    fs.writeFileSync(
      path.join(dir, id + '.json'),
      JSON.stringify({ id, shell, command: cmd, exit: code, ms: Date.now() - started, log: logPath, lines: lines.length }, null, 2)
    );
    process.stdout.write(
      `[beadweaver] exit ${code}; ${lines.length} lines; ${failed.length} failed\n` +
        failed.map((l) => '  ' + l).join('\n') + (failed.length ? '\n' : '') +
        `[beadweaver] full log: ${logPath}\n`
    );
    process.exit(code ?? 1);
  });
});
