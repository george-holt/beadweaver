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
const { execFileSync } = require('node:child_process');

const source = path.join(__dirname, 'confine.cs');

function findCompiler(windir = process.env.SystemRoot || 'C:\\Windows') {
  for (const framework of ['Framework64', 'Framework']) {
    const csc = path.join(windir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(csc)) return csc;
  }
  throw new Error(`no C# compiler under ${windir}\\Microsoft.NET: the launcher cannot be built`);
}

/** The program's path, compiled only when this source has none in `outDir` yet. Throws when it cannot be built. */
function buildLauncher(outDir) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 12);
  const exe = path.join(outDir, `confine-${hash}.exe`);
  if (fs.existsSync(exe)) return exe;
  fs.mkdirSync(outDir, { recursive: true });
  // compiled beside it and renamed, so a launch never starts a half-written program
  const partial = `${exe}.${process.pid}.tmp`;
  try {
    execFileSync(findCompiler(), ['/nologo', '/optimize', `/out:${partial}`, source], { stdio: 'pipe', windowsHide: true });
    fs.renameSync(partial, exe);
  } catch (e) {
    if (!fs.existsSync(exe)) throw new Error(`the launcher did not compile: ${e.stdout?.toString().trim() || e.message}`);
  } finally {
    fs.rmSync(partial, { force: true });
  }
  return exe;
}

if (require.main === module) console.log(buildLauncher(path.resolve(process.argv[2])));

module.exports = { buildLauncher, findCompiler };
