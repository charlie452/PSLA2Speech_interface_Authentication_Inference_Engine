"""Draw Urdu correctly with Pillow (used by the OpenCV window).
Best:      Noto Nastaliq Urdu (the normal Urdu handwriting style) through Pillow's Raqm/HarfBuzz layout, if this Pillow has it.
Otherwise: Amiri with arabic_reshaper + python-bidi - needs nothing but the glyphs, so it works on any Pillow.
Windows fonts such as Tahoma/Arial lack some Urdu letter forms (heh, ye-barree...), which is what broke the old display."""
import functools
from pathlib import Path
from PIL import ImageFont, features

FONTS = Path(__file__).parent / "fonts"
BASIC = getattr(getattr(ImageFont, "Layout", None), "BASIC", getattr(ImageFont, "LAYOUT_BASIC", 0))
RAQM = getattr(getattr(ImageFont, "Layout", None), "RAQM", getattr(ImageFont, "LAYOUT_RAQM", 1))
try:
    import arabic_reshaper
    from bidi.algorithm import get_display
    _visual = lambda t: get_display(arabic_reshaper.reshape(t))
except ImportError:
    _visual = lambda t: t

def _raqm_ok():
    try: return bool(features.check("raqm") and features.check("fribidi"))      # right-to-left needs FriBiDi
    except Exception: return False

@functools.lru_cache(maxsize=None)
def _load(size):
    if _raqm_ok():
        try:
            f = ImageFont.truetype(str(FONTS / "NotoNastaliqUrdu.ttf"), size, layout_engine=RAQM)
            f.getbbox("مجھے", direction="rtl", language="ur")                    # self-test, falls through if it fails
            return f, "nastaliq"
        except Exception: pass
    try: return ImageFont.truetype(str(FONTS / "Amiri-Regular.ttf"), size, layout_engine=BASIC), "naskh"
    except OSError: return ImageFont.load_default(), "default"

def mode():
    return _load(20)[1]

def _prep(text, m):
    return (text, dict(direction="rtl", language="ur")) if m == "nastaliq" else (_visual(text), {})

def _box(text, size):
    f, m = _load(size); t, kw = _prep(text, m)
    return f, t, kw, f.getbbox(t, **kw)

def fit_size(text, size, max_w):
    """largest size <= size whose rendered width fits max_w"""
    while size > 14:
        b = _box(text, size)[3]
        if b[2] - b[0] <= max_w: break
        size -= 2
    return size

def height(text, size):
    if not text: return 0
    b = _box(text, size)[3]; return b[3] - b[1]

def draw_urdu(draw, text, right, top, size, fill):
    """right-align `text` so its ink ends at x=right and starts at y=top; returns the height used"""
    if not text: return 0
    f, t, kw, (l, t0, r, b) = _box(text, size)
    draw.text((right - r, top - t0), t, font=f, fill=fill, **kw)
    return b - t0
