"""Live PSL -> sentence -> Urdu speech.   python realtime_app.py
Sign one word, lower your hands, sign the next. The sentence is built (and spoken in Urdu) after a pause, or when you click SPEAK / press SPACE.
Mouse: SPEAK UNDO CLEAR HELP QUIT and the typed-word buttons.  Keys: SPACE speak, Z undo, C clear, H help, 1-4 typed words, Q quit."""
import argparse, functools, sys, time, threading, cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont
import urdu_render as U
from config import URDU, CAMERA_ONLY
from speech import speak
from features import Extractor, Segmenter
from model import load_model, predict
from krr_engine import best_sentence

WIN = "PSL to Speech"
FONTS = [r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\tahoma.ttf",
         "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
TYPED = ["salam", "thanks", "water", "goodbye"]       # no camera data for these yet: click/press 1-4 to add them
GREEN, YELLOW, CYAN, GREY = (0, 255, 0), (255, 255, 0), (0, 200, 255), (200, 200, 200)

@functools.lru_cache(maxsize=None)
def font(sz):
    for f in FONTS:
        try: return ImageFont.truetype(f, sz)
        except OSError: pass
    return ImageFont.load_default()

def _fit(d, text, size, width):
    while size > 12 and d.textlength(text, font=font(size)) > width: size -= 2
    return size

def render(frame, lines, buttons):
    """frame + text panel + button rows. lines: (text, size, colour, is_urdu). Returns (image, button rectangles)."""
    h, w = frame.shape[:2]; m, bh = 12, 36; probe = ImageDraw.Draw(Image.new("RGB", (1, 1))); plan = []
    for text, size, color, ur in lines:
        if ur: size = U.fit_size(text, size, w - 2 * m); plan.append((text, size, color, ur, U.height(text, size)))
        else: size = _fit(probe, text, size, w - 2 * m); plan.append((text, size, color, ur, size + 4))
    total = sum(p[4] + 8 for p in plan) + 12 + len(buttons) * (bh + 8) + 8
    img = Image.fromarray(cv2.cvtColor(np.vstack([frame, np.zeros((total, w, 3), np.uint8)]), cv2.COLOR_BGR2RGB)); d = ImageDraw.Draw(img); y = h + 8
    for text, size, color, ur, ht in plan:
        if ur: U.draw_urdu(d, text, w - m, y, size, color)
        else: d.text((m, y), text, font=font(size), fill=color)
        y += ht + 8
    rects = []
    for r, row in enumerate(buttons):
        bw = (w - 2 * m - (len(row) - 1) * 8) // len(row)
        for i, (label, act, col) in enumerate(row):
            x0, y0 = m + i * (bw + 8), y + 6 + r * (bh + 8)
            d.rounded_rectangle([x0, y0, x0 + bw, y0 + bh], 8, fill=col)
            d.text((x0 + (bw - d.textlength(label, font=font(18))) / 2, y0 + 7), label, font=font(18), fill=(255, 255, 255))
            rects.append((x0, y0, x0 + bw, y0 + bh, act))
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR), rects

def help_overlay(frame):
    h, w = frame.shape[:2]
    img = Image.fromarray(cv2.cvtColor((frame * 0.25).astype(np.uint8), cv2.COLOR_BGR2RGB)); d = ImageDraw.Draw(img)
    d.text((14, 8), "Words the camera knows (H to close)", font=font(20), fill=YELLOW)
    words = CAMERA_ONLY; col_w = (w - 20) // 3
    for i, wd in enumerate(words):
        x, y = 10 + (i // 7) * col_w, 42 + (i % 7) * 48
        d.text((x, y), wd, font=font(20), fill=(255, 255, 255)); U.draw_urdu(d, URDU[wd], x + col_w - 14, y - 2, 26, GREEN)
    d.text((14, 42 + 7 * 48 + 6), "Typed buttons: salam, thanks, water, goodbye", font=font(16), fill=GREY)
    d.text((14, 42 + 7 * 48 + 30), "Sign a word, lower both hands, sign the next.", font=font(16), fill=GREY)
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)

class Session:
    """All the logic without any window, so it can be tested with a video file."""
    def __init__(s, conf=0.40, pause=3.0, krr=True, mode="ur"):
        s.model, s.ext, s.seg = load_model(), Extractor(), Segmenter()
        s.conf, s.pause, s.krr, s.mode = conf, pause, krr, mode
        s.cands, s.result, s.last, s.top3 = [], None, time.time(), ""
        s.note = "Raise a hand and sign one word"
    def step(s, frame, now=None):
        now = time.time() if now is None else now
        clip = s.seg.push(s.ext(frame))
        if clip is not None:
            top = predict(s.model, clip); s.top3 = "   ".join(f"{w} {p:.2f}" for w, p in top)
            if top[0][1] >= s.conf: s.add(top, now, f"heard: {top[0][0]} ({top[0][1]:.2f}). Next word, or wait / press SPACE")
            else: s.note = f"not sure ({top[0][0]} {top[0][1]:.2f}), please sign it again"
        if s.cands and s.result is None and not s.seg.signing and now - s.last > s.pause: s.finalize()
    def add(s, top, now, note):
        if s.result is not None: s.cands, s.result = [], None
        s.cands.append(top); s.last = now; s.note = note
    def type_word(s, w): s.add([(w, 1.0)], time.time(), f"added: {w}")
    def finalize(s):
        if s.result is not None: speak(s.result, s.mode); return
        if not s.cands: return
        s.result = r = best_sentence(s.cands, use_krr=s.krr); bits = []
        if r.get("reranked"): bits.append(f"KRR corrected the words: {' '.join(r['words'])}")
        if str(r.get("frame", "")).startswith("implicit_i"): bits.append("no subject signed, assumed 'I'")
        if r.get("unused"): bits.append("not used: " + ", ".join(r["unused"]))
        if not r.get("valid"): bits.append("no full sentence, showing word list")
        s.note = " | ".join(bits) or "sentence ready"
        if r["en"]: speak(r, s.mode)
    def undo(s):
        if s.cands: s.cands.pop(); s.result = None; s.note = "last word removed"
    def clear(s): s.cands, s.result, s.note = [], None, "cleared"
    def lines(s):
        r = s.result; words = " > ".join(c[0][0].upper() for c in s.cands) or "(no words yet)"
        L = [(f"Words: {words}", 26, YELLOW, False)]
        if r: L += [(r["en"] or "(no valid sentence)", 30, GREEN, False), (r["ur"], 34, GREEN, True)]
        L.append((f"{'SIGNING... lower your hands when done' if s.seg.signing else 'ready'}   {s.note}", 18, CYAN, False))
        if s.top3: L.append((f"last sign, top 3:  {s.top3}", 16, (180, 180, 255), False))
        return L

class CameraStream:
    """Background camera reader that keeps only the newest frame.

    Landmark extraction + inference runs slower than the camera, so reading frames
    one-by-one in the main loop lets the driver queue up stale frames and the
    preview lags further behind after every sign. A reader thread drains the
    capture continuously and ``read(seq)`` returns the latest frame not seen yet.
    """
    def __init__(s, cap):
        s.cap = cap
        try: s.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        except Exception: pass
        s._cond = threading.Condition()
        s._frame, s._seq, s._ok, s._stop = None, 0, True, False
        s._thread = threading.Thread(target=s._loop, daemon=True)
        s._thread.start()
    def _loop(s):
        while True:
            with s._cond:
                if s._stop: return
            ok, frame = s.cap.read()
            with s._cond:
                if s._stop: return
                if not ok:
                    s._ok = False; s._cond.notify_all(); return
                s._frame, s._seq = frame, s._seq + 1
                s._cond.notify_all()
    def read(s, last_seq, timeout=0.05):
        """Wait for a frame newer than last_seq -> (ok, seq, frame); frame is None on timeout."""
        with s._cond:
            s._cond.wait_for(lambda: s._stop or not s._ok or s._seq != last_seq, timeout)
            if not s._ok: return False, s._seq, None
            if s._seq == last_seq: return True, last_seq, None
            return True, s._seq, s._frame
    def close(s):
        with s._cond:
            s._stop = True; s._cond.notify_all()
        s._thread.join(timeout=1.0)
        s.cap.release()

def open_cam(i):
    for api in ((cv2.CAP_DSHOW, 0) if sys.platform == "win32" else (0,)):
        cap = cv2.VideoCapture(i, api) if api else cv2.VideoCapture(i)
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640); cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480); return cap
    raise SystemExit(f"Cannot open camera {i}. Close other apps using the camera, or try:  python realtime_app.py --cam 1")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cam", type=int, default=0)
    ap.add_argument("--conf", type=float, default=0.40, help="minimum confidence to accept a word (lower accepts more)")
    ap.add_argument("--pause", type=float, default=3.0, help="seconds of rest before the sentence is built")
    ap.add_argument("--no-krr", action="store_true", help="show the recognizer alone")
    ap.add_argument("--speak", choices=["ur", "en", "both", "off"], default="ur"); ap.add_argument("--no-tts", action="store_true")
    a = ap.parse_args(); a.speak = "off" if a.no_tts else a.speak
    if not a.no_krr:
        from krr_engine import healthy
        if not healthy(): raise SystemExit("SWI-Prolog was not found or failed to start. Install it from https://www.swi-prolog.org/Download.html (64-bit, tick 'add to PATH'), or run with --no-krr.")
    print(f"Urdu display: {U.mode()} | speech: {a.speak} | minimum confidence: {a.conf}")
    S, cap = Session(a.conf, a.pause, not a.no_krr, a.speak), open_cam(a.cam)
    stream = CameraStream(cap)
    seq, frame = 0, None
    rects, clicks, show_help = [], [], False
    def on_mouse(ev, x, y, flags, param):
        if ev == cv2.EVENT_LBUTTONDOWN: clicks.extend(act for x0, y0, x1, y1, act in rects if x0 <= x <= x1 and y0 <= y <= y1)
    cv2.namedWindow(WIN); cv2.setMouseCallback(WIN, on_mouse)
    blue, red, green = (40, 70, 130), (150, 50, 50), (50, 110, 60)
    buttons = [[("SPEAK", "speak", green), ("UNDO", "undo", blue), ("CLEAR", "clear", blue), ("HELP", "help", blue), ("QUIT", "quit", red)],
               [(w.upper(), "w:" + w, (90, 80, 40)) for w in TYPED]]
    while True:
        ok, seq, new = stream.read(seq)
        if not ok: print("Camera stopped sending frames."); break
        if new is not None:
            frame = new
            S.step(frame)
        if frame is None:
            if (cv2.waitKey(1) & 255) == ord("q"): break
            continue
        vis = frame.copy(); r = S.ext.results
        if r is not None:
            for hand in (r.left_hand_landmarks, r.right_hand_landmarks):
                if hand: S.ext.mp.solutions.drawing_utils.draw_landmarks(vis, hand, S.ext.mp.solutions.holistic.HAND_CONNECTIONS)
        vis = cv2.flip(vis, 1)
        if show_help: vis = help_overlay(vis)
        img, new = render(vis, S.lines(), buttons); rects[:] = new
        cv2.imshow(WIN, img)
        k = cv2.waitKey(1) & 255
        acts, clicks[:] = list(clicks), []
        acts += {32: ["speak"], ord("z"): ["undo"], ord("c"): ["clear"], ord("h"): ["help"], ord("q"): ["quit"]}.get(k, [])
        if ord("1") <= k <= ord("4"): acts.append("w:" + TYPED[k - ord("1")])
        for act in acts:
            if act == "speak": S.finalize()
            elif act == "undo": S.undo()
            elif act == "clear": S.clear()
            elif act == "help": show_help = not show_help
            elif act.startswith("w:"): S.type_word(act[2:])
        if "quit" in acts or cv2.getWindowProperty(WIN, cv2.WND_PROP_VISIBLE) < 1: break
    stream.close(); cv2.destroyAllWindows()

if __name__ == "__main__": main()
