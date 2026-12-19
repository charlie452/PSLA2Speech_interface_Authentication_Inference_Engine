from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import (
    ConsentRecord,
    DatasetSample,
    LiveSession,
    RecognitionEvent,
    StageTiming,
    User,
    Utterance,
    VocabularyEntry,
)
from .security.passwords import hash_password

logger = logging.getLogger("psl2speech.seed")

DEMO_PASSWORD = "Demo-Str0ng-Pass!2026"

DEMO_USERS = [
    ("developer@psl2speech.test", "Ayesha Developer", "developer"),
    ("signer@psl2speech.test", "Maria Signer", "signer"),
    ("listener@psl2speech.test", "Hearing Listener", "listener"),
    ("collector@psl2speech.test", "Farwa Collector", "collector"),
    ("expert@psl2speech.test", "Fatima PSL Expert", "expert"),
]

# (sentence_code, glosses, urdu_text, roman_text, english_text, domain, review_status, quick_talk_rank)
# The vocabulary is a starter set for the 50-150 sentence target in the SRS. Entries with
# quick_talk_rank 1..6 are the phrases shown on the Quick Talk strip of the translator home.
DEMO_VOCABULARY = [
    ("GREET_01", ["ASSALAM_O_ALAIKUM"], "السلام علیکم", "Assalam-o-Alaikum", "Assalam-o-Alaikum", "greetings", "verified", 1),
    ("GREET_02", ["THANK_YOU"], "شکریہ", "Shukriya", "Thank You", "greetings", "verified", 2),
    ("GREET_03", ["HOW", "ARE", "YOU"], "آپ کیسے ہیں؟", "Aap kaise hain?", "How are you?", "greetings", "pending", None),
    ("GREET_04", ["MY", "NAME", "IS", "ALI"], "میرا نام علی ہے", "Mera naam Ali hai", "My name is Ali", "greetings", "pending", None),
    ("GREET_05", ["NICE", "TO", "MEET", "YOU"], "آپ سے مل کر بہت خوشی ہوئی!", "Aap se mil kar bohot khushi hui!", "Nice to meet you!", "greetings", "verified", None),
    ("GREET_06", ["GOODBYE"], "خدا حافظ", "Khuda hafiz", "Goodbye", "greetings", "verified", 6),
    ("GREET_07", ["WELCOME"], "خوش آمدید", "Khush aamdeed", "Welcome", "greetings", "pending", None),
    ("GREET_08", ["GOOD", "MORNING"], "صبح بخیر", "Subah bakhair", "Good morning", "greetings", "verified", None),
    ("GREET_09", ["GOOD", "NIGHT"], "شب بخیر", "Shab bakhair", "Good night", "greetings", "pending", None),
    ("GREET_10", ["PLEASE"], "براہ کرم", "Bara-e-karam", "Please", "greetings", "verified", None),
    ("GREET_11", ["SORRY"], "معاف کیجیے", "Maaf kijiye", "Sorry", "greetings", "pending", None),
    ("DIR_01", ["WHERE", "BATHROOM"], "بیت الخلا کہاں ہے؟", "Bait-ul-khala kahan hai?", "Where is the bathroom?", "directions", "verified", None),
    ("DIR_02", ["TURN", "LEFT"], "بائیں طرف مڑیں", "Bayen taraf murein", "Turn left", "directions", "pending", None),
    ("DIR_03", ["TURN", "RIGHT"], "دائیں طرف مڑیں", "Dayen taraf murein", "Turn right", "directions", "pending", None),
    ("DIR_04", ["GO", "STRAIGHT"], "سیدھے آگے جائیں", "Seedhe aage jayein", "Go straight ahead", "directions", "verified", None),
    ("DIR_05", ["STOP", "HERE"], "یہاں رکیں", "Yahan rukein", "Stop here", "directions", "verified", None),
    ("DIR_06", ["WHERE", "HOSPITAL"], "ہسپتال کہاں ہے؟", "Hospital kahan hai?", "Where is the hospital?", "directions", "pending", None),
    ("DIR_07", ["WHERE", "BUS", "STOP"], "بس اسٹاپ کہاں ہے؟", "Bus stop kahan hai?", "Where is the bus stop?", "directions", "pending", None),
    ("EDU_01", ["NEED", "HELP"], "مدد چاہیے؟", "Madad chahiye?", "Need Help?", "education", "verified", 3),
    ("EDU_02", ["I", "UNDERSTAND"], "میں سمجھ گیا ہوں", "Main samajh gaya hoon", "I understand", "education", "verified", None),
    ("EDU_03", ["PLEASE", "REPEAT"], "دوبارہ بتائیں", "Dobara batayein", "Please repeat", "education", "verified", None),
    ("EDU_04", ["SPEAK", "SLOWLY"], "آہستہ بولیں", "Aahista bolein", "Please speak slowly", "education", "pending", None),
    ("EDU_05", ["WATER"], "پانی", "Pani", "Water", "education", "verified", 4),
    ("EDU_06", ["OKAY"], "ٹھیک ہے", "Theek hai", "Okay / All good", "education", "verified", 5),
    ("EDU_07", ["YES"], "جی ہاں", "Jee haan", "Yes", "education", "verified", None),
    ("EDU_08", ["NO"], "نہیں", "Nahi", "No", "education", "verified", None),
    ("MED_01", ["I", "AM", "IN", "PAIN"], "مجھے درد ہے", "Mujhe dard hai", "I am in pain", "medical", "verified", None),
    ("MED_02", ["CALL", "DOCTOR"], "ڈاکٹر کو بلائیں", "Doctor ko bulayein", "Call a doctor", "medical", "pending", None),
    ("MED_03", ["NEED", "MEDICINE"], "مجھے دوا چاہیے", "Mujhe dawa chahiye", "I need medicine", "medical", "pending", None),
    ("MED_04", ["WHERE", "PHARMACY"], "میڈیکل اسٹور کہاں ہے؟", "Medical store kahan hai?", "Where is the pharmacy?", "medical", "pending", None),
    ("GEN_01", ["WAIT", "A", "MOMENT"], "ایک منٹ رکیں", "Ek minute rukein", "Wait a moment", "general", "verified", None),
    ("GEN_02", ["I", "LOVE", "PAKISTAN"], "مجھے پاکستان سے محبت ہے", "Mujhe Pakistan se muhabbat hai", "I love Pakistan", "general", "pending", None),
]


def backfill_vocabulary(db: Session) -> None:
    """Fill the display labels added for the translator home on databases seeded by an older build."""
    existing = {
        row.sentence_code: row
        for row in db.scalars(select(VocabularyEntry)).all()
    }
    if not existing:
        return
    changed = False
    for code, _glosses, _urdu, roman, english, _domain, _review, quick_rank in DEMO_VOCABULARY:
        entry = existing.get(code)
        if entry is None or entry.roman_text is not None:
            continue
        entry.roman_text = roman
        entry.english_text = english
        entry.quick_talk_rank = quick_rank
        changed = True
    if changed:
        db.commit()


def seed_database(db: Session) -> None:
    settings = get_settings()
    if not settings.seed_demo_data:
        return
    if db.scalar(select(User).limit(1)) is not None:
        return

    logger.info("Seeding demo accounts and vocabulary")
    developer_password = settings.seed_developer_password or DEMO_PASSWORD
    demo_password = settings.seed_demo_password or DEMO_PASSWORD
    users: dict[str, User] = {}
    for email, name, role in DEMO_USERS:
        password = developer_password if role == "developer" else demo_password
        user = User(
            email=email,
            full_name=name,
            role=role,
            password_hash=hash_password(password),
            is_active=True,
            is_verified=True,
        )
        db.add(user)
        users[role] = user
    db.flush()

    now = datetime.now(timezone.utc)
    entries: list[VocabularyEntry] = []
    for code, glosses, urdu, roman, english, domain, review, quick_rank in DEMO_VOCABULARY:
        entry = VocabularyEntry(
            sentence_code=code,
            glosses="|".join(glosses),
            urdu_text=urdu,
            roman_text=roman,
            english_text=english,
            quick_talk_rank=quick_rank,
            domain=domain,
            review_status=review,
            created_by=users["collector"].id,
            verified_by=users["expert"].id if review == "verified" else None,
            verified_at=now if review == "verified" else None,
        )
        db.add(entry)
        entries.append(entry)
    db.flush()

    consent = ConsentRecord(
        signer_id=users["signer"].id,
        scope="PSL2Speech demo dataset recording",
        video_allowed=True,
        recorded_by=users["collector"].id,
    )
    db.add(consent)
    db.flush()

    for index, entry in enumerate(entries[:4], start=1):
        db.add(
            DatasetSample(
                sentence_id=entry.id,
                signer_id=users["signer"].id,
                consent_id=consent.id,
                duration_ms=1800 + index * 120,
                landmark_file=f"data/landmarks/demo_{entry.sentence_code.lower()}.json",
                has_video=index % 2 == 0,
                quality_status="accepted",
            )
        )

    session = LiveSession(
        owner_id=users["signer"].id,
        model_version="demo-1.0",
        confidence_threshold=0.70,
        status="stopped",
        started_at=now - timedelta(minutes=12),
        ended_at=now - timedelta(minutes=9),
    )
    db.add(session)
    db.flush()

    demo_events = [
        ("ASSALAM_O_ALAIKUM", 0.94, "accepted", "السلام علیکم", True, 1420.0),
        ("THANK_YOU", 0.88, "accepted", "شکریہ", True, 1180.0),
        ("HOW|ARE|YOU", 0.42, "low_confidence", None, False, 960.0),
    ]
    for glosses, confidence, outcome, urdu, spoken, total_ms in demo_events:
        event = RecognitionEvent(
            live_session_id=session.id,
            gloss_output=glosses,
            confidence=confidence,
            outcome=outcome,
        )
        db.add(event)
        db.flush()
        if urdu:
            db.add(
                Utterance(
                    event_id=event.id,
                    urdu_text=urdu,
                    translation_status="ok",
                    spoken=spoken,
                )
            )
        db.add(StageTiming(event_id=event.id, stage="capture+landmarks", duration_ms=total_ms * 0.4))
        db.add(StageTiming(event_id=event.id, stage="recognition", duration_ms=total_ms * 0.3))
        db.add(StageTiming(event_id=event.id, stage="translation+tts", duration_ms=total_ms * 0.3))

    db.commit()
    logger.info("Demo seed complete")
