#!/usr/bin/env bash
# Generates video/fixtures/test-3840x2100.mp4: a small, mostly-black H.264
# clip at the real capture-rig resolution (3840x2100) with a visible running
# timecode, for exercising Footage/Counter without real footage.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$SCRIPT_DIR/../fixtures/test-3840x2100.mp4"

FONT=""
for candidate in \
  "C:/Windows/Fonts/arial.ttf" \
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf" \
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
do
  if [ -f "$candidate" ]; then
    FONT="$candidate"
    break
  fi
done

if [ -n "$FONT" ]; then
  # Escape the colon in a drive letter (C:) for the filter-graph parser.
  ESCAPED_FONT="$(printf '%s' "$FONT" | sed 's/:/\\:/')"
  VF="drawtext=fontfile='$ESCAPED_FONT':text='%{pts\:hms}':fontcolor=white:fontsize=96:x=(w-text_w)/2:y=(h-text_h)/2"
else
  echo "make-test-video.sh: no usable font found, writing without a timecode overlay" >&2
  VF="null"
fi

ffmpeg -y \
  -f lavfi -i "color=c=black:s=3840x2100:r=30:d=60" \
  -vf "$VF" \
  -c:v libx264 -preset veryfast -crf 32 -pix_fmt yuv420p \
  "$OUT"

echo "Wrote $OUT"
