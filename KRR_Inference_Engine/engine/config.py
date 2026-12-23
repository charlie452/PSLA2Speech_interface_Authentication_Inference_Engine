"""Shared settings. IDS order must match the trained model (class index = position in IDS)."""
from pathlib import Path
ROOT = Path(__file__).parent
CLIPS = ROOT / "data" / "clips"          # data/clips/<signer>[_<angle>]/<word>/*.npy   (30 x 144 landmark clips)
MODELS = ROOT / "models"
IDS = ["doctor", "hospital", "patient", "medicine", "pain", "sick", "emergency", "help", "school", "teacher",
       "student", "book", "pen", "exam", "result", "classroom", "i", "you", "today", "what",
       "salam", "thanks", "water", "ok", "goodbye"]
T = 30                                    # frames per clip
URDU = {"doctor": "ڈاکٹر", "hospital": "ہسپتال", "patient": "مریض", "medicine": "دوا", "pain": "درد", "sick": "بیمار",
        "emergency": "ایمرجنسی", "help": "مدد", "school": "اسکول", "teacher": "استاد", "student": "طالب علم", "book": "کتاب",
        "pen": "قلم", "exam": "امتحان", "result": "نتیجہ", "classroom": "کلاس روم", "i": "میں", "you": "آپ", "today": "آج",
        "what": "کیا", "ok": "ٹھیک ہے", "salam": "السلام علیکم", "thanks": "شکریہ", "water": "پانی", "goodbye": "خدا حافظ"}
CAMERA_ONLY = [w for w in IDS if w not in ("salam", "thanks", "water", "goodbye")]     # words the shipped model recognises
