"""KRR engine checks.   python tests\test_krr.py"""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from krr_engine import interpret, best_sentence, healthy

CASES = {   # gloss -> (English, Urdu)
    "i sick": ("I am sick.", "میں بیمار ہوں۔"),
    "i medicine": ("I need medicine.", "مجھے دوا چاہیے۔"),
    "i doctor": ("I need a doctor.", "مجھے ڈاکٹر چاہیے۔"),
    "i pain": ("I am in pain.", "مجھے درد ہے۔"),
    "patient sick": ("The patient is sick.", "مریض بیمار ہے۔"),
    "teacher school": ("The teacher is at school.", "استاد اسکول میں ہے۔"),
    "student classroom": ("The student is in the classroom.", "طالب علم کلاس روم میں ہے۔"),
    "i student": ("I am a student.", "میں طالب علم ہوں۔"),
    "student book": ("The student needs a book.", "طالب علم کو کتاب چاہیے۔"),
    "exam today": ("The exam is today.", "آج امتحان ہے۔"),
    "exam result what": ("What is the exam result?", "امتحان کا نتیجہ کیا ہے؟"),
    "emergency help": ("This is an emergency! I need help.", "یہ ایمرجنسی ہے! مجھے مدد چاہیے۔"),
    "you help": ("Can you help me?", "کیا آپ میری مدد کر سکتے ہیں؟"),
    "doctor hospital": ("The doctor is at the hospital.", "ڈاکٹر ہسپتال میں ہے۔"),
}

class T(unittest.TestCase):
    def test_cases(self):
        for g, (en, ur) in CASES.items():
            r = interpret(g.split()); self.assertEqual((r["en"], r["ur"]), (en, ur), g); self.assertTrue(r["valid"], g)
    def test_order_free(self):
        self.assertEqual(interpret(["sick", "i"])["en"], "I am sick.")
    def test_dropped_subject(self):
        r = interpret(["sick", "medicine"]); self.assertEqual(r["en"], "I am sick. I need medicine."); self.assertTrue(r["frame"].startswith("implicit_i"))
    def test_wrappers(self):
        r = interpret(["salam", "i", "sick", "thanks"]); self.assertEqual(r["en"], "Hello. I am sick. Thank you.")
        self.assertEqual(interpret(["goodbye"])["en"], "Goodbye.")
    def test_today(self):
        self.assertEqual(interpret(["i", "exam", "today"])["en"], "Today, I have an exam.")
    def test_two_sentences(self):
        self.assertEqual(interpret(["i", "sick", "doctor"])["en"], "I am sick. I need a doctor.")
    def test_unused_reported(self):
        r = interpret(["teacher", "what", "school"]); self.assertEqual(r["en"], "What does the teacher say?"); self.assertEqual(r["unused"], ["school"])
    def test_fallback(self):
        r = interpret(["pen", "book", "hospital", "school", "classroom"]); self.assertFalse(r["valid"]); self.assertEqual(r["frame"], "fallback"); self.assertTrue(r["en"].startswith("Pen, book"))
    def test_unknown_and_empty(self):
        r = interpret(["i", "banana", "sick"]); self.assertEqual(r["ignored"], ["banana"]); self.assertEqual(r["en"], "I am sick.")
        self.assertEqual(interpret([])["en"], "")
    def test_too_long(self):
        r = interpret(["i"] * 3 + ["sick"] * 12); self.assertTrue(r["warnings"] == [] or "first" in r["warnings"][0])
    def test_rerank_fixes_weak_guess(self):
        c = [[("pen", .5), ("doctor", .45)], [("hospital", .9)]]
        self.assertEqual(best_sentence(c)["en"], "The doctor is at the hospital.")
        self.assertEqual(best_sentence(c, use_krr=False)["en"], interpret(["pen", "hospital"])["en"])
    def test_single_word_not_replaced(self):
        self.assertEqual(best_sentence([[("help", .5), ("sick", .4)]])["words"], ["help"])
    def test_healthy(self): self.assertTrue(healthy())
    def test_restart(self):
        import krr_engine as k; k._worker.stop(); self.assertEqual(interpret(["i", "sick"])["en"], "I am sick.")

if __name__ == "__main__": unittest.main(verbosity=1)
