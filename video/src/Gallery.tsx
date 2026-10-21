import React from 'react';
import { AbsoluteFill } from 'remotion';
import { HEIGHT, WIDTH } from './config';
import { ContactCardLayout } from './components/ContactCard';
import { ConvictionCardLayout } from './components/ConvictionCard';
import { LowerThirdLayout } from './components/LowerThird';
import { SubtitleLayout } from './components/Subtitle';
import { TitleCardLayout } from './components/TitleCard';
import { copy } from './copy';

// Subtitle shows a beat-sheet caption split across two lines, derived from
// copy.ts rather than duplicated as a literal here.
const [notACoderFirst, notACoderSecond] = copy.core.notACoder.text.split('. ');
const SUBTITLE_PREVIEW_LINES: [string, string] = [`${notACoderFirst}.`, notACoderSecond];

/** Dev-only composition: every card component, side by side, for visual QA. */
export const GALLERY_DURATION_FRAMES = 150;

const TILE_SCALE = 1 / 3;
const TILE_WIDTH = WIDTH * TILE_SCALE;
const TILE_HEIGHT = HEIGHT * TILE_SCALE;

const Tile: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div
    style={{
      position: 'relative',
      width: TILE_WIDTH,
      height: TILE_HEIGHT,
      flexShrink: 0,
      overflow: 'hidden',
      border: '1px solid #333',
      boxSizing: 'border-box',
    }}
  >
    <div
      style={{
        width: WIDTH,
        height: HEIGHT,
        transform: `scale(${TILE_SCALE})`,
        transformOrigin: 'top left',
      }}
    >
      {children}
    </div>
    <span
      style={{
        position: 'absolute',
        left: 6,
        top: 6,
        color: '#9ca3af',
        fontFamily: 'sans-serif',
        fontSize: 12,
        zIndex: 1,
      }}
    >
      {label}
    </span>
  </div>
);

export const Gallery: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: '#1f1f1f', flexDirection: 'row', flexWrap: 'wrap' }}>
    <Tile label="TitleCard">
      <TitleCardLayout text={copy.core.title.text} opacity={1} />
    </Tile>
    <Tile label="ConvictionCard">
      <ConvictionCardLayout text={copy.core.notACoder.text} opacity={1} />
    </Tile>
    <Tile label="ContactCard">
      <ContactCardLayout
        name="George Holt"
        line={copy.endingA.cta.text}
        url={copy.endingB.site.text}
        opacity={1}
      />
    </Tile>
    <Tile label="Subtitle">
      <SubtitleLayout lines={SUBTITLE_PREVIEW_LINES} />
    </Tile>
    <Tile label="LowerThird">
      <LowerThirdLayout text={copy.core.lowerThird.text} opacity={1} />
    </Tile>
  </AbsoluteFill>
);
