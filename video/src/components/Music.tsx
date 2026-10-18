import React, { useEffect, useState } from 'react';
import { Audio, continueRender, delayRender, Sequence, staticFile, useVideoConfig } from 'remotion';
import { computeAudioPlacement, computeFadeOutVolume, MUSIC_CONFIG } from '../lib/music';

export interface MusicProps {
  /** Total duration of the composition this is mounted in, in frames. */
  totalDurationFrames: number;
}

/**
 * Mounts the background music track, cued so that `cueInTrackSec` of the
 * track lands on `cuePointSec` of the output, with a linear fade-out ending
 * exactly on the composition's final frame. If the track file is missing
 * (no real track has been dropped in yet), renders silently and warns
 * instead of failing the render.
 */
export const Music: React.FC<MusicProps> = ({ totalDurationFrames }) => {
  const { fps } = useVideoConfig();
  const [handle] = useState(() => delayRender('Music: checking track availability'));
  const [available, setAvailable] = useState(false);

  const src = staticFile(MUSIC_CONFIG.trackPath);

  useEffect(() => {
    let cancelled = false;

    fetch(src, { method: 'HEAD' })
      .then((res) => {
        if (cancelled) return;
        setAvailable(res.ok);
        if (!res.ok) {
          console.warn(
            `Music: track not found at "${MUSIC_CONFIG.trackPath}" (status ${res.status}); rendering silently.`,
          );
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setAvailable(false);
        console.warn(`Music: track not found at "${MUSIC_CONFIG.trackPath}" (${error}); rendering silently.`);
      })
      .finally(() => {
        if (!cancelled) continueRender(handle);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!available) {
    return null;
  }

  const placement = computeAudioPlacement(MUSIC_CONFIG.cueInTrackSec, MUSIC_CONFIG.cuePointSec, fps);
  const fadeOutDurationFrames = Math.round(MUSIC_CONFIG.fadeOutDurationSec * fps);

  return (
    <Sequence from={placement.sequenceFromFrames} layout="none">
      <Audio
        src={src}
        trimBefore={placement.trimBeforeFrames}
        volume={(localFrame) =>
          computeFadeOutVolume(
            localFrame + placement.sequenceFromFrames,
            totalDurationFrames,
            fadeOutDurationFrames,
            MUSIC_CONFIG.volume,
          )
        }
      />
    </Sequence>
  );
};
