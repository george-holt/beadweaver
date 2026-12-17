import * as assert from 'assert';
import {
  FULL_MAX_LINES,
  PREVIEW_LINES,
  STORY_BODY_PAD,
  STORY_CHARS_PER_LINE,
  STORY_LINE_H,
  inlineSpans,
  parseStory,
  restoreStoryModes,
  setStoryFull,
  storyBodyH,
  storyClipped,
  storyLines,
  storyPadExtra,
  toggleStory,
} from '../../../views/epicStory';

const LONG = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the story.`).join('\n');

suite('epicStory: an epic\'s story under its header (bw-wwfh)', () => {
  test('closed reserves nothing; an epic with no story reserves nothing in any mode', () => {
    assert.strictEqual(storyPadExtra('A story.', 'closed'), 0);
    assert.strictEqual(storyPadExtra('A story.', undefined), 0);
    assert.strictEqual(storyPadExtra(undefined, 'full'), 0);
    assert.strictEqual(storyPadExtra('   \n ', 'preview'), 0);
  });

  test('the preview is at most four lines, the full text at most the cap, a short story its own height', () => {
    assert.strictEqual(storyPadExtra('One line.', 'preview'), STORY_LINE_H + 2 * STORY_BODY_PAD);
    assert.strictEqual(storyPadExtra(LONG, 'preview'), PREVIEW_LINES * STORY_LINE_H + 2 * STORY_BODY_PAD);
    assert.strictEqual(storyPadExtra(LONG, 'full'), FULL_MAX_LINES * STORY_LINE_H + 2 * STORY_BODY_PAD);
    assert.strictEqual(storyBodyH('a\nb\nc\nd\ne\nf', 'full'), 6 * STORY_LINE_H + 2 * STORY_BODY_PAD);
  });

  test('a long line wraps and a blank line is half a line', () => {
    assert.strictEqual(storyLines('x'.repeat(STORY_CHARS_PER_LINE + 1)), 2);
    assert.strictEqual(storyLines('a\n\nb'), 3);
    assert.strictEqual(storyClipped('a\nb\nc\nd'), false);
    assert.strictEqual(storyClipped('a\nb\nc\nd\ne'), true);
  });

  test('the chevron opens to the preview and closes from either open state; Show more / less moves between preview and full', () => {
    const open = toggleStory({}, 'e1');
    assert.deepStrictEqual(open, { e1: 'preview' });
    assert.deepStrictEqual(setStoryFull(open, 'e1', true), { e1: 'full' });
    assert.deepStrictEqual(setStoryFull({ e1: 'full' }, 'e1', false), { e1: 'preview' });
    assert.deepStrictEqual(toggleStory({ e1: 'full', e2: 'preview' }, 'e1'), { e2: 'preview' });
  });

  test('saved modes keep only preview and full; garbage leaves every story closed', () => {
    assert.deepStrictEqual(restoreStoryModes({ a: 'preview', b: 'full', c: 'closed', d: 3 }), { a: 'preview', b: 'full' });
    assert.deepStrictEqual(restoreStoryModes(null), {});
    assert.deepStrictEqual(restoreStoryModes(['preview']), {});
  });

  test('markdown: headings, lists, paragraphs and inline marks; never HTML', () => {
    const blocks = parseStory('# Goal\nA **bold** and `code` and *em* line\ncontinues.\n\n- one\n- two\n1. first');
    assert.deepStrictEqual(
      blocks.map((b) => b.kind),
      ['heading', 'paragraph', 'list', 'list'],
    );
    const list = blocks[2];
    assert.ok(list.kind === 'list' && !list.ordered && list.items.length === 2);
    assert.deepStrictEqual(inlineSpans('a **b** `c` *d* e'), [
      { kind: 'text', text: 'a ' },
      { kind: 'strong', text: 'b' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'c' },
      { kind: 'text', text: ' ' },
      { kind: 'em', text: 'd' },
      { kind: 'text', text: ' e' },
    ]);
    assert.deepStrictEqual(inlineSpans('<b>x</b>'), [{ kind: 'text', text: '<b>x</b>' }]);
  });
});
