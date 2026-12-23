"""End-to-end check without a camera: real held-out landmark clips -> classifier -> KRR -> sentence.
Each held-out person's clips are classified by a model that never saw that person.   python eval_pipeline.py"""
import random, numpy as np
from config import IDS
from model import features, fit_model
from train import load, proba_full, FRONT
from krr_engine import best_sentence, interpret
from tests.test_krr import CASES

X, y, person, angle = load(); F = features(X)
has = set(y.tolist()); glosses = [g.split() for g in CASES if all(IDS.index(w) in has for w in g.split())]
print(f"{len(glosses)} test sentences (only words that have training data), 8 random utterances each per unseen person")
res = {p: {"top1": 0, "krr": 0, "n": 0} for p in (2.0,)}; wrd = [0, 0]; rnd = random.Random(0)
for p in sorted(set(person) - {"ref"}):
    te = (person == p) & np.isin(angle, list(FRONT)); tr = (person != p) & np.isin(angle, list(FRONT))
    m = fit_model(X[tr], y[tr]); P = proba_full(m, F[te]); yt = y[te]
    by = {w: [i for i in range(len(yt)) if yt[i] == IDS.index(w)] for w in IDS}
    for gl in glosses:
        if any(not by[w] for w in gl): continue
        gold = interpret(gl)["en"]
        for _ in range(8):
            rows = [P[rnd.choice(by[w])] for w in gl]
            for pw in res:
                cands = []
                for r in rows:
                    q = r ** pw; q = q / q.sum(); top = np.argsort(-q)[:3]
                    cands.append([(IDS[i], float(q[i])) for i in top])
                res[pw]["top1"] += best_sentence(cands, use_krr=False)["en"] == gold
                res[pw]["krr"] += best_sentence(cands, use_krr=True)["en"] == gold; res[pw]["n"] += 1
            wrd[0] += sum(IDS[int(np.argmax(r))] == w for r, w in zip(rows, gl)); wrd[1] += len(gl)
print(f"word accuracy on these utterances: {wrd[0]/wrd[1]:.1%}")
for pw, r in res.items():
    print(f"probability power {pw:.0f}: full-sentence accuracy  top-1 only {r['top1']/r['n']:.1%}   with KRR {r['krr']/r['n']:.1%}   (n={r['n']})")
