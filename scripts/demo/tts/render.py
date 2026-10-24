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
import re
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
    """Voices `text` (misaki stress markup such as [word](-2) included) -> (audio, phonemes, tokens). `tokens` is
    [(text, start_s, end_s)] across the whole clip; Kokoro leaves start/end None on some punctuation (a dash, a
    chunk's last mark), and gives no tokens at all for some languages."""
    chunks, phonemes, tokens, at = [], [], [], 0.0
    shift = lambda ts: None if ts is None else ts + at
    for result in _pipeline(voice)(text, voice=voice, speed=speed):
        audio = result.audio.detach().cpu().float()
        for t in getattr(result, 'tokens', None) or []:
            tokens.append((t.text, shift(t.start_ts), shift(t.end_ts)))
        chunks.append(audio)
        phonemes.append(result.phonemes)
        at += len(audio) / SAMPLE_RATE
    if not chunks:
        raise RuntimeError(f'kokoro produced no audio for voice {voice!r}')
    audio = torch.cat(chunks)
    if gain_db:
        # Gain is applied to this phrase's own samples, before the clip is joined, so it stays on these words
        # however the rest of the line changes. Clamped rather than allowed to wrap when boosted past full scale.
        audio = torch.clamp(audio * 10 ** (gain_db / 20), -1.0, 1.0)
    return audio, ' '.join(phonemes), tokens or None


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


# A beat inside a run of speech (bw-byby): the run is voiced in one Kokoro call, so the phrasing carries across the
# beat, and the beat's silence is spliced in at its word boundary, found from Kokoro's token timestamps. A beat with
# no sentence-ending punctuation before it gets an ellipsis in the voiced text (a trailing comma becomes one): in
# continuous speech Kokoro barely pauses at a comma, and an ellipsis leaves a real gap to cut into (on the Dale
# script, beats with no silence to cut fell from 13 to 5 of 141).
_SENTENCE_END = '.;:!?—–-…'
_MARKUP_RE = re.compile(r'\[([^\]]+)\]\([^)]*\)')
_WINDOW = SAMPLE_RATE // 100


def _chars(text):
    """Non-space characters of `text` as Kokoro's tokens spell them: misaki's [word](...) markup reduced to the word."""
    return len(re.sub(r'\s', '', _MARKUP_RE.sub(r'\1', text)))


# Kokoro's timestamps are approximate, and in continuous speech a word boundary often has no true silence, while a
# plosive's closure inside the next word does. So a cut is taken only from a silence that reaches the boundary
# itself, within these margins of the last word's end and the next word's start. Cutting anywhere else splits a
# word, and cutting where the words run together chops them: both sound like a stutter.
BOUNDARY_BEFORE_SECONDS = 0.08
BOUNDARY_AFTER_SECONDS = 0.03


def _splice(audio, before_s, after_s, seconds):
    """`audio` with the silence at the boundary between a word ending at before_s and one starting at after_s replaced
    by `seconds` of silence, so the beat is the whole gap; None when nothing at the boundary is silent."""
    windows = lambda a, b: [(i, float(audio[i:i + _WINDOW].abs().max()))
                            for i in range(max(0, int(a * SAMPLE_RATE) // _WINDOW * _WINDOW), min(len(audio), int(b * SAMPLE_RATE)) - _WINDOW + 1, _WINDOW)]
    core_lo = int((min(before_s, after_s) - BOUNDARY_BEFORE_SECONDS) * SAMPLE_RATE)
    core_hi = int((after_s + BOUNDARY_AFTER_SECONDS) * SAMPLE_RATE)
    best, run = None, None
    for i, peak in windows(before_s - 0.35, after_s + 0.1) + [(None, 1.0)]:
        if i is not None and peak < SILENCE_LEVEL:
            run = (run[0], i + _WINDOW) if run else (i, i + _WINDOW)
            continue
        if run and run[0] < core_hi and run[1] > core_lo and (best is None or run[1] - run[0] > best[1] - best[0]):
            best = run
        run = None
    if best is None:
        return None
    # The whole silence, even where it runs past the search window, so the beat is the whole gap.
    lo, hi = best
    while lo >= _WINDOW and float(audio[lo - _WINDOW:lo].abs().max()) < SILENCE_LEVEL:
        lo -= _WINDOW
    while hi + _WINDOW <= len(audio) and float(audio[hi:hi + _WINDOW].abs().max()) < SILENCE_LEVEL:
        hi += _WINDOW
    best = (lo, hi)
    return torch.cat([audio[:best[0]], torch.zeros(int(round(seconds * SAMPLE_RATE))), audio[best[1]:]])


def _spliced(spec, texts, gaps, voice):
    """A run of speech with the same settings, `gaps` seconds between its `texts`, voiced in one call ->
    (audio, phonemes, unspliced): `unspliced` the indices of the gaps with no silence to cut into (the audio is then
    unusable). None when Kokoro's tokens cannot be lined up with the text (no timestamps, say)."""
    voiced, bounds = '', []
    for k, text in enumerate(texts):
        if k:
            if voiced[-1] == ',':
                voiced = voiced[:-1] + '...'
            elif voiced[-1] not in _SENTENCE_END:
                voiced += '...'
            bounds.append(_chars(voiced))
            voiced += ' '
        voiced += text
    audio, ps, tokens = _speech(voiced, voice, spec.get('speed', 1), spec.get('gain_db', 0))
    if tokens is None or sum(len(re.sub(r'\s', '', t[0])) for t in tokens) != _chars(voiced):
        return None
    starts, at = [], 0
    for t in tokens:
        starts.append(at)
        at += len(re.sub(r'\s', '', t[0]))
    unspliced = []
    for g in reversed(range(len(gaps))):
        k = next((i for i, c in enumerate(starts) if c >= bounds[g]), None)
        before = next((t[2] for t in reversed(tokens[:k or 0]) if t[2] is not None), None)
        after = next((t[1] for t in tokens[k:] if t[1] is not None), None) if k is not None else None
        if before is None or after is None:
            return None
        cut = _splice(audio, before, after, gaps[g])
        if cut is None:
            unspliced.append(g)
        else:
            audio = cut
    return audio, ps, sorted(unspliced)


def _units(parts):
    """`parts` -> pauses (numbers) and speech runs (spec, texts, gaps): consecutive speech parts with the same settings,
    separated only by single pauses, form one run."""
    spec = lambda p: {'text': p} if isinstance(p, str) else p
    settings = lambda p: {k: v for k, v in spec(p).items() if k != 'text'}
    is_pause = lambda p: isinstance(p, (int, float))
    units, i = [], 0
    while i < len(parts):
        if is_pause(parts[i]):
            units.append(parts[i])
            i += 1
            continue
        first, texts, gaps = spec(parts[i]), [spec(parts[i])['text']], []
        i += 1
        while i + 1 < len(parts) and is_pause(parts[i]) and not is_pause(parts[i + 1]) and settings(parts[i + 1]) == settings(first):
            gaps.append(parts[i])
            texts.append(spec(parts[i + 1])['text'])
            i += 2
        units.append((first, texts, gaps))
    return units


def render(parts, voice, out):
    """`parts`: speech strings, {"text", "speed"?, "gain_db"?} spans and numbers (seconds of silence, a script's
    `(beat)`), voiced in order into one clip. Returns (duration, phonemes)."""
    pieces, phonemes = [], []  # (is_speech, audio)

    def pause(seconds):
        # A beat is the whole silence between the words (bw-cubk): the speech before it loses its tail pad.
        if pieces and pieces[-1][0]:
            prev = pieces[-1][1]
            pieces[-1] = (True, prev[:len(prev) - _silent_run(prev, True)])
        pieces.append((False, torch.zeros(int(round(seconds * SAMPLE_RATE)))))

    def speech(audio, ps):
        if pieces and pieces[-1][0]:
            prev, audio = _join(pieces[-1][1], audio)
            pieces[-1] = (True, prev)
        elif pieces:
            audio = audio[_silent_run(audio, False):]
        pieces.append((True, audio))
        phonemes.append(ps)

    def run(spec, texts, gaps):
        got = _spliced(spec, texts, gaps, voice) if gaps else None
        if got and not got[2]:
            speech(got[0], got[1])
            return
        if got:
            # Voice apart where a beat had no silence to cut into; the rest of the run stays one call.
            edges = [0] + [g + 1 for g in got[2]] + [len(texts)]
            for a, b in zip(edges, edges[1:]):
                if a:
                    pause(gaps[a - 1])
                run(spec, texts[a:b], gaps[a:b - 1])
            return
        # One call per piece: no gaps to splice, or Kokoro's tokens could not be lined up (bw-cubk behaviour).
        for k, text in enumerate(texts):
            if k:
                pause(gaps[k - 1])
            audio, ps, _ = _speech(text, voice, spec.get('speed', 1), spec.get('gain_db', 0))
            speech(audio, ps)

    for unit in _units(parts):
        if isinstance(unit, (int, float)):
            pause(unit)
        else:
            run(*unit)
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
