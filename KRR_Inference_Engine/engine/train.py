"""Train the word classifier.   python train.py [--angles front|all] [--no-cv]
1) honest check: leave-one-person-out cross-validation (the test person is never in training), on normal AND mirrored clips
2) fits the final model on everybody (with mirror + jitter augmentation) and saves models/psl_model.joblib"""
import argparse, json, numpy as np, joblib
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
from config import CLIPS, MODELS, IDS
from model import features, fit_model, mirror_clip

FRONT = {"front", "front-low"}
def load():
    X, y, person, angle = [], [], [], []
    for f in CLIPS.glob("*/*/*.npy"):
        if f.parent.name not in IDS: continue
        p, _, a = f.parent.parent.name.partition("_")
        X.append(np.load(f)); y.append(IDS.index(f.parent.name)); person.append(p); angle.append(a or "front")
    if not X: raise SystemExit("No clips in data/clips. Copy your original data folder here before training (the demo itself does not need it).")
    return np.stack(X), np.array(y), np.array(person), np.array(angle)

def proba_full(m, F):
    out = np.zeros((len(F), len(IDS))); out[:, m.classes_] = m.predict_proba(F); return out

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--angles", default="front"); ap.add_argument("--no-cv", action="store_true"); ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    X, y, person, angle = load(); F = features(X); Fm = features(np.stack([mirror_clip(c) for c in X]))
    if len(set(y)) < 15 and not a.force:
        raise SystemExit(f"Only {len(set(y))} of {len(IDS)} words have clips: refusing to overwrite models/psl_model.joblib with a smaller model. "
                         "Put the full data/clips folder (all original words plus your new ones) here, or use --force.")
    use = np.ones(len(y), bool) if a.angles == "all" else np.isin(angle, list(FRONT))
    testers = [p for p in sorted(set(person)) if p != "ref" and (person == p).sum() >= 8]
    print(f"{len(y)} clips, {len(testers)} people, words with data: {len(set(y))}/{len(IDS)}; training on angles: {a.angles}")
    metrics = dict(model="ExtraTrees on hand-shape and motion features", n_clips=int(len(y)), n_people=len(testers),
                   words_without_data=[w for i, w in enumerate(IDS) if i not in set(y)], training_angles=a.angles)
    if not a.no_cv:
        pred, true = [], []; top1, top3 = [], []; mtop1, mtop3 = [], []
        for p in testers:
            te = (person == p) & np.isin(angle, list(FRONT)); tr = (person != p) & use
            m = fit_model(X[tr], y[tr]); P = proba_full(m, F[te]); Pm = proba_full(m, Fm[te])
            t3 = np.argsort(-P, 1)[:, :3]; m3 = np.argsort(-Pm, 1)[:, :3]
            mtop1 += list(Pm.argmax(1) == y[te]); mtop3 += [y[te][i] in m3[i] for i in range(te.sum())]
            top1 += list(P.argmax(1) == y[te]); top3 += [y[te][i] in t3[i] for i in range(te.sum())]
            pred += list(P.argmax(1)); true += list(y[te]); print(f"  held-out {p}: top-1 {np.mean(top1[-te.sum():]):.2f}", flush=True)
        metrics.update(cv="leave-one-person-out, front-facing test clips", top1_accuracy=round(float(np.mean(top1)), 3),
                       top3_accuracy=round(float(np.mean(top3)), 3), n_test_clips=len(top1),
                       mirrored_top1_accuracy=round(float(np.mean(mtop1)), 3), mirrored_top3_accuracy=round(float(np.mean(mtop3)), 3),
                       augmentation="mirror (either hand / flipped camera) + small roll/scale/shift/noise/speed jitter")
        cm = np.zeros((len(IDS), len(IDS)), int)
        for t, q in zip(true, pred): cm[t, q] += 1
        plt.figure(figsize=(9, 8)); plt.imshow(cm, cmap="Blues"); plt.colorbar()
        plt.xticks(range(len(IDS)), IDS, rotation=90); plt.yticks(range(len(IDS)), IDS)
        plt.title("Confusion matrix, unseen people"); plt.tight_layout(); MODELS.mkdir(exist_ok=True); plt.savefig(MODELS / "confusion.png", dpi=110)
        print(f"UNSEEN-PERSON accuracy: top-1 {metrics['top1_accuracy']:.1%}  top-3 {metrics['top3_accuracy']:.1%}")
        print(f"same, mirrored camera / other hand: top-1 {metrics['mirrored_top1_accuracy']:.1%}  top-3 {metrics['mirrored_top3_accuracy']:.1%}")
    MODELS.mkdir(exist_ok=True)
    joblib.dump(fit_model(X[use], y[use]), MODELS / "psl_model.joblib")
    json.dump(metrics, open(MODELS / "metrics.json", "w"), indent=1)
    print("Saved models/psl_model.joblib")
