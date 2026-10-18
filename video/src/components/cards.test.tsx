import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CARD_DURATION_FRAMES, fadeOpacity } from '../lib/cardAnimation';
import { contrastRatio } from '../lib/color';
import { isWithinSafeZone } from '../lib/safeZone';
import { CONVICTION_CARD_BOX, ConvictionCardLayout } from './ConvictionCard';
import { CONTACT_CARD_BOX, ContactCardTextBlock } from './ContactCard';
import { LOWER_THIRD_BOX, LowerThirdLayout } from './LowerThird';
import {
  SUBTITLE_BOX,
  SUBTITLE_FONT_SIZE,
  SUBTITLE_PLATE_COLOR,
  SUBTITLE_TEXT_COLOR,
  SubtitleLayout,
} from './Subtitle';
import { TITLE_CARD_BOX, TitleCardLayout } from './TitleCard';

describe('card default duration', () => {
  it('is 75 frames (2.5s at 30fps)', () => {
    expect(CARD_DURATION_FRAMES).toBe(75);
  });
});

describe('fadeOpacity', () => {
  it('is 0 at frame 0 and 1 mid-card, for the default card duration', () => {
    expect(fadeOpacity(0, CARD_DURATION_FRAMES)).toBe(0);
    expect(fadeOpacity(Math.floor(CARD_DURATION_FRAMES / 2), CARD_DURATION_FRAMES)).toBe(1);
  });

  it('is 0 at the last frame too', () => {
    expect(fadeOpacity(CARD_DURATION_FRAMES - 1, CARD_DURATION_FRAMES)).toBe(0);
  });
});

describe('text rendered from props', () => {
  it('TitleCard renders its text prop', () => {
    const html = renderToStaticMarkup(
      <TitleCardLayout text="BeadWeaver. A cockpit for agent teams." opacity={1} />,
    );
    expect(html).toContain('BeadWeaver. A cockpit for agent teams.');
  });

  it('ConvictionCard renders its text prop', () => {
    const html = renderToStaticMarkup(
      <ConvictionCardLayout text="No lanes. Sessions live on the graph." opacity={1} />,
    );
    expect(html).toContain('No lanes. Sessions live on the graph.');
  });

  it('Subtitle renders both of its lines', () => {
    const html = renderToStaticMarkup(
      <SubtitleLayout lines={['Demo project. Agent work simulated.', 'Sped up.']} />,
    );
    expect(html).toContain('Demo project. Agent work simulated.');
    expect(html).toContain('Sped up.');
  });

  it('LowerThird renders its text prop', () => {
    const html = renderToStaticMarkup(<LowerThirdLayout text="Demo project." opacity={1} />);
    expect(html).toContain('Demo project.');
  });

  it('ContactCard renders name, line and url from props', () => {
    const html = renderToStaticMarkup(
      <ContactCardTextBlock name="George Holt" line="Try BeadWeaver." url="george-holt.com" />,
    );
    expect(html).toContain('George Holt');
    expect(html).toContain('Try BeadWeaver.');
    expect(html).toContain('george-holt.com');
  });
});

describe('1:1 crop safety', () => {
  it('keeps every card component text box inside the central 1080x1080 region', () => {
    expect(isWithinSafeZone(TITLE_CARD_BOX)).toBe(true);
    expect(isWithinSafeZone(CONVICTION_CARD_BOX)).toBe(true);
    expect(isWithinSafeZone(SUBTITLE_BOX)).toBe(true);
    expect(isWithinSafeZone(LOWER_THIRD_BOX)).toBe(true);
    expect(isWithinSafeZone(CONTACT_CARD_BOX)).toBe(true);
  });
});

describe('Subtitle legibility', () => {
  it('uses a font size of at least 48px at 1080p height', () => {
    expect(SUBTITLE_FONT_SIZE).toBeGreaterThanOrEqual(48);
  });

  it('has a contrast ratio of at least 7:1 against its plate', () => {
    expect(contrastRatio(SUBTITLE_TEXT_COLOR, SUBTITLE_PLATE_COLOR)).toBeGreaterThanOrEqual(7);
  });
});
