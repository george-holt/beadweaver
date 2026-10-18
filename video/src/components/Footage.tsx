import React, { useEffect, useState } from 'react';
import { AbsoluteFill, OffthreadVideo, Sequence, continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import { SpeedRange, ZoomRange, computeCrop, sourceSecForOutputFrame, transformAtSec } from '../lib/footage';

export interface FootageProps {
  /** Resolved, servable URL for the shot's recording.mp4 (e.g. via staticFile()). */
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  cropOffsetX?: number;
  cropOffsetY?: number;
  /** Seconds into `src` where this shot's logical t=0 begins; trims lead-in. */
  startOffsetSec?: number;
  speedRanges?: SpeedRange[];
  zooms?: ZoomRange[];
}

const PlaceholderSlate: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: '#111827', alignItems: 'center', justifyContent: 'center' }}>
    <span style={{ color: 'white', fontSize: 48, fontFamily: 'sans-serif' }}>Footage missing</span>
  </AbsoluteFill>
);

/** One OffthreadVideo per speed range, each its own Sequence at its playbackRate. */
const SpeedRampedVideo: React.FC<{
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  startOffsetSec: number;
  speedRanges: SpeedRange[];
  fps: number;
}> = ({ src, sourceWidth, sourceHeight, startOffsetSec, speedRanges, fps }) => {
  const style: React.CSSProperties = { width: sourceWidth, height: sourceHeight };

  if (speedRanges.length === 0) {
    return <OffthreadVideo src={src} startFrom={Math.round(startOffsetSec * fps)} style={style} />;
  }

  let outputFrame = 0;
  return (
    <>
      {speedRanges.map((range, index) => {
        const durationInFrames = Math.round(((range.toSec - range.fromSec) / range.rate) * fps);
        const from = outputFrame;
        outputFrame += durationInFrames;
        return (
          <Sequence key={index} from={from} durationInFrames={durationInFrames} layout="none">
            <OffthreadVideo
              src={src}
              startFrom={Math.round((range.fromSec + startOffsetSec) * fps)}
              playbackRate={range.rate}
              style={style}
            />
          </Sequence>
        );
      })}
    </>
  );
};

/**
 * Plays a shot's recording inside a 16:9 frame: a centered crop (adjustable
 * offset), piecewise speed-up ranges and eased zoom rectangles, all in
 * source pixels/seconds per the shot's config. Falls back to a placeholder
 * slate when `src` doesn't resolve (checked once via a HEAD request, gated
 * behind delayRender so a still/render always waits for the answer).
 */
export const Footage: React.FC<FootageProps> = ({
  src,
  sourceWidth,
  sourceHeight,
  cropOffsetX = 0,
  cropOffsetY = 0,
  startOffsetSec = 0,
  speedRanges = [],
  zooms = [],
}) => {
  const { fps, width: outputWidth } = useVideoConfig();
  const frame = useCurrentFrame();
  const [exists, setExists] = useState<boolean | null>(null);
  const [handle] = useState(() => delayRender(`Footage: checking ${src}`));

  useEffect(() => {
    let cancelled = false;
    fetch(src, { method: 'HEAD' })
      .then((res) => {
        if (!cancelled) setExists(res.ok);
      })
      .catch(() => {
        if (!cancelled) setExists(false);
      })
      .finally(() => continueRender(handle));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (exists !== true) {
    return <PlaceholderSlate />;
  }

  const crop = computeCrop(sourceWidth, sourceHeight, cropOffsetX, cropOffsetY);
  const sourceSec = sourceSecForOutputFrame(speedRanges, frame, fps);
  const zoom = transformAtSec(zooms, sourceWidth, sourceHeight, sourceSec);
  const baseScale = outputWidth / crop.w;

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: 'black' }}>
      <AbsoluteFill
        style={{
          transform: `scale(${zoom.scale}) translate(${zoom.translateXPercent}%, ${zoom.translateYPercent}%)`,
        }}
      >
        <div
          style={{
            position: 'absolute',
            width: sourceWidth,
            height: sourceHeight,
            transformOrigin: '0 0',
            transform: `scale(${baseScale}) translate(${-crop.x}px, ${-crop.y}px)`,
          }}
        >
          <SpeedRampedVideo
            src={src}
            sourceWidth={sourceWidth}
            sourceHeight={sourceHeight}
            startOffsetSec={startOffsetSec}
            speedRanges={speedRanges}
            fps={fps}
          />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
