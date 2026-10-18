import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { copy, type CopyLine } from './copy';

describe('shared core copy', () => {
  it('matches the epic beat sheet verbatim', () => {
    expect(copy.core.chaos.text).toBe('8 agents. 8 windows. 1 of you.');
    expect(copy.core.buriedQuestion.text).toBe('This one has been waiting for 14 minutes.');
    expect(copy.core.notACoder.text).toBe("You're not a coder anymore. You're a dev lead for bots.");
    expect(copy.core.title.text).toBe('BeadWeaver. A cockpit for agent teams, inside VS Code.');
    expect(copy.core.graphReveal.text).toBe('Your backlog, as a graph.');
    expect(copy.core.dispatch.text).toBe(
      'Dispatch a bead. A Claude session claims it, builds it, tests it, merges it.'
    );
    expect(copy.core.noLanes.text).toBe('No lanes. Sessions live on the graph.');
    expect(copy.core.lowerThird.text).toBe('Demo project. Agent work simulated. Sped up.');
    expect(copy.core.needsHelp.text).toBe('Look up only when an agent asks.');
    expect(copy.core.collide.text).toBe('Agents will collide. Design for it.');
    expect(copy.core.conflict.text).toBe('Conflict? A session spins up to resolve it.');
    expect(copy.core.dogfood.text).toBe('BeadWeaver is built with BeadWeaver.');
  });
});

describe('Ending A (ProductCut) copy', () => {
  it('matches the epic beat sheet verbatim', () => {
    expect(copy.endingA.runsInVsCode.text).toBe('Runs in VS Code. Built on Claude Code and beads.');
    expect(copy.endingA.roadmap.text).toBe('Gas City backend on the roadmap.');
    expect(copy.endingA.cta.text).toBe('Try BeadWeaver.');
  });

  it('leaves the link and QR target as placeholders', () => {
    expect(copy.endingA.link).toBe('TODO: Try BeadWeaver URL');
    expect(copy.endingA.qrTarget).toBe('TODO: Try BeadWeaver QR target URL');
  });
});

describe('Ending B (HiringCut) copy', () => {
  it('matches the epic beat sheet verbatim', () => {
    expect(copy.endingB.everyFeature.text).toBe('Every feature started as a conviction.');
    expect(copy.endingB.montage.map((line) => line.text)).toEqual([
      'Speed from idea to code.',
      'Plan well, or pay in rework.',
      'Tests over review passes. Let the economics decide.',
      'The human is the mayor, not the babysitter.',
      'Every agent minute should earn its cost.',
    ]);
    expect(copy.endingB.bio.text).toBe(
      'George Holt. 25 years building developer platforms at Microsoft, Amazon, and Snowflake.'
    );
    expect(copy.endingB.onCamera.text).toBe('I design tools for the age of agent teams.');
    expect(copy.endingB.tagline.text).toBe("If you're betting on agent teams, let's talk.");
    expect(copy.endingB.site.text).toBe('george-holt.com');
  });
});

/** Walks the `copy` tree and collects every `{ text, optional? }` leaf. */
function collectLines(node: unknown, out: CopyLine[] = []): CopyLine[] {
  if (Array.isArray(node)) {
    node.forEach((item) => collectLines(item, out));
  } else if (node && typeof node === 'object') {
    if ('text' in node && typeof (node as CopyLine).text === 'string') {
      out.push(node as CopyLine);
    } else {
      Object.values(node).forEach((value) => collectLines(value, out));
    }
  }
  return out;
}

describe('optional beats', () => {
  it('flags exactly the Gas City roadmap and on-camera lines as optional, all others not', () => {
    const lines = collectLines(copy);
    const optional = lines.filter((line) => line.optional === true);
    const optionalTexts = optional.map((line) => line.text).sort();

    expect(optionalTexts).toEqual(
      ['Gas City backend on the roadmap.', 'I design tools for the age of agent teams.'].sort()
    );

    const nonOptional = lines.filter((line) => !optionalTexts.includes(line.text));
    nonOptional.forEach((line) => {
      expect(line.optional).toBeUndefined();
    });
  });
});

/** Every quoted or template string literal in a source file, unquoted. */
function extractStringLiterals(source: string): string[] {
  const pattern = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
  const matches = source.match(pattern) ?? [];
  return matches.map((literal) => literal.slice(1, -1));
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isTestFile(path: string): boolean {
  return /\.(test|spec)\.[^/]+$/.test(path) || path.includes('__tests__');
}

function findTsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      findTsxFiles(fullPath, out);
    } else if (extname(fullPath) === '.tsx' && !isTestFile(fullPath)) {
      out.push(fullPath);
    }
  }
  return out;
}

describe('on-screen text stays in copy.ts', () => {
  it('has no string literal of 4+ words in video/src/**/*.tsx outside copy.ts and test files', () => {
    const __filename = fileURLToPath(import.meta.url);
    const srcDir = dirname(__filename);
    const offenders: string[] = [];

    for (const file of findTsxFiles(srcDir)) {
      const source = readFileSync(file, 'utf8');
      for (const literal of extractStringLiterals(source)) {
        if (wordCount(literal) >= 4) {
          offenders.push(`${file}: "${literal}"`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
