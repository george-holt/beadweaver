/**
 * Every on-screen string for the promo video, keyed by beat.
 * Seeded verbatim from the epic's beat sheet (bw-vzhd description, rev 2 of
 * 2026-10-21).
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
    title: { text: 'Beadweaver. A cockpit for agent teams, inside VS Code.' },
    graphReveal: { text: 'Your backlog, as a graph.' },
    dispatch: { text: 'Dispatch a bead. A Claude session claims it, builds it, tests it.' },
    comesForward: { text: 'No windows to watch. It comes forward when it needs you.' },
    lowerThird: { text: 'Demo project. Agent work simulated. Sped up.' },
    oneClick: { text: 'Tested. Costed. One click lands it.' },
    policy: { text: "Agents can't push main or rewrite history. Policy, enforced." },
    conflict: { text: 'Agents will collide. A session resolves it.' },
    dogfood: { text: 'Beadweaver is built with Beadweaver.' },
  },
  endingA: {
    runsInVsCode: { text: 'Runs in VS Code. Built on Claude Code and beads.' },
    cta: { text: 'Try Beadweaver.' },
    // Placeholders until the URL is known (bw-vzhd description).
    link: 'TODO: Try Beadweaver URL',
    qrTarget: 'TODO: Try Beadweaver QR target URL',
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
  endingA: { runsInVsCode: CopyLine; cta: CopyLine; link: string; qrTarget: string };
  endingB: {
    everyFeature: CopyLine;
    montage: CopyLine[];
    bio: CopyLine;
    onCamera: CopyLine;
    tagline: CopyLine;
    site: CopyLine;
  };
};
