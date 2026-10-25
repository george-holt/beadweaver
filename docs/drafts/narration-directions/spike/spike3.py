import sys, torch, numpy as np, soundfile as sf
import spike2_lib as K
OUT = sys.argv[1] if len(sys.argv) > 1 else "."
STRESSED = "George was a software developer. Or he [had](+2) been. He wasn't coding anymore."
w = lambda name: K.ranges[name][0]

def shift(F0, a, b, curve, ease_in=6, ease_out=6):
    n = b - a; c = np.asarray(curve(np.linspace(0, 1, n)), dtype=float); wt = np.ones(n)
    r = min(ease_in, n // 2)
    if r: wt[:r] = np.linspace(0, 1, r)
    r = min(ease_out, n // 2)
    if r: wt[-r:] = np.minimum(wt[-r:], np.linspace(1, 0, r))
    F0[..., a:b] *= torch.tensor(2 ** (c * wt / 12), dtype=F0.dtype, device=F0.device); return F0

def pitch(had_up, been_curve, been_ease_out=0):
    def f(F0, span):
        a, b = span(*w('had')); F0 = shift(F0, a, b, lambda t: had_up + 0 * t)
        a, b = span(*w('been')); return shift(F0, a, b, been_curve, ease_out=been_ease_out)
    return f
def louder(add):
    def f(N, span):
        a, b = span(*w('had')); n = b - a; r = min(4, n // 2)
        wt = torch.ones(n, device=N.device); wt[:r] = torch.linspace(0, 1, r, device=N.device); wt[-r:] = torch.minimum(wt[-r:], torch.linspace(1, 0, r, device=N.device))
        N[..., a:b] += add * wt; return N
    return f

linear = lambda d: (lambda t: -d * t)
early = lambda d: (lambda t: -d * np.minimum(1, 2 * t))   # reaches the bottom halfway through "been", then stays
variants = [
    ('12-as7-fall4-no-easeout', pitch(3, linear(4)), None),
    ('13-as7-fall7-no-easeout', pitch(3, linear(7)), None),
    ('14-as7-fall10-no-easeout', pitch(3, linear(10)), None),
    ('15-as7-early-fall7', pitch(3, early(7)), None),
    ('16-as11-fall7-no-easeout', pitch(3, linear(7)), louder(1.0)),
    ('17-as11-early-fall7', pitch(3, early(7)), louder(1.0)),
]
if __name__ == "__main__":
  K.prepare(STRESSED)
  for name, f0, n in variants:
      a = K.run(f0_edit=f0, n_edit=n); sf.write(f'{OUT}/{name}.wav', a, 24000); print(name, f'{len(a)/24000:.2f}s')
