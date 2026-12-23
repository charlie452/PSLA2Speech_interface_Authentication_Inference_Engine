"""Real-time recognition checks.   python tests\\test_realtime.py"""
import sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np

from live_recognizer import TimedSegmenter


def frame(active, left=True):
    vec = np.zeros(144, np.float32)
    P = vec.reshape(48, 3)
    P[6 if left else 27] = (0.0, 0.5 if active else 1.5, 0.0)
    return vec


class T(unittest.TestCase):
    def test_clip_cut_after_raise_and_release(self):
        seg = TimedSegmenter()
        t, clip = 0.0, None
        for _ in range(5):
            clip = seg.push(frame(True), t)
            t += 0.1
            self.assertIsNone(clip)
        self.assertTrue(seg.signing)
        for _ in range(6):
            clip = seg.push(frame(False), t)
            t += 0.1
            if clip is not None:
                break
        self.assertIsNotNone(clip)
        self.assertEqual(clip.shape, (30, 144))
        self.assertFalse(seg.signing)
        self.assertFalse(seg.need_rest)

    def test_right_hand_and_short_sign_discarded(self):
        seg = TimedSegmenter()
        t, clip = 0.0, None
        for _ in range(5):
            clip = seg.push(frame(True, left=False), t)
            t += 0.1
        self.assertTrue(seg.signing)
        for _ in range(4):
            clip = seg.push(frame(False), t)
            t += 0.1
            if clip is not None:
                break
        self.assertIsNotNone(clip)

        short = TimedSegmenter()
        self.assertIsNone(short.push(frame(True), 0.0))
        short.push(frame(True), 0.1)  # signing starts
        self.assertTrue(short.signing)
        self.assertIsNone(short.push(frame(False), 0.2))
        self.assertIsNone(short.push(frame(False), 0.6))
        self.assertFalse(short.signing)

    def test_max_length_flushes_then_waits_for_rest(self):
        seg = TimedSegmenter()
        t, clip = 0.0, None
        for _ in range(40):
            clip = seg.push(frame(True), t)
            if clip is not None:
                break
            t += 0.2
        self.assertIsNotNone(clip)
        self.assertTrue(seg.need_rest)
        self.assertIsNone(seg.push(frame(True), t + 0.2))
        self.assertTrue(seg.need_rest)
        self.assertIsNone(seg.push(frame(False), t + 0.4))
        self.assertFalse(seg.need_rest)

    def test_low_frame_rate_still_detects_a_short_sign(self):
        seg = TimedSegmenter()
        t, clip = 0.0, None
        for _ in range(3):  # ~4 fps, 0.3s sign
            clip = seg.push(frame(True), t)
            t += 0.25
        self.assertTrue(seg.signing)
        for _ in range(3):
            clip = seg.push(frame(False), t)
            t += 0.25
            if clip is not None:
                break
        self.assertIsNotNone(clip)
        self.assertEqual(clip.shape, (30, 144))


if __name__ == "__main__":
    unittest.main()
