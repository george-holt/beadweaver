/**
 * Every on-screen string for the promo video, keyed by beat.
 * Seeded verbatim from the epic's beat sheet (bw-vzhd description).
 *
 * The time-lapse counter subtitle ("N beads. One afternoon. (Sped up.)") is
 * computed by the Counter overlay (bw-vzhd.5) from events.json, not static
 * copy, so it has no entry here.
 */

export interface CopyLine {
  text: string;
  optional?: true;
}

export const copy = {
  core: {
    chaos: { text: '8 agents. 8 windows. 1 of you.' },
    buriedQuestion: { text: 'This one has been waiting for 14 minutes.' },
    notACoder: { text: "You're not a coder anymore. You're a dev lead for bots." },
    title: { text: 'BeadWeaver. A cockpit for agent teams, inside VS Code.' },
    graphReveal: { text: 'Your backlog, as a graph.' },
    dispatch: { text: 'Dispatch a bead. A Claude session claims it, builds it, tests it, merges it.' },
    noLanes: { text: 'No lanes. Sessions live on the graph.' },
    lowerThird: { text: 'Demo project. Agent work simulated. Sped up.' },
    needsHelp: { text: 'Look up only when an agent asks.' },
    collide: { text: 'Agents will collide. Design for it.' },
    conflict: { text: 'Conflict? A session spins up to resolve it.' },
    dogfood: { text: 'BeadWeaver is built with BeadWeaver.' },
  },
  endingA: {
    runsInVsCode: { text: 'Runs in VS Code. Built on Claude Code and beads.' },
    roadmap: { text: 'Gas City backend on the roadmap.', optional: true },
    cta: { text: 'Try BeadWeaver.' },
    // Placeholders until the URL is known (bw-vzhd description).
    link: 'TODO: Try BeadWeaver URL',
    qrTarget: 'TODO: Try BeadWeaver QR target URL',
  },
  endingB: {
    everyFeature: { text: 'Every feature started as a conviction.' },
    montage: [
      { text: 'Speed from idea to code.' },
      { text: 'Plan well, or pay in rework.' },
      { text: 'Tests over review passes. Let the economics decide.' },
      { text: 'The human is the mayor, not the babysitter.' },
      { text: 'Every agent minute should earn its cost.' },
    ],
    bio: { text: 'George Holt. 25 years building developer platforms at Microsoft, Amazon, and Snowflake.' },
    onCamera: { text: 'I design tools for the age of agent teams.', optional: true },
    tagline: { text: "If you're betting on agent teams, let's talk." },
    site: { text: 'george-holt.com' },
  },
} satisfies {
  core: Record<string, CopyLine>;
  endingA: { runsInVsCode: CopyLine; roadmap: CopyLine; cta: CopyLine; link: string; qrTarget: string };
  endingB: {
    everyFeature: CopyLine;
    montage: CopyLine[];
    bio: CopyLine;
    onCamera: CopyLine;
    tagline: CopyLine;
    site: CopyLine;
  };
};
