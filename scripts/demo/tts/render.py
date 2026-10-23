#!/usr/bin/env python3
"""JSON-lines render worker for scripts/demo/run-narrate.js (bw-dsnw).

Reads one JSON object per line from stdin: {"text": str, "voice": str, "out": path}, or "parts"
in place of "text" -- speech strings and numbers of seconds of silence (a `(beat)`, bw-dbjw.7). Renders
each with Kokoro-82M (GPU when the venv's torch has CUDA, else CPU) and writes the clip to `out`
as a 24kHz WAV. Writes one JSON line per request to stdout, in the same order: {"out", "duration"}
on success, {"error": message} on failure for that one clip (a bad voice name, say) -- the worker
keeps going rather than aborting the whole batch. The model loads once, lazily, per language
(Kokoro voice ids carry the language as their first letter, e.g. af_heart -> American English),
not once per line, so a run with many changed clips pays the load cost once.
"""
import json
import os
import sys

# Kokoro/misaki/torch print the occasional notice straight to stdout (not stderr or `warnings`,
# e.g. "WARNING: Defaulting repo_id..." on first model load) -- which would corrupt the JSON-lines
# protocol below. Redirect real stdout to stderr before importing anything, and write results
# through the original stdout handle (_emit) instead of `print`.
_stdout = sys.stdout
sys.stdout = sys.stderr

import soundfile as sf
import torch
from kokoro import KPipeline

SAMPLE_RATE = 24000
_pipelines = {}


def _emit(obj):
    print(json.dumps(obj), file=_stdout)
    _stdout.flush()


def _pipeline(voice):
    lang_code = voice[0]
    if lang_code not in _pipelines:
        device = 'cuda' if torch.cuda.is_available() else 'cpu'
        _pipelines[lang_code] = KPipeline(lang_code=lang_code, device=device)
    return _pipelines[lang_code]


def _speech(text, voice):
    chunks = [audio for _, _, audio in _pipeline(voice)(text, voice=voice)]
    if not chunks:
        raise RuntimeError(f'kokoro produced no audio for voice {voice!r}')
    return chunks


def render(parts, voice, out):
    """`parts`: speech strings and numbers (seconds of silence, a script's `(beat)`), voiced in order into one clip."""
    chunks = []
    for part in parts:
        if isinstance(part, str):
            chunks.extend(_speech(part, voice))
        else:
            chunks.append(torch.zeros(int(round(part * SAMPLE_RATE))))
    if not chunks:
        raise RuntimeError('nothing to render')
    audio = torch.cat([c.detach().cpu().float() for c in chunks]) if len(chunks) > 1 else chunks[0]
    audio = audio.detach().cpu().numpy()
    out_dir = os.path.dirname(out)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    sf.write(out, audio, SAMPLE_RATE)
    return len(audio) / float(SAMPLE_RATE)


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request = json.loads(line)
        try:
            parts = request['parts'] if 'parts' in request else [request['text']]
            duration = render(parts, request['voice'], request['out'])
            _emit({'out': request['out'], 'duration': duration})
        except Exception as e:  # noqa: BLE001 - one bad clip must not kill the batch
            _emit({'error': f"{request.get('out', '?')}: {e}"})


if __name__ == '__main__':
    main()
