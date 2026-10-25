import sys, numpy as np, librosa
base = sys.argv[1]
for f in sys.argv[1:]:
    y, sr = librosa.load(f, sr=None)
    f0, v, _ = librosa.pyin(y, fmin=40, fmax=300, sr=sr, frame_length=1024, hop_length=256)
    t = librosa.times_like(f0, sr=sr, hop_length=256)
    # 0.1s bins over 2.2-3.4s, where "Or he had been" sits in the baseline
    bins = [np.nanmedian(f0[(t >= a) & (t < a + 0.1)]) for a in np.arange(2.2, 3.4, 0.1)]
    print(f"{f.split(chr(92))[-1].split('/')[-1]:34s}", " ".join("  - " if np.isnan(b) else f"{b:4.0f}" for b in bins))
