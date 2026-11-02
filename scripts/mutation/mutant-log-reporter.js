'use strict';
/**
 * Stryker reporter plugin (bw-jztx.6): appends one JSON line per mutant the moment its result is known, to the file
 * named by BW_MUTANT_LOG (default reports/mutation/mutants.jsonl, gitignored). Stryker's own json report and score
 * table are written only when a run finishes, so a crash loses all of them; this log survives a crash and names the
 * last mutant tested, which is how a mutant that wrecks the machine (the 2026-11-01 node_modules deletion) is found.
 *
 * Written outside .stryker-tmp, which cleanTempDir removes. Each line is flushed synchronously (appendFileSync), so
 * nothing is buffered when the process dies. A mutant is also logged as "started" is NOT possible from this API;
 * the line for the mutant that killed the run is therefore the one missing -- compare against the ids in the
 * instrumented list, or read the last "tested" line's neighbours.
 */
const fs = require('node:fs');
const path = require('node:path');
const { declareFactoryPlugin, PluginKind } = require('@stryker-mutator/api/plugin');

function create() {
  const file = path.resolve(process.env.BW_MUTANT_LOG || 'reports/mutation/mutants.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return {
    onMutantTested(result) {
      const line = {
        at: new Date().toISOString(),
        id: result.id,
        file: result.fileName,
        mutator: result.mutatorName,
        line: result.location && result.location.start && result.location.start.line,
        replacement: result.replacement,
        status: result.status,
        statusReason: result.statusReason,
        killedBy: result.killedBy,
        coveredBy: result.coveredBy,
        testsCompleted: result.testsCompleted,
      };
      fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
    },
  };
}

exports.strykerPlugins = [declareFactoryPlugin(PluginKind.Reporter, 'mutantLog', create)];
