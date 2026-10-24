#!/usr/bin/env python3
"""JSON-lines render worker for scripts/demo/run-narrate.js (bw-dsnw).

Reads one JSON object per line from stdin: {"text": str, "voice": str, "out": path}, or "parts"
in place of "text" -- speech strings, numbers of seconds of silence (a `(beat)`, bw-dbjw.7), and
{"text", "speed"?, "gain_db"?} spans voiced at their own rate and loudness (bw-fzuj). Renders
each with Kokoro-82M (GPU when the venv's torch has CUDA, else CPU) and writes the clip to `out`
as a 24kHz WAV. Writes one JSON line per request to stdout, in the same order: {"out", "duration",
"phonemes"} on success (phonemes: what misaki made of the text, stress markup applied), {"error": message} on failure for that one clip (a bad voice name, say) -- the worker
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
# run-narrate.js writes UTF-8; on Windows stdin otherwise decodes as the ANSI code page (cp1252), which turns a
# [word](/ˈIðə/) override into mojibake and an em dash into "â€”" (bw-fzuj).
sys.stdin.reconfigure(encoding='utf-8')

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


def _speech(text, voice, speed=1, gain_db=0):
    """Voices `text` (misaki stress markup such as [word](-2) included) -> (audio, phonemes)."""
    chunks, phonemes = [], []
    for _, ps, audio in _pipeline(voice)(text, voice=voice, speed=speed):
        chunks.append(audio.detach().cpu().float())
        phonemes.append(ps)
    if not chunks:
        raise RuntimeError(f'kokoro produced no audio for voice {voice!r}')
    audio = torch.cat(chunks)
    if gain_db:
        # Gain is applied to this phrase's own samples, before the clip is joined, so it stays on these words
        # however the rest of the line changes. Clamped rather than allowed to wrap when boosted past full scale.
        audio = torch.clamp(audio * 10 ** (gain_db / 20), -1.0, 1.0)
    return audio, ' '.join(phonemes)


# Kokoro pads every call with ~0.25s of silence before the speech and ~0.5s after; inside one call a sentence
# break is ~0.2-0.35s (measured on bm_george, bw-fzuj). Where a {rate}/{gain} span meets the speech beside it,
# the two pads are trimmed to one sentence-sized gap, so a span does not add ~0.75s at each edge.
JOIN_GAP_SECONDS = 0.3
SILENCE_LEVEL = 0.01


def _silent_run(audio, from_end):
    """Samples of silence at the start (or end) of `audio`."""
    loud = (audio.abs() >= SILENCE_LEVEL).nonzero()
    if len(loud) == 0:
        return len(audio)
    return len(audio) - 1 - int(loud[-1]) if from_end else int(loud[0])


def _join(prev, nxt):
    """Two adjacent speech pieces -> (prev, nxt) with the silence between them cut to JOIN_GAP_SECONDS (never lengthened)."""
    trail, lead = _silent_run(prev, True), _silent_run(nxt, False)
    excess = trail + lead - int(JOIN_GAP_SECONDS * SAMPLE_RATE)
    if excess <= 0:
        return prev, nxt
    cut_prev = min(trail, excess)
    return prev[:len(prev) - cut_prev], nxt[excess - cut_prev:]


def render(parts, voice, out):
    """`parts`: speech strings, {"text", "speed"?, "gain_db"?} spans and numbers (seconds of silence, a script's
    `(beat)`), voiced in order into one clip. Returns (duration, phonemes)."""
    pieces, phonemes = [], []  # (is_speech, audio)
    for part in parts:
        if isinstance(part, (int, float)):
            # A beat is the whole silence between the words (bw-cubk): the speech before it loses its tail pad.
            if pieces and pieces[-1][0]:
                prev = pieces[-1][1]
                pieces[-1] = (True, prev[:len(prev) - _silent_run(prev, True)])
            pieces.append((False, torch.zeros(int(round(part * SAMPLE_RATE)))))
            continue
        if isinstance(part, str):
            part = {'text': part}
        audio, ps = _speech(part['text'], voice, part.get('speed', 1), part.get('gain_db', 0))
        if pieces and pieces[-1][0]:
            prev, audio = _join(pieces[-1][1], audio)
            pieces[-1] = (True, prev)
        elif pieces:
            audio = audio[_silent_run(audio, False):]
        pieces.append((True, audio))
        phonemes.append(ps)
    if not pieces:
        raise RuntimeError('nothing to render')
    audio = torch.cat([a for _, a in pieces]).numpy()
    out_dir = os.path.dirname(out)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    sf.write(out, audio, SAMPLE_RATE)
    return len(audio) / float(SAMPLE_RATE), ' '.join(phonemes)


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request = json.loads(line)
        try:
            parts = request['parts'] if 'parts' in request else [request['text']]
            duration, phonemes = render(parts, request['voice'], request['out'])
            _emit({'out': request['out'], 'duration': duration, 'phonemes': phonemes})
        except Exception as e:  # noqa: BLE001 - one bad clip must not kill the batch
            _emit({'error': f"{request.get('out', '?')}: {e}"})


if __name__ == '__main__':
    main()
