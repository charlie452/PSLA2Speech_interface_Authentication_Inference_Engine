"""Record your own landmark clips (only landmarks are saved, never video).
  python record_data.py --signer yourname --words salam thanks water goodbye --per-word 20
For each clip: press SPACE, wait for the countdown, sign the word, then lower your hands. S skips a word, Q quits."""
import argparse, time, cv2, numpy as np
from config import CLIPS, IDS
from features import Extractor, Segmenter
from realtime_app import open_cam

ap = argparse.ArgumentParser()
ap.add_argument("--signer", required=True); ap.add_argument("--words", nargs="+", default=["salam", "thanks", "water", "goodbye"])
ap.add_argument("--per-word", type=int, default=20); ap.add_argument("--cam", type=int, default=0)
a = ap.parse_args()
bad = [w for w in a.words if w not in IDS]
if bad: raise SystemExit(f"unknown word(s): {bad}. Allowed: {IDS}")
cap, ext = open_cam(a.cam), Extractor()
def show(frame, l1, l2="", col=(0, 255, 255)):
    f = cv2.flip(frame, 1); cv2.putText(f, l1, (10, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.9, col, 2); cv2.putText(f, l2, (10, 66), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
    cv2.imshow("Record", f); return cv2.waitKey(1) & 255
quit_ = False
for w in a.words:
    out = CLIPS / a.signer / w; out.mkdir(parents=True, exist_ok=True)
    n = len(list(out.glob("*.npy")))
    while n < a.per_word and not quit_:
        state, t0, seg = "wait", time.time(), None
        while True:
            ok, fr = cap.read()
            if not ok: raise SystemExit("camera stopped")
            title = f"{w.upper()}  clip {n + 1}/{a.per_word}"
            if state == "wait":
                k = show(fr, title, "SPACE = start   S = skip word   Q = quit")
                if k == 32: state, t0 = "count", time.time()
                if k == ord("s"): n = a.per_word; break
                if k == ord("q"): quit_ = True; break
            elif state == "count":
                left = 3 - int(time.time() - t0); show(fr, title, f"get ready... {left}")
                if left <= 0: state, t0, seg = "rec", time.time(), Segmenter()
            else:
                clip = seg.push(ext(fr)); show(fr, title, "SIGN NOW, then lower your hands", (0, 0, 255))
                if clip is not None: np.save(out / f"{n:03d}.npy", clip.astype(np.float32)); n += 1; print(f"saved {w} {n}/{a.per_word}"); break
                if time.time() - t0 > 10: print("no sign detected, try again"); break
        if quit_: break
    if quit_: break
cap.release(); cv2.destroyAllWindows(); print("Done. Clips are in", CLIPS / a.signer)
