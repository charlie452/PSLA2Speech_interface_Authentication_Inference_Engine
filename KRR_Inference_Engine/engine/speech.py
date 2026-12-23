"""Speak the sentence, in Urdu by default. Runs in a background thread so the camera never freezes.
Urdu voice, first that works:  cache (.tts_cache) -> edge-tts (Microsoft neural ur-PK voice, needs internet)
                               -> gTTS (Google, needs internet) -> an Urdu voice installed in Windows.
If no Urdu voice is possible it says so in the console and speaks the English sentence instead.
Test it alone:   python speech.py ur "مجھے دوا چاہیے۔"      python speech.py en "I need medicine."
"""
import asyncio, hashlib, sys, threading
from pathlib import Path

CACHE = Path(__file__).parent / ".tts_cache"
VOICE = {"ur": "ur-PK-AsadNeural", "en": "en-US-AriaNeural"}
_lock, _said = threading.Lock(), set()

def _once(msg):
    if msg not in _said: _said.add(msg); print(msg, flush=True)

def _with_timeout(fn, secs):
    out = {}
    def run():
        try: out["v"] = fn()
        except BaseException as e: out["e"] = e
    t = threading.Thread(target=run, daemon=True); t.start(); t.join(secs)
    if t.is_alive(): raise TimeoutError(f"no answer after {secs:.0f}s")
    if "e" in out: raise out["e"]
    return out.get("v")

def _edge(text, lang, path):
    import edge_tts
    asyncio.run(edge_tts.Communicate(text, VOICE[lang]).save(str(path)))

def _gtts(text, lang, path):
    from gtts import gTTS
    gTTS(text=text, lang=lang).save(str(path))

def _play_file(path):
    if sys.platform == "win32":
        import ctypes
        mci = ctypes.windll.winmm.mciSendStringW
        mci("close psl_tts", None, 0, 0)
        if mci(f'open "{path}" type mpegvideo alias psl_tts', None, 0, 0): raise OSError("Windows could not open the audio file")
        mci("play psl_tts wait", None, 0, 0); mci("close psl_tts", None, 0, 0)
    else:
        import shutil, subprocess
        for cmd in (["afplay"], ["mpg123", "-q"], ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet"]):
            if shutil.which(cmd[0]): subprocess.run(cmd + [str(path)], check=False); return
        raise OSError("no audio player found")

def _sapi(text, lang):
    """voice installed in Windows (offline). Urdu only if an Urdu voice exists."""
    import pyttsx3
    e = pyttsx3.init()
    if lang == "ur":
        for v in e.getProperty("voices"):
            blob = f"{v.name} {v.id} {getattr(v, 'languages', '')}".lower()
            if "urdu" in blob or "ur-pk" in blob or "ur_pk" in blob: e.setProperty("voice", v.id); break
        else: raise RuntimeError("no Urdu voice installed in Windows")
    e.say(text); e.runAndWait()

def _speak_one(text, lang):
    """True if spoken"""
    if not text: return False
    CACHE.mkdir(exist_ok=True)
    mp3 = CACHE / (hashlib.sha1(f"{lang}|{text}".encode("utf8")).hexdigest()[:20] + ".mp3")
    if not mp3.exists():
        for name, fn in (("edge-tts", _edge), ("gTTS", _gtts)):
            try: _with_timeout(lambda: fn(text, lang, mp3), 12); break
            except ImportError: _once(f"[voice] {name} is not installed (pip install edge-tts gTTS)")
            except Exception as e: _once(f"[voice] {name} failed: {e}"); mp3.unlink(missing_ok=True)
    if mp3.exists():
        try: _play_file(mp3); return True
        except Exception as e: _once(f"[voice] could not play audio: {e}"); mp3.unlink(missing_ok=True)
    try: _sapi(text, lang); return True
    except Exception as e: _once(f"[voice] Windows voice ({lang}) unavailable: {e}")
    return False

def speak(result, mode="ur"):
    """result: dict with 'en' and 'ur'.  mode: ur | en | both | off"""
    if mode == "off" or not result: return
    def run():
        with _lock:
            if mode in ("ur", "both") and result.get("ur"):
                ok = _speak_one(result["ur"], "ur")
                if not ok and mode == "ur":
                    _once("[voice] Urdu voice not available - speaking English instead. Connect to the internet once (edge-tts/gTTS) and the sentence is cached for next time.")
                    _speak_one(result.get("en"), "en")
            if mode == "en" or (mode == "both" and result.get("en")): _speak_one(result.get("en"), "en")
    threading.Thread(target=run, daemon=True).start()

if __name__ == "__main__":
    lang, text = (sys.argv[1], " ".join(sys.argv[2:])) if len(sys.argv) > 2 else ("ur", "مجھے دوا چاہیے۔")
    print("speaking", lang, text); print("ok" if _speak_one(text, lang) else "FAILED - see [voice] messages above")
