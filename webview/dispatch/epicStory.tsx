import { type StoryBlock, type StoryMode, type StorySpan, STORY_BODY_PAD, STORY_LINE_H, STORY_ROW_H, STORY_ROW_Y, parseStory, storyBodyH, storyClipped } from '../../src/views/epicStory';

/** What the page keeps and changes about one epic's story (bw-wwfh): the mode and its two moves. */
export interface Story {
  mode: StoryMode;
  onToggle: () => void;
  onFull: (full: boolean) => void;
}

function Spans({ spans }: { spans: StorySpan[] }) {
  return (
    <>
      {spans.map((s, i) => (s.kind === 'strong' ? <strong key={i}>{s.text}</strong> : s.kind === 'em' ? <em key={i}>{s.text}</em> : s.kind === 'code' ? <code key={i}>{s.text}</code> : s.text))}
    </>
  );
}

function Block({ block }: { block: StoryBlock }) {
  if (block.kind === 'heading') {
    return (
      <p class="story-h">
        <Spans spans={block.spans} />
      </p>
    );
  }
  if (block.kind === 'list') {
    const items = block.items.map((it, i) => (
      <li key={i}>
        <Spans spans={it} />
      </li>
    ));
    return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
  }
  return (
    <p>
      <Spans spans={block.spans} />
    </p>
  );
}

/**
 * The Story row and, opened, the story's text, under the epic header of a Dependencies group (bw-wwfh). The row is a
 * chevron and the word Story, as a VS Code tree twistie reads; the text box is exactly `storyBodyH` high, the height
 * the layout reserved above the beads, so nothing here moves a card. "Show more" opens the whole text.
 */
export function EpicStory({ text, title, story }: { text: string; title: string; story: Story }) {
  const open = story.mode !== 'closed';
  const full = story.mode === 'full';
  const clipped = storyClipped(text);
  return (
    <div class="epic-story" data-mode={story.mode}>
      <button
        type="button"
        class="story-toggle"
        style={{ top: `${STORY_ROW_Y}px`, height: `${STORY_ROW_H}px` }}
        aria-expanded={open}
        aria-label={`${open ? 'Hide' : 'Show'} the description of ${title}`}
        title={`${open ? 'Hide' : 'Show'} the description of ${title}`}
        onClick={story.onToggle}
      >
        <span class={`codicon codicon-chevron-${open ? 'down' : 'right'}`} aria-hidden="true" />
        <span class="story-label">Description</span>
      </button>
      {open && (
        <div
          class={`story-body${full ? ' full' : ''}`}
          style={{ top: `${STORY_ROW_Y + STORY_ROW_H}px`, height: `${storyBodyH(text, story.mode)}px`, padding: `${STORY_BODY_PAD}px 0`, lineHeight: `${STORY_LINE_H}px` }}
          tabIndex={full ? 0 : undefined}
        >
          {parseStory(text).map((b, i) => (
            <Block key={i} block={b} />
          ))}
        </div>
      )}
      {open && clipped && (
        <button
          type="button"
          class="story-more"
          style={{ top: `${STORY_ROW_Y}px`, height: `${STORY_ROW_H}px` }}
          onClick={() => story.onFull(!full)}
        >
          {full ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}
