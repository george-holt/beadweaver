import sys, json, librosa, numpy as np
f, info = sys.argv[1], json.loads(sys.argv[2])
y, sr = librosa.load(f, sr=None)
f0, v, _ = librosa.pyin(y, fmin=35, fmax=300, sr=sr, frame_length=1024, hop_length=120)
t = librosa.times_like(f0, sr=sr, hop_length=120)
h = f0[(t >= info['had_s'][0]) & (t < info['had_s'][1])]; b = f0[(t >= info['been_s'][0]) & (t < info['been_s'][1] + 0.05)]
bv = b[~np.isnan(b)]
print(json.dumps(dict(had_peak=round(float(np.nanmax(h))), been_low=round(float(bv.min())) if len(bv) else None, been_end=round(float(bv[-1])) if len(bv) else None, been_len=round(info['been_s'][1] - info['been_s'][0], 3))))
