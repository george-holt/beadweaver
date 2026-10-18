import React from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { CARD_DURATION_FRAMES, fadeOpacity } from '../lib/cardAnimation';
import { TEXT_SAFE_BOX } from '../lib/safeZone';

export { CARD_DURATION_FRAMES };
export const CONTACT_CARD_BOX = TEXT_SAFE_BOX;

export const CONTACT_CARD_LOGO_SRC = staticFile('beadweaver-lockup-horizontal-dark.svg');

/**
 * QR slot: takes a pre-rendered image path only. The QR code itself is not
 * generated at render time -- the asset is dropped in by hand, the same way
 * footage is (see the epic footage contract). `qrImageSrc` is omitted to
 * render the card without a QR code.
 */
export interface ContactCardProps {
  name: string;
  line: string;
  url: string;
  qrImageSrc?: string;
  durationInFrames?: number;
}

/** Pure presentational layer: no hooks, safe to render outside a composition. */
export const ContactCardTextBlock: React.FC<{ name: string; line: string; url: string }> = ({
  name,
  line,
  url,
}) => (
  <>
    <span style={{ color: 'white', fontFamily: 'sans-serif', fontSize: 48, fontWeight: 700 }}>
      {name}
    </span>
    <span style={{ color: 'white', fontFamily: 'sans-serif', fontSize: 28, fontWeight: 400 }}>
      {line}
    </span>
    <span style={{ color: 'white', fontFamily: 'sans-serif', fontSize: 32, fontWeight: 600 }}>
      {url}
    </span>
  </>
);

export const ContactCardLayout: React.FC<ContactCardProps & { opacity: number }> = ({
  name,
  line,
  url,
  qrImageSrc,
  opacity,
}) => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    <div
      style={{
        position: 'absolute',
        left: TEXT_SAFE_BOX.x,
        top: TEXT_SAFE_BOX.y,
        width: TEXT_SAFE_BOX.width,
        height: TEXT_SAFE_BOX.height,
        opacity,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
      }}
    >
      <Img src={CONTACT_CARD_LOGO_SRC} style={{ height: 48 }} />
      <ContactCardTextBlock name={name} line={line} url={url} />
      {qrImageSrc ? (
        <Img src={qrImageSrc} style={{ width: 160, height: 160, marginTop: 8 }} />
      ) : null}
    </div>
  </AbsoluteFill>
);

export const ContactCard: React.FC<ContactCardProps> = ({
  durationInFrames = CARD_DURATION_FRAMES,
  ...rest
}) => {
  const frame = useCurrentFrame();
  return <ContactCardLayout {...rest} opacity={fadeOpacity(frame, durationInFrames)} />;
};
