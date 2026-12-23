"""Word classifier: hand-shape + hand-motion features from a 30-frame landmark clip -> Extra-Trees.
Features per frame: shape of each hand (21 points relative to the wrist, scaled by palm size), hand position,
palm size, hand-present flags and upper-body pose; over time: 10 snapshots + mean/std + motion energy."""
import numpy as np, joblib
from sklearn.ensemble import ExtraTreesClassifier
from config import MODELS, IDS

def _hand(H):                                   # H: (T,21,3)
    present = (np.abs(H).sum((1, 2)) > 0)[:, None]
    wrist = H[:, 0]; size = np.linalg.norm(H[:, 9] - H[:, 0], axis=1)[:, None] + 1e-6
    shape = ((H - wrist[:, None]) / size[:, :, None]).reshape(len(H), -1) * present
    return shape, wrist * present, size * present, present

def clip_features(c):                           # c: (30,144)
    pose = c[:, :18]; L = c[:, 18:81].reshape(-1, 21, 3); R = c[:, 81:].reshape(-1, 21, 3)
    sL, pL, cL, mL = _hand(L); sR, pR, cR, mR = _hand(R)
    per = np.concatenate([sL, sR, pL, pR, cL, cR, mL, mR, pose], 1)
    pos = np.concatenate([pL, pR], 1)
    vel = np.diff(pos, axis=0, prepend=pos[:1])
    idx = np.linspace(0, len(c) - 1, 10).round().astype(int)
    return np.concatenate([per[idx].ravel(), per.mean(0), per.std(0), np.abs(vel).sum(0), vel.mean(0)])

def features(X): return np.array([clip_features(c) for c in X])
# ---- robustness: mirrored webcam / other-handed signer / small camera differences -------------------------------
# A clip is (30, 144) = 48 points x (x, y, z): 6 pose points [L shoulder, R shoulder, L elbow, R elbow, L wrist, R wrist],
# 21 left-hand points, 21 right-hand points, all centred on the shoulder midpoint. Mirroring = negate x and swap left/right.
def mirror_clip(c):
    P = np.asarray(c, np.float32).reshape(len(c), 48, 3).copy()
    P[..., 0] *= -1
    order = [1, 0, 3, 2, 5, 4] + list(range(27, 48)) + list(range(6, 27))
    return P[:, order].reshape(len(c), 144)

def jitter_clip(c, rng):
    """small random camera roll, scale, shift, landmark noise and speed change (absent hands stay absent)"""
    T = len(c); P = np.asarray(c, np.float32).reshape(T, 48, 3).copy()
    a, b = rng.integers(0, 4), T - 1 - rng.integers(0, 4)                  # crop a few frames at either end, then resample
    P = P[np.linspace(a, b, T).round().astype(int)]
    present = np.abs(P).sum(-1, keepdims=True) > 0
    th = np.deg2rad(rng.uniform(-8, 8)); R = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]], np.float32)
    P[..., :2] = P[..., :2] @ R.T
    P *= rng.uniform(0.9, 1.1)
    P[..., :2] += rng.normal(0, 0.05, 2).astype(np.float32)
    P += rng.normal(0, 0.01, P.shape).astype(np.float32)
    return (P * present).reshape(T, 144)

def augment(X, y, n_jitter=2, seed=0):
    """originals + mirrored copies + n_jitter random variants of each (both orientations)"""
    rng = np.random.default_rng(seed); Xs, ys = [], []
    for c, l in zip(X, y):
        m = mirror_clip(c); Xs += [c, m] + [jitter_clip(v, rng) for v in (c, m) for _ in range(n_jitter)]; ys += [l] * (2 + 2 * n_jitter)
    return np.stack(Xs), np.array(ys)

def fit_model(X, y, n_jitter=2, seed=0):
    """train on clips (raw landmark clips, not features) with mirror + jitter augmentation"""
    Xa, ya = augment(X, y, n_jitter, seed)
    return build_model().fit(features(Xa), ya)

def build_model(): return ExtraTreesClassifier(n_estimators=300, n_jobs=-1, random_state=0)
def load_model(path=MODELS / "psl_model.joblib"): return joblib.load(path)

def predict(model, clip, k=3):
    p = model.predict_proba(clip_features(clip)[None])[0] ** 2      # sharpen: gave the best sentence accuracy in eval_pipeline.py
    p = p / p.sum()
    return [(IDS[int(model.classes_[i])], float(p[i])) for i in p.argsort()[::-1][:k]]
