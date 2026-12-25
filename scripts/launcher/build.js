'use strict';
/*
 * Compiles the Windows launcher (confine.cs) on this machine with the C# compiler Windows includes (bw-dhns.5): the
 * extension ships no binary. `outDir` must be a folder no confined command may write.
 *
 *   node scripts/launcher/build.js <outDir>     prints the program's path
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, execFileSync } = require('node:child_process');

const source = path.join(__dirname, 'confine.cs');

function findCompiler(windir = process.env.SystemRoot || 'C:\\Windows') {
  for (const framework of ['Framework64', 'Framework']) {
    const csc = path.join(windir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(csc)) return csc;
  }
  throw new Error(`no C# compiler under ${windir}\\Microsoft.NET: the launcher cannot be built`);
}

/** Where the program goes and how it is built; `partial` is compiled beside it and renamed, so a launch never starts a half-written program. */
function plan(outDir) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 12);
  const exe = path.join(outDir, `confine-${hash}.exe`);
  if (fs.existsSync(exe)) return { exe, built: true };
  fs.mkdirSync(outDir, { recursive: true });
  const partial = `${exe}.${process.pid}.tmp`;
  return { exe, partial, args: ['/nologo', '/optimize', `/out:${partial}`, source] };
}

const failed = (exe, e, stdout) => {
  if (!fs.existsSync(exe)) throw new Error(`the launcher did not compile: ${stdout?.toString().trim() || e.message}`);
};

/** The program's path, compiled only when this source has none in `outDir` yet. Throws when it cannot be built. */
function buildLauncher(outDir) {
  const p = plan(outDir);
  if (p.built) return p.exe;
  try {
    execFileSync(findCompiler(), p.args, { stdio: 'pipe', windowsHide: true });
    fs.renameSync(p.partial, p.exe);
  } catch (e) {
    failed(p.exe, e, e.stdout);
  } finally {
    fs.rmSync(p.partial, { force: true });
  }
  return p.exe;
}

/** `buildLauncher` without blocking the thread, for the extension host (bw-ntkg). */
async function buildLauncherAsync(outDir) {
  const p = plan(outDir);
  if (p.built) return p.exe;
  try {
    await new Promise((resolve, reject) => {
      execFile(findCompiler(), p.args, { windowsHide: true }, (e, stdout) => (e ? reject(Object.assign(e, { stdout })) : resolve()));
    });
    fs.renameSync(p.partial, p.exe);
  } catch (e) {
    failed(p.exe, e, e.stdout);
  } finally {
    fs.rmSync(p.partial, { force: true });
  }
  return p.exe;
}

if (require.main === module) console.log(buildLauncher(path.resolve(process.argv[2])));

module.exports = { buildLauncher, buildLauncherAsync, findCompiler };
