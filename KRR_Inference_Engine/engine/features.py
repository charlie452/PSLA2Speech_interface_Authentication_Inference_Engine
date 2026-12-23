"""Camera frame -> 144 numbers (6 pose points + 21 left-hand + 21 right-hand points, x/y/z), centred on the shoulder
midpoint and divided by shoulder width. Segmenter cuts the stream into one 30-frame clip per signed word:
a sign starts when a hand is raised above chest level and ends when both hands are down (or lost) for a moment."""
import numpy as np
from config import T

POSE = [11, 12, 13, 14, 15, 16]           # L shoulder, R shoulder, L elbow, R elbow, L wrist, R wrist
ZERO = np.zeros(144, np.float32)

class Extractor:
    def __init__(self, complexity=1):
        import mediapipe as mp
        self.mp = mp
        self.h = mp.solutions.holistic.Holistic(model_complexity=complexity, smooth_landmarks=True,
                                                min_detection_confidence=0.5, min_tracking_confidence=0.5)
        self.results = None
    def __call__(self, bgr):
        import cv2
        r = self.results = self.h.process(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        if r.pose_landmarks is None: return ZERO.copy()
        hh, ww = bgr.shape[:2]; a = (ww / hh) / (4 / 3); k = np.array([a, 1, a], np.float32)   # same geometry as the 4:3 training videos at any webcam shape
        pose = np.array([[l.x, l.y, l.z] for l in r.pose_landmarks.landmark], np.float32)
        ls, rs = pose[11] * k, pose[12] * k
        w = float(np.linalg.norm((ls - rs)[:2]))
        if w < 1e-4: return ZERO.copy()
        c = (ls + rs) / 2
        norm = lambda a: ((a * k - c) / w).astype(np.float32)
        out = [norm(pose[POSE])]
        for hand in (r.left_hand_landmarks, r.right_hand_landmarks):
            out.append(norm(np.array([[l.x, l.y, l.z] for l in hand.landmark], np.float32)) if hand else np.zeros((21, 3), np.float32))
        return np.concatenate(out).reshape(144)

class Segmenter:
    """push(frame_vector) -> a (30,144) clip when a sign just ended, else None.  .signing tells the UI a sign is in progress."""
    def __init__(self, start=3, end=8, min_len=8, max_len=150, rest_y=1.1):
        self.start, self.end, self.min_len, self.max_len, self.rest_y = start, end, min_len, max_len, rest_y
        self.reset(); self.need_rest = False
    def reset(self):
        self.buf, self.signing, self.run, self.idle = [], False, 0, 0
    def push(self, f):
        P = f.reshape(48, 3)
        ys = [P[i, 1] for i in (6, 27) if np.abs(P[i]).sum() > 0]               # wrist of each detected hand
        act = bool(ys) and min(ys) < self.rest_y
        if self.need_rest:
            if not act: self.need_rest = False
            return None
        if not self.signing:
            self.buf = (self.buf + [f])[-self.start:] if act else []
            self.run = self.run + 1 if act else 0
            if self.run >= self.start: self.signing, self.idle = True, 0
            return None
        self.buf.append(f); self.idle = 0 if act else self.idle + 1
        done = self.idle >= self.end
        if len(self.buf) >= self.max_len: done, self.need_rest = True, True
        if not done: return None
        n = len(self.buf) - (self.idle if self.idle >= self.end else 0)
        clip = np.stack(self.buf[:max(n, 1)]); self.reset()
        if len(clip) < self.min_len: return None
        return clip[np.linspace(0, len(clip) - 1, T).round().astype(int)]
