/**
 * The extension-host side of editing gates (bw-uvke.6): the Gates page editor's writers, and the bead panel's "Gates for this
 * bead..." flow. Thin: every rule (locks, read-back, the team edit as a bead, the human by/at record) is in
 * src/gates/writePolicy.ts, tested without VS Code. This file only chooses the person, the files and the questions.
 */

import * as os from 'os';
import * as vscode from 'vscode';
import type { IssueBackend } from '../backend/types';
import { realGitPort } from '../gates/gitPort';
import { effectiveGates } from '../gates/readPolicy';
import { GATE_NAMES, MODES, type GateEntry, type GateLoop, type GateName } from '../gates/policy';
import { landedRefName } from '../dispatch/landedRef';
import { resolveMainRefAsync } from '../dispatch/mainBranch';
import { setBeadOverride, teamGateEdit, writeAreasLayer, writeGateLayer, writeLoopLayer, writeTimeoutsLayer, type EditLayer, type GitPort } from '../gates/writePolicy';
import { validationsOf, readProjectSettings } from '../settings/projectSettings';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import type { GatesEditDeps } from './gatesPanel';

export interface GatesEditEnv {
  /** Where the layers are read from and the local/global files live. */
  source(): ReadSettingsInput;
  backend(): IssueBackend;
  /** The person recorded on a team edit's bead and a bead override; defaults to the OS user. */
  who?(): string;
  git?(repoRoot: string): GitPort;
  now?(): Date;
}

const whoOf = (env: GatesEditEnv): string => env.who?.() ?? os.userInfo().username;

/** The Gates page editor's writers. */
export function gatesEditDeps(env: GatesEditEnv): GatesEditDeps {
  const teamSource = async (): Promise<{ git: GitPort; baseRef: string } | undefined> => {
    const root = env.source().repoRoot;
    // The landed ref of the repo's own main branch (bw-ktag), not a literal refs/beadweaver/main.
    return root ? { git: (env.git ?? realGitPort)(root), baseRef: landedRefName(await resolveMainRefAsync(root)) } : undefined;
  };
  return {
    checkNames: () => {
      const s = env.source();
      try { return validationsOf(readProjectSettings(s.home, s.name)).map((v) => v.name); } catch { return []; }
    },
    async saveGate(layer: EditLayer, gate: GateName, entries: GateEntry[], loop?: GateLoop) {
      const value = { entries };
      if (layer === 'team') {
        const team = await teamSource();
        if (!team) { return { ok: false, text: 'Open a project folder first: the project layer is the project’s own settings file.' }; }
        const r = await teamGateEdit({ git: team.git, backend: env.backend(), gate, value, ...(loop ? { loop } : {}), by: whoOf(env), baseRef: team.baseRef });
        return r.ok
          ? { ok: true, text: `Created ${r.beadId} on branch ${r.branch}. It changes only .beadweaver/settings.json and takes effect once it merges through the merge queue.` }
          : { ok: false, text: r.reason };
      }
      // The loop first: it can be refused (a project lock), and then nothing of this save is written.
      const l = loop ? writeLoopLayer(env.source(), layer, gate, loop) : undefined;
      if (l && !l.ok) { return { ok: false, text: l.reason }; }
      const r = writeGateLayer(env.source(), layer, gate, value);
      return r.ok ? { ok: true, text: `Written to the ${layer === 'local' ? 'local' : 'user'} settings and read back. It takes effect now.` } : { ok: false, text: r.reason };
    },
    async saveTimeouts(layer: EditLayer, timeouts: Record<string, number>) {
      if (layer === 'team') {
        const team = await teamSource();
        if (!team) { return { ok: false, text: 'Open a project folder first: the project layer is the project’s own settings file.' }; }
        const r = await teamGateEdit({ git: team.git, backend: env.backend(), timeouts, by: whoOf(env), baseRef: team.baseRef });
        return r.ok ? { ok: true, text: `Created ${r.beadId} on branch ${r.branch}. It takes effect once it merges.` } : { ok: false, text: r.reason };
      }
      const r = writeTimeoutsLayer(env.source(), layer, timeouts);
      return r.ok ? { ok: true, text: 'Written and read back. It takes effect now.' } : { ok: false, text: r.reason };
    },
    async saveAreas(layer: EditLayer, areas: Record<string, string[]>) {
      if (layer === 'team') {
        const team = await teamSource();
        if (!team) { return { ok: false, text: 'Open a project folder first: the project layer is the project’s own settings file.' }; }
        const r = await teamGateEdit({ git: team.git, backend: env.backend(), areas, by: whoOf(env), baseRef: team.baseRef });
        return r.ok ? { ok: true, text: `Created ${r.beadId} on branch ${r.branch}. It takes effect once it merges.` } : { ok: false, text: r.reason };
      }
      const r = writeAreasLayer(env.source(), layer, areas);
      return r.ok ? { ok: true, text: 'Written and read back. It takes effect now.' } : { ok: false, text: r.reason };
    },
  };
}

/**
 * "Gates for this bead...": pick a gate, then how strictly it checks this bead; the bead's other entries for that gate keep
 * their kind and `when`, with the new mode. Resolves with a refusal to show, or undefined (written, or cancelled).
 */
export async function editBeadGatesFlow(env: GatesEditEnv, id: string): Promise<string | undefined> {
  const backend = env.backend();
  const bead = await backend.show(id);
  const eff = effectiveGates(env.source(), bead).policy;
  const gate = await vscode.window.showQuickPick(GATE_NAMES.map((g) => ({ label: g, description: `now ${eff[g].mode}` })), { title: `Gates for ${id}`, placeHolder: 'Which gate?' });
  if (!gate) { return undefined; }
  const mode = await vscode.window.showQuickPick(MODES.map((m) => ({ label: m })), { title: `${gate.label} gate for ${id} only`, placeHolder: 'How strictly should it check this bead?' });
  if (!mode) { return undefined; }
  let sample: number | undefined;
  if (mode.label === 'sampled') {
    const n = await vscode.window.showInputBox({ prompt: 'Review 1 in how many?', value: '5', validateInput: (v) => (/^[1-9]\d*$/.test(v.trim()) ? undefined : 'A whole number, 1 or more') });
    if (n === undefined) { return undefined; }
    sample = Number(n);
  }
  const current = eff[gate.label as GateName].entries;
  const entries: GateEntry[] = (current.length > 0 ? current : [{ type: 'human', mode: 'human-before' } as GateEntry]).map((e) => {
    const { layer: _layer, locked: _locked, loosened: _loosened, loosenedFrom: _from, sample: _sample, ...rest } = e as GateEntry & { layer?: unknown; locked?: unknown; loosened?: unknown; loosenedFrom?: unknown };
    return { ...rest, mode: mode.label as GateEntry['mode'], ...(sample !== undefined ? { sample } : {}) };
  });
  const r = await setBeadOverride({ backend, id, gate: gate.label as GateName, value: { entries }, by: whoOf(env), now: env.now ?? (() => new Date()), source: env.source() });
  return r.ok ? undefined : r.reason;
}
