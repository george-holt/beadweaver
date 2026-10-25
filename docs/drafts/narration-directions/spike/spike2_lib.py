# Spike: edit Kokoro's own duration and pitch predictions for one word, inside a single pass.
import sys, torch, numpy as np, soundfile as sf
from kokoro import KPipeline
OUT = sys.argv[1]
pipe = KPipeline(lang_code='b', device='cuda' if torch.cuda.is_available() else 'cpu')
model = pipe.model
pack = pipe.load_voice('bm_george').to(model.device)
def prepare(TEXT):
    global ps, tks, ranges, input_ids, ref_s
    _, tokens = pipe.g2p(TEXT)
    (gs, ps, tks), = list(pipe.en_tokenize(tokens))
    # char range of each word in ps -> input_ids index = char index + 1 (leading pad 0)
    ranges, pos = {}, 0
    for t in tks:
        n = len(t.phonemes or '')
        ranges.setdefault(t.text.lower(), []).append((pos + 1, pos + 1 + n))
        pos += n + (1 if t.whitespace else 0)
    assert pos in (len(ps), len(ps) + 1), (pos, len(ps))
    ids = [model.vocab[p] for p in ps]
    assert len(ids) == len(ps)
    input_ids = torch.LongTensor([[0, *ids, 0]]).to(model.device)
    ref_s = pack[len(ps) - 1]

@torch.no_grad()
def run(dur_edit=None, f0_edit=None, n_edit=None):
    m = model
    L = torch.full((1,), input_ids.shape[-1], device=m.device, dtype=torch.long)
    mask = torch.gt(torch.arange(L.max()).unsqueeze(0).expand(1, -1).type_as(L) + 1, L.unsqueeze(1)).to(m.device)
    d_en = m.bert_encoder(m.bert(input_ids, attention_mask=(~mask).int())).transpose(-1, -2)
    s = ref_s[:, 128:]
    d = m.predictor.text_encoder(d_en, s, L, mask)
    x, _ = m.predictor.lstm(d)
    dur = torch.round(torch.sigmoid(m.predictor.duration_proj(x)).sum(axis=-1)).clamp(min=1).long().squeeze()
    if dur_edit: dur = dur_edit(dur.clone())
    idx = torch.repeat_interleave(torch.arange(input_ids.shape[1], device=m.device), dur)
    aln = torch.zeros((input_ids.shape[1], idx.shape[0]), device=m.device)
    aln[idx, torch.arange(idx.shape[0])] = 1
    en = d.transpose(-1, -2) @ aln.unsqueeze(0)
    F0, N = m.predictor.F0Ntrain(en, s)
    if f0_edit:
        starts = torch.cat([torch.zeros(1, dtype=torch.long, device=m.device), dur.cumsum(0)])
        k = F0.shape[-1] / idx.shape[0]          # F0 frames per duration frame
        span = lambda a, b: (int(starts[a] * k), int(starts[b] * k))
        F0 = f0_edit(F0.clone(), span)
    if n_edit:
        starts = torch.cat([torch.zeros(1, dtype=torch.long, device=m.device), dur.cumsum(0)])
        k = N.shape[-1] / idx.shape[0]
        N = n_edit(N.clone(), lambda a, b: (int(starts[a] * k), int(starts[b] * k)))
    t_en = m.text_encoder(input_ids, L, mask)
    audio = m.decoder(t_en @ aln.unsqueeze(0), F0, N, ref_s[:, :128]).squeeze().cpu().numpy()
    return audio

def semis(F0, a, b, start_st, end_st, ramp=6):
    """Scale F0 over frames [a,b) by a semitone curve going start_st -> end_st, eased in/out over `ramp` frames."""
    n = b - a
    curve = np.linspace(start_st, end_st, n)
    w = np.ones(n)
    r = min(ramp, n // 2)
    if r: w[:r] = np.linspace(0, 1, r); w[-r:] = np.minimum(w[-r:], np.linspace(1, 0, r))
    F0[..., a:b] *= torch.tensor(2 ** (curve * w / 12), dtype=F0.dtype, device=F0.device)
    return F0

