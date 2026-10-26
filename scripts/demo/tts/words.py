"""Word timestamps of a recorded guide read (bw-zdzd.8), for scripts/demo/guide-read.js.

    python words.py <recording> <out.json>

Writes [{"w": word, "s": start, "e": end}, ...] in seconds. The audio is decoded by ffmpeg (on PATH, or the
path in the FFMPEG environment variable) to 16 kHz mono and handed to faster-whisper as samples, because its
bundled PyAV decoder failed on the author's 48 kHz wav (2026-10-25). small.en on CPU int8, as proven by hand on
Dale beat 01 (bw-sukq). The transcript is only used for *where* words fall; the script stays the text source.
"""
import json
import os
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel


def main(recording, out):
    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", recording, "-f", "s16le", "-ac", "1", "-ar", "16000", "-"],
        capture_output=True, check=True,
    ).stdout
    audio = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(audio, language="en", word_timestamps=True, vad_filter=False)
    words = []
    for seg in segments:
        print(f"[{seg.start:7.2f}-{seg.end:7.2f}] {seg.text.strip()}", file=sys.stderr, flush=True)
        words += [{"w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)} for w in seg.words]
    with open(out, "w", encoding="utf-8") as f:
        json.dump(words, f, ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
