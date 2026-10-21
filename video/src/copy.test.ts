import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { copy, type CopyLine } from './copy';

describe('shared core copy', () => {
  it('matches the epic beat sheet (rev 2) verbatim', () => {
    expect(Object.keys(copy.core)).toEqual([
      'chaos',
      'buriedQuestion',
      'notACoder',
      'title',
      'graphReveal',
      'dispatch',
      'comesForward',
      'lowerThird',
      'oneClick',
      'policy',
      'conflict',
      'dogfood',
    ]);
    expect(copy.core.chaos.text).toBe('8 agents. 8 windows. 1 of you.');
    expect(copy.core.buriedQuestion.text).toBe('This one has been waiting for 14 minutes.');
    expect(copy.core.notACoder.text).toBe("You're not a coder anymore. You're a dev lead for bots.");
    expect(copy.core.title.text).toBe('Beadweaver. A cockpit for agent teams, inside VS Code.');
    expect(copy.core.graphReveal.text).toBe('Your backlog, as a graph.');
    expect(copy.core.dispatch.text).toBe('Dispatch a bead. A Claude session claims it, builds it, tests it.');
    expect(copy.core.comesForward.text).toBe('No windows to watch. It comes forward when it needs you.');
    expect(copy.core.lowerThird.text).toBe('Demo project. Agent work simulated. Sped up.');
    expect(copy.core.oneClick.text).toBe('Tested. Costed. One click lands it.');
    expect(copy.core.policy.text).toBe("Agents can't push main or rewrite history. Policy, enforced.");
    expect(copy.core.conflict.text).toBe('Agents will collide. A session resolves it.');
    expect(copy.core.dogfood.text).toBe('Beadweaver is built with Beadweaver.');
  });
});

describe('Ending A (ProductCut) copy', () => {
  it('matches the epic beat sheet (rev 2) verbatim, with no roadmap beat', () => {
    expect(Object.keys(copy.endingA)).toEqual(['runsInVsCode', 'cta', 'link', 'qrTarget']);
    expect(copy.endingA.runsInVsCode.text).toBe('Runs in VS Code. Built on Claude Code and beads.');
    expect(copy.endingA.cta.text).toBe('Try Beadweaver.');
  });

  it('leaves the link and QR target as placeholders', () => {
    expect(copy.endingA.link).toBe('TODO: Try Beadweaver URL');
    expect(copy.endingA.qrTarget).toBe('TODO: Try Beadweaver QR target URL');
  });
});

describe('rev 2 wording', () => {
  it("spells the name 'Beadweaver' and never says an agent merges", () => {
    const strings: string[] = [];
    const walk = (node: unknown) => {
      if (typeof node === 'string') strings.push(node);
      else if (node && typeof node === 'object') Object.values(node).forEach(walk);
    };
    walk(copy);
    expect(strings.filter((text) => text.includes('BeadWeaver'))).toEqual([]);
    expect(strings.filter((text) => text.includes('merges it'))).toEqual([]);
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
  it('flags exactly the on-camera line as optional, all others not', () => {
    const lines = collectLines(copy);
    const optional = lines.filter((line) => line.optional === true);
    const optionalTexts = optional.map((line) => line.text).sort();

    expect(optionalTexts).toEqual(['I design tools for the age of agent teams.']);

    const nonOptional = lines.filter((line) => !optionalTexts.includes(line.text));
    nonOptional.forEach((line) => {
      expect(line.optional).toBeUndefined();
    });
  });
});

/**
 * Every quoted or template string literal in a source file, unquoted. Comments
 * are matched in the same left-to-right scan and dropped, so an apostrophe in a
 * comment ("the shot's frame") never opens a literal, while `//` inside a
 * string ('https://...') stays part of that string.
 */
function extractStringLiterals(source: string): string[] {
  return scanStringLiterals(source).map((literal) => literal.text);
}

/** Each string literal's text plus the source before it, for context checks. */
function scanStringLiterals(source: string): { text: string; before: string }[] {
  const pattern =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
  return [...source.matchAll(pattern)]
    .filter(([token]) => !token.startsWith('//') && !token.startsWith('/*'))
    .map((match) => ({ text: match[0].slice(1, -1), before: source.slice(0, match.index) }));
}

/**
 * The 4+ word literals that could be on-screen text: not a CSS function value
 * ('rgba(0, 0, 0, 0.55)') and not the first argument of console.* or
 * delayRender, whose messages go to the log, never the frame.
 */
function onScreenCandidates(source: string): string[] {
  return scanStringLiterals(source)
    .filter(({ text }) => wordCount(text) >= 4)
    .filter(({ text }) => !/^[a-z-]+\([^()]*\)$/.test(text))
    .filter(({ before }) => !/\b(?:console\.\w+|delayRender)\(\s*$/.test(before))
    .map(({ text }) => text);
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

describe('extractStringLiterals', () => {
  it('does not open a literal at an apostrophe inside a comment', () => {
    const source = [
      "// the shot's frame",
      'const a = 1;',
      '/* this doesn\'t start a string */',
      "const b = 'ok';",
      "const c = 'it' + 'x';",
    ].join('\n');

    const literals = extractStringLiterals(source);

    expect(literals).toEqual(['ok', 'it', 'x']);
    literals.forEach((literal) => expect(literal).not.toContain('\n'));
  });

  it('still finds a real quoted literal of 4+ words in code', () => {
    const source = [
      "// the session's caption",
      "const caption = 'this is on screen text';",
      'const other = "double quoted words here too";',
      'const tpl = `template literal with words`;',
    ].join('\n');

    const long = extractStringLiterals(source).filter((literal) => wordCount(literal) >= 4);

    expect(long).toEqual([
      'this is on screen text',
      'double quoted words here too',
      'template literal with words',
    ]);
  });

  it('keeps a literal that contains comment markers', () => {
    expect(extractStringLiterals("const url = 'https://example.com/a';")).toEqual([
      'https://example.com/a',
    ]);
  });
});

describe('onScreenCandidates', () => {
  it('skips CSS function values and console/delayRender messages, which never reach the screen', () => {
    const source = [
      "const style = { backgroundColor: 'rgba(0, 0, 0, 0.55)' };",
      "const [handle] = useState(() => delayRender('Music: checking track availability'));",
      'console.warn(',
      '  `Music: track not found at "${path}"; rendering silently.`,',
      ');',
      "console.log('a b c d');",
    ].join('\n');

    expect(onScreenCandidates(source)).toEqual([]);
  });

  it('keeps a 4+ word literal anywhere else', () => {
    const source = [
      "const caption = 'this is on screen text';",
      "const node = <Title text={'another visible line here'} />;",
      "logger('not a console call either');",
    ].join('\n');

    expect(onScreenCandidates(source)).toEqual([
      'this is on screen text',
      'another visible line here',
      'not a console call either',
    ]);
  });
});

describe('on-screen text stays in copy.ts', () => {
  it('has no string literal of 4+ words in video/src/**/*.tsx outside copy.ts and test files', () => {
    const __filename = fileURLToPath(import.meta.url);
    const srcDir = dirname(__filename);
    const offenders: string[] = [];

    for (const file of findTsxFiles(srcDir)) {
      const source = readFileSync(file, 'utf8');
      for (const literal of onScreenCandidates(source)) {
        offenders.push(`${file}: "${literal}"`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
