# render one variant: had peak param, been floor param, been length factor -> wav + been time range
import sys, json, torch, numpy as np, soundfile as sf
import spike2_lib as K
from spike3 import louder, shift
out, hp, bf, fac = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
K.prepare("George was a software developer. Or he [had](+2) been. He wasn't coding anymore.")
w = lambda name: K.ranges[name][0]
info = {}
def shorter(dur):
    a, b = w('been'); dur[a:b] = torch.clamp((dur[a:b].float() * fac).round().long(), min=1)
    st = dur.cumsum(0); info['been_s'] = [float(st[a-1]) / 40, float(st[b-1]) / 40]; info['had_s'] = [float(st[w('had')[0]-1]) / 40, float(st[w('had')[1]-1]) / 40]
    return dur
def targets(F0, span):
    a, b = span(*w('had')); seg = F0[0, a:b]; v = seg[seg > 40]
    F0 = shift(F0, a, b, lambda t: 12 * np.log2(hp / float(v.max())) + 0 * t)
    a, b = span(*w('been')); seg = F0[0, a:b]; half = seg[(b - a) // 2:]; v = half[half > 40]
    d = 12 * np.log2(float(v.median()) / bf)
    return shift(F0, a, b, lambda t: -d * np.minimum(1, 2 * t), ease_out=0)
a = K.run(dur_edit=shorter, f0_edit=targets, n_edit=louder(1.0))
sf.write(out, a, 24000); print(json.dumps(info))
