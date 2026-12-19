import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { ApiError, API_BASE, api, getAccessToken } from "../lib/api.js";
import { cx } from "../lib/format.js";
import { ROLE_LABELS } from "../lib/permissions.js";
import {
  buildSpeechPlan,
  neuralSpeechLikelyAvailable,
  playNeuralSpeech,
  speechSupported,
  stopSpeechPlayback,
} from "../lib/speech.js";
import { ART } from "./artwork.js";
import "./home.css";
import "./home-extra.css";

/* --------------------------------------------------------------------------
   Figma "PSL2Speech Website" translator home, re-implemented in React and
   wired to the backend public vocabulary endpoint + live-session API.
   -------------------------------------------------------------------------- */

const TILE_COLORS = ["#f7df9b", "#f4c4d1", "#f7c5a4", "#c4e0e9", "#f6c0a8", "#f0c6d5"];
const DICT_NEUTRAL = "#f6ead0";
const LIGHT_FILTER = "brightness(1.14) contrast(1.06) saturate(1.06)";
const FLIP_TRANSFORM = "scaleX(-1)";

const NAV_BTN_CLASS =
  "relative before:pointer-events-none before:absolute before:inset-[4px] before:rounded-[inherit] before:border before:border-dashed before:border-current/45 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#77543c]/30 px-3 font-ui text-sm font-semibold shadow-[0_2px_0_#59392325] transition hover:-translate-y-0.5 hover:brightness-105 active:translate-y-px whitespace-nowrap xl:px-4";

const NAV_ITEMS = [
  { key: "live", panel: null, icon: "navLive", color: "rgb(243, 180, 196)" },
  { key: "dictionary", panel: "dictionary", icon: "navDictionary", color: "rgb(244, 214, 138)" },
  { key: "chat", panel: "chat", icon: "navChat", color: "rgb(200, 221, 176)" },
  { key: "stories", panel: "stories", icon: "navStories", color: "rgb(245, 195, 164)" },
];

/* Built-in fallback phrases: used while the API responds and when it is offline. */
const FALLBACK_QUICK = [
  {
    id: "fb-quick-1",
    sentence_code: "GREET_01",
    glosses: "ASSALAM_O_ALAIKUM",
    urdu_text: "السلام علیکم",
    roman_text: "Assalam-o-Alaikum",
    english_text: "Assalam-o-Alaikum",
    quick_talk_rank: 1,
    domain: "greetings",
  },
  {
    id: "fb-quick-2",
    sentence_code: "GREET_02",
    glosses: "THANK_YOU",
    urdu_text: "شکریہ",
    roman_text: "Shukriya",
    english_text: "Thank You",
    quick_talk_rank: 2,
    domain: "greetings",
  },
  {
    id: "fb-quick-3",
    sentence_code: "EDU_01",
    glosses: "NEED|HELP",
    urdu_text: "مدد چاہیے؟",
    roman_text: "Madad chahiye?",
    english_text: "Need Help?",
    quick_talk_rank: 3,
    domain: "education",
  },
  {
    id: "fb-quick-4",
    sentence_code: "EDU_05",
    glosses: "WATER",
    urdu_text: "پانی",
    roman_text: "Pani",
    english_text: "Water",
    quick_talk_rank: 4,
    domain: "education",
  },
  {
    id: "fb-quick-5",
    sentence_code: "EDU_06",
    glosses: "OKAY",
    urdu_text: "ٹھیک ہے",
    roman_text: "Theek hai",
    english_text: "Okay / All good",
    quick_talk_rank: 5,
    domain: "education",
  },
  {
    id: "fb-quick-6",
    sentence_code: "GREET_06",
    glosses: "GOODBYE",
    urdu_text: "خدا حافظ",
    roman_text: "Khuda hafiz",
    english_text: "Goodbye",
    quick_talk_rank: 6,
    domain: "greetings",
  },
];

const FALLBACK_HERO = {
  id: "fb-hero",
  sentence_code: "GREET_05",
  glosses: "NICE|TO|MEET|YOU",
  urdu_text: "آپ سے مل کر بہت خوشی ہوئی!",
  roman_text: "Aap se mil kar bohot khushi hui!",
  english_text: "Nice to meet you!",
  quick_talk_rank: null,
  domain: "greetings",
};

const FALLBACK_ALL = [...FALLBACK_QUICK, FALLBACK_HERO];

const STORIES = [
  {
    key: "salaam",
    art: "hand0",
    phraseCode: "GREET_01",
    title: "Salaam — the first word",
    titleUr: "سلام — پہلا لفظ",
    body: "In Pakistan, a warm salaam is how most conversations begin. Whether you meet a neighbour or walk into a classroom, Assalam-o-Alaikum opens the door with respect.",
    bodyUr:
      "پاکستان میں بیشتر گفتگو کا آغاز ایک گرم سلام سے ہوتا ہے۔ پڑوسی سے ملنا ہو یا کلاس روم میں داخل ہونا، السلام علیکم احترام سے دروازہ کھولتا ہے۔",
  },
  {
    key: "water",
    art: "hand3",
    phraseCode: "EDU_05",
    title: "Water is hospitality",
    titleUr: "پانی مہمان نوازی ہے",
    body: "Offering cool water to a guest is a simple, everyday act of care in homes across Pakistan. One small sign can ask for it or offer it.",
    bodyUr:
      "پاکستان کے گھروں میں مہمان کو ٹھنڈا پانی پیش کرنا دیکھ بھال کا ایک سادہ اور روزمرہ عمل ہے۔ ایک چھوٹا سا اشارہ اسے مانگ بھی سکتا ہے اور پیش بھی کر سکتا ہے۔",
  },
  {
    key: "voice",
    art: "hand5",
    phraseCode: "GREET_05",
    title: "A voice for every story",
    titleUr: "ہر کہانی کے لیے ایک آواز",
    body: "From village courtyards to city bazaars, stories travel through hands, faces and gestures. Tools that turn Pakistani Sign Language into Urdu text and speech help those stories reach everyone.",
    bodyUr:
      "گاؤں کے صحنوں سے شہر کے بازاروں تک کہانیاں ہاتھوں، چہروں اور اشاروں کے ذریعے سفر کرتی ہیں۔ ایسے اوزار جو پاکستانی اشاروں کی زبان کو اردو متن اور آواز میں بدلیں، ان کہانیوں کو سب تک پہنچاتے ہیں۔",
  },
];

const T = {
  en: {
    nav: { live: "Live Translator", dictionary: "Sign Dictionary", chat: "Two-Way Chat", stories: "Cultural Stories" },
    camera: { mirror: "Mirror", lighting: "Lighting", slow: "Slow Motion", upload: "Upload Video" },
    badge: { demo: "DEMO PREVIEW", uploaded: "UPLOADED VIDEO · LOCAL", removeUpload: "Use demo image" },
    playAria: "Play speech",
    speakAloud: "Speak Aloud",
    voiceLabel: "Voice:",
    voices: { women: "Women's", men: "Men's" },
    copy: "Copy Text",
    save: "Save Speech",
    footer: "Interactive demo · Phrase playback uses your browser. Automatic sign recognition is not available.",
    dialog: {
      titles: { dictionary: "Sign Dictionary", chat: "Two-Way Chat", stories: "Cultural Stories" },
      subtitles: { dictionary: "اشاروں کی ڈکشنری", chat: "دو طرفہ گفتگو", stories: "ثقافتی کہانیاں" },
      close: "Close dialog",
      search: "Search sample phrases",
      searchPlaceholder: "Type a word or phrase…",
      noResults: "No verified phrases match your search yet.",
      dictionaryNote: "Verified sentences from the PSL2Speech vocabulary. Choose one to show it on the translator card.",
      chatIntro:
        "Choose a phrase for the signer, or type a reply as the hearing listener. Matching phrases are answered with a suggested sign.",
      chatLogAria: "Two-way chat transcript",
      chatSigner: "Signer",
      chatListener: "Listener",
      chatSeed: "Assalam-o-Alaikum! Type a reply below, or choose a phrase for the signer.",
      chatQuickLabel: "Signer quick phrases",
      chatInput: "Reply as the hearing listener",
      chatInputPlaceholder: "Type a reply, e.g. Thank you or Water",
      chatSend: "Send",
      chatHint: "Try typing “Thank you”, “Water” or “Need help” to see a suggested sign reply.",
      chatNoMatch: "Reply sent. No matching demo phrase to sign back yet.",
      chatAutoNote: "Suggested sign reply",
      storyPlay: "Say this phrase",
      storiesNote: "Short cultural notes for this interactive demo.",
    },
    status: {
      selected: "Selected",
      copied: "Copied to clipboard.",
      copyFailed: "Couldn't copy automatically — please select and copy the text manually.",
      saved: "Speech saved as a text file.",
      preparing: "Preparing natural Urdu speech…",
      speaking: "Speaking in Urdu…",
      speakingRoman: "Natural Urdu voice unavailable — using your browser voice with the Roman text…",
      spoken: "Finished speaking.",
      spokenRoman: "Finished speaking with the browser fallback voice.",
      speechUnsupported: "Speech playback is not supported in this browser.",
      voiceUnavailable:
        "No audible speech was produced. Install an Urdu voice in Windows settings (Settings → Time & language → Language & region → Urdu → Speech), then reload.",
      mirrorOn: "Mirror preview is on.",
      mirrorOff: "Mirror preview is off.",
      lightOn: "Lighting boost is on.",
      lightOff: "Lighting boost is off.",
      slowOn: "Slow motion is on.",
      slowOff: "Slow motion is off.",
      videoLoaded: "Video loaded locally — it never leaves your device.",
      videoOnly: "Please choose a video file.",
      videoTooBig: "That video is larger than 200 MB. Try a shorter clip.",
      videoCleared: "Back to the demo preview.",
    },
    conn: {
      guest: "Browsing as a guest · Verified phrases load from the public PSL2Speech dictionary.",
      signIn: "Sign in",
      createAccount: "Create account",
      openWorkspace: "Open workspace",
      signedIn: "Connected as",
      recorded: "{n} demo phrase(s) recorded in this session",
      saving: "Saving…",
      recordError: "This phrase could not be saved to a session:",
      viewer: "Signed in as",
      viewerNote: "Your role reviews sessions in the workspace.",
      offlineNote: "The PSL2Speech API could not be reached, so built-in demo phrases are being shown.",
      sessionNote: "Each phrase you choose is saved as a demo recognition event (model translator-home-demo).",
    },
    storiesTitlePlay: "Say this phrase",
  },
  ur: {
    nav: { live: "لائیو مترجم", dictionary: "اشاروں کی ڈکشنری", chat: "دو طرفہ گفتگو", stories: "ثقافتی کہانیاں" },
    camera: { mirror: "آئینہ", lighting: "روشنی", slow: "دھیمی رفتار", upload: "ویڈیو اپلوڈ" },
    badge: { demo: "ڈیمو پیش نظارہ", uploaded: "اپلوڈ ویڈیو · لوکل", removeUpload: "ڈیمو تصویر دکھائیں" },
    playAria: "تقریر چلائیں",
    speakAloud: "آواز میں سنیں",
    voiceLabel: "آواز:",
    voices: { women: "خواتین", men: "مرد" },
    copy: "متن کاپی کریں",
    save: "تقریر محفوظ کریں",
    footer: "تفاعلی ڈیمو · جملے کی آواز آپ کے براؤزر سے نکلتی ہے۔ خودکار اشارہ شناخت دستیاب نہیں ہے۔",
    dialog: {
      titles: { dictionary: "اشاروں کی ڈکشنری", chat: "دو طرفہ گفتگو", stories: "ثقافتی کہانیاں" },
      subtitles: { dictionary: "Sign Dictionary", chat: "Two-Way Chat", stories: "Cultural Stories" },
      close: "ڈائیلاگ بند کریں",
      search: "نمونہ جملے تلاش کریں",
      searchPlaceholder: "کوئی لفظ یا جملہ لکھیں…",
      noResults: "آپ کی تلاش سے ملتے کوئی تصدیق شدہ جملے نہیں ملے۔",
      dictionaryNote: "PSL2Speech ذخیرہ الفاظ کے تصدیق شدہ جملے۔ کسی کو منتخب کریں تاکہ وہ مترجم کارڈ پر آ جائے۔",
      chatIntro:
        "اشارہ کرنے والے کے لیے کوئی جملہ چنیں، یا سامع کی حیثیت سے جواب لکھیں۔ ملتے جملوں کا جواب تجویز کردہ اشارے سے دیا جائے گا۔",
      chatLogAria: "دو طرفہ گفتگو کا متن",
      chatSigner: "اشارہ کرنے والا",
      chatListener: "سامع",
      chatSeed: "السلام علیکم! نیچے جواب لکھیں، یا اشارہ کرنے والے کے لیے کوئی جملہ چنیں۔",
      chatQuickLabel: "اشارہ کرنے والے کے فوری جملے",
      chatInput: "سامع کی حیثیت سے جواب",
      chatInputPlaceholder: "جواب لکھیں، مثلاً Thank you یا Water",
      chatSend: "بھیجیں",
      chatHint: "«Thank you»، «Water» یا «Need help» لکھ کر دیکھیں تاکہ تجویز کردہ اشارے کا جواب ملے۔",
      chatNoMatch: "جواب بھیج دیا گیا۔ جواب میں اشارہ کرنے کے لیے کوئی ملتا ڈیمو جملہ نہیں۔",
      chatAutoNote: "تجویز کردہ اشارے کا جواب",
      storyPlay: "یہ جملہ بولیں",
      storiesNote: "اس تفاعلی ڈیمو کے لیے مختصر ثقافتی نوٹس۔",
    },
    status: {
      selected: "منتخب:",
      copied: "متن کلپ بورڈ پر کاپی ہو گیا۔",
      copyFailed: "خودکار کاپی نہیں ہو سکی — براہ کرم متن منتخب کر کے کاپی کریں۔",
      saved: "تقریر متن کی فائل میں محفوظ ہو گئی۔",
      preparing: "قدرتی اردو آواز تیار ہو رہی ہے…",
      speaking: "اردو جملہ بلند آواز میں پڑھا جا رہا ہے…",
      speakingRoman: "قدرتی اردو آواز دستیاب نہیں — براؤزر کی آواز میں رومن متن پڑھا جا رہا ہے…",
      spoken: "تقریر مکمل ہوئی۔",
      spokenRoman: "براؤزر کی متبادل آواز میں تقریر مکمل ہوئی۔",
      speechUnsupported: "اس براؤزر میں آواز کی سہولت دستیاب نہیں۔",
      voiceUnavailable:
        "کوئی آواز سنائی نہیں دی۔ ونڈوز کی آواز کی ترتیبات میں اردو آواز انسٹال کریں (Settings → Time & language → Language & region → Urdu → Speech) اور صفحہ دوبارہ کھولیں۔",
      mirrorOn: "آئینہ پیش نظارہ آن ہے۔",
      mirrorOff: "آئینہ پیش نظارہ آف ہے۔",
      lightOn: "روشنی میں اضافہ آن ہے۔",
      lightOff: "روشنی میں اضافہ آف ہے۔",
      slowOn: "دھیمی رفتار آن ہے۔",
      slowOff: "دھیمی رفتار آف ہے۔",
      videoLoaded: "ویڈیو لوکل طور پر لوڈ ہو گئی — یہ آپ کے ڈیوائس سے باہر نہیں جاتی۔",
      videoOnly: "براہ کرم ویڈیو فائل منتخب کریں۔",
      videoTooBig: "یہ ویڈیو 200 ایم بی سے بڑی ہے۔ چھوٹی کلپ آزمائیں۔",
      videoCleared: "ڈیمو پیش نظارے پر واپس۔",
    },
    conn: {
      guest: "بطور مہمان · تصدیق شدہ جملے عوامی PSL2Speech ڈکشنری سے لوڈ ہوتے ہیں۔",
      signIn: "سائن اِن",
      createAccount: "اکاؤنٹ بنائیں",
      openWorkspace: "ورک اسپیس کھولیں",
      signedIn: "منسلک بطور",
      recorded: "اس سیشن میں {n} ڈیمو جملے محفوظ ہوئے",
      saving: "محفوظ ہو رہا ہے…",
      recordError: "یہ جملہ سیشن میں محفوظ نہیں ہو سکا:",
      viewer: "سائن اِن بطور",
      viewerNote: "آپ کا رول ورک اسپیس میں سیشنز کا جائزہ لے سکتا ہے۔",
      offlineNote: "PSL2Speech API سے رابطہ نہیں ہو سکا، اس لیے بلٹ اِن ڈیمو جملے دکھائے جا رہے ہیں۔",
      sessionNote: "آپ کا چنا ہوا ہر جملہ ڈیمو شناختی ایونٹ کے طور پر محفوظ ہوتا ہے (ماڈل translator-home-demo)۔",
    },
    storiesTitlePlay: "یہ جملہ بولیں",
  },
};

function normaliseLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function labelOf(phrase) {
  return phrase?.english_text || phrase?.roman_text || phrase?.glosses || phrase?.sentence_code || "";
}

/* Renders one of the raw SVGs extracted from the Figma export.
   display:contents lets the <svg> take the place of the wrapper in layout. */
function Art({ name }) {
  return <span style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: ART[name] || "" }} />;
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path (e.g. insecure context or denied permission)
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export default function HomePage() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const canRecord = Boolean(user) && can("session:start");
  const roleLabel = user ? ROLE_LABELS[user.role] || user.role : "";

  const [lang, setLang] = useState("en");
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState(null); // "dictionary" | "chat" | "stories" | null
  const [search, setSearch] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [chatLog, setChatLog] = useState(null);

  const [apiPhrases, setApiPhrases] = useState(null);
  const [source, setSource] = useState("loading"); // "loading" | "api" | "offline"
  const [active, setActive] = useState(null);
  const [status, setStatus] = useState("");

  const [speakAloud, setSpeakAloud] = useState(true);
  const [voice, setVoice] = useState("women");
  const [playing, setPlaying] = useState(false);

  const [mirror, setMirror] = useState(false);
  const [lighting, setLighting] = useState(false);
  const [slowMotion, setSlowMotion] = useState(false);
  const [upload, setUpload] = useState(null);

  const [recorded, setRecorded] = useState(0);
  const [connState, setConnState] = useState("idle"); // "idle" | "saving" | "connected" | "error"
  const [connError, setConnError] = useState("");

  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const uploadUrlRef = useRef(null);
  const speakTimerRef = useRef(null);
  const speakTokenRef = useRef(0);
  const chatIdRef = useRef(0);
  const sessionIdRef = useRef(null);
  const sessionPromiseRef = useRef(null);
  const ownerRef = useRef(null);

  const t = T[lang];

  /* ---------------- vocabulary from the public API ---------------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rows = await api("/public/vocabulary", { withAuth: false });
        if (!alive) return;
        if (Array.isArray(rows)) {
          setApiPhrases(rows);
          setSource("api");
        } else {
          setSource("offline");
        }
      } catch {
        if (alive) setSource("offline");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const { quickPhrases, dictionaryPhrases, heroPhrase, byCode } = useMemo(() => {
    const rows = Array.isArray(apiPhrases) ? apiPhrases : [];
    const quick = Array.from({ length: 6 }, (_, index) => {
      const rank = index + 1;
      return (
        rows.find((row) => Number(row.quick_talk_rank) === rank) ||
        FALLBACK_QUICK.find((row) => row.quick_talk_rank === rank) ||
        FALLBACK_QUICK[index]
      );
    });
    const quickIds = new Set(quick.map((row) => row.id));
    const rest = rows
      .filter((row) => !quickIds.has(row.id))
      .slice()
      .sort((a, b) => labelOf(a).localeCompare(labelOf(b)));
    const pool = rows.length > 0 ? [...rows, ...FALLBACK_QUICK, FALLBACK_HERO] : FALLBACK_ALL;
    const dictionary = [...quick, ...rest];
    const hero =
      rows.find((row) => row.sentence_code === "GREET_05") ||
      rest[0] ||
      rows[0] ||
      FALLBACK_HERO;
    const codes = new Map();
    for (const row of pool) {
      if (row.sentence_code && !codes.has(row.sentence_code)) codes.set(row.sentence_code, row);
    }
    return { quickPhrases: quick, dictionaryPhrases: dictionary, heroPhrase: hero, byCode: codes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiPhrases]);

  const current = active || heroPhrase;

  /* ---------------- speech synthesis ---------------- */
  const stopSpeech = () => {
    speakTokenRef.current += 1;
    if (speakTimerRef.current) {
      clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    stopSpeechPlayback();
    setPlaying(false);
  };

  const speakWithBrowserVoice = (phrase, { rate, token, statusCopy }) => {
    if (!speechSupported()) {
      setPlaying(false);
      setStatus(statusCopy.speechUnsupported);
      return false;
    }
    const synth = window.speechSynthesis;
    try {
      synth.cancel();
    } catch {
      // ignore cancel errors on engines that are not speaking
    }

    const plan = buildSpeechPlan({
      text: phrase.urdu_text,
      fallbackText: phrase.roman_text || phrase.english_text || "",
      gender: voice,
    });
    if (!plan.text || plan.unavailable) {
      setPlaying(false);
      setStatus(statusCopy.voiceUnavailable);
      return false;
    }

    const utterance = new window.SpeechSynthesisUtterance(plan.text);
    utterance.lang = plan.lang;
    utterance.rate = rate;
    utterance.pitch = voice === "men" ? 0.78 : 1.15;
    if (plan.voice) utterance.voice = plan.voice;

    const finish = () => {
      if (speakTokenRef.current !== token) return;
      if (speakTimerRef.current) {
        clearTimeout(speakTimerRef.current);
        speakTimerRef.current = null;
      }
      setPlaying(false);
    };
    let startedAt = 0;
    utterance.onstart = () => {
      startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    };
    utterance.onend = () => {
      if (speakTokenRef.current !== token) return;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const audibleMs = startedAt ? now - startedAt : 0;
      finish();
      // Some engines fire start+end immediately (silence) when the requested
      // language has no usable voice. Treat that as a failure, not success.
      if (startedAt && audibleMs > 0 && audibleMs < 120) {
        setStatus(statusCopy.voiceUnavailable);
      } else {
        setStatus(plan.usedFallback ? statusCopy.spokenRoman : statusCopy.spoken);
      }
    };
    utterance.onerror = (event) => {
      if (speakTokenRef.current !== token) return;
      finish();
      if (event?.error === "canceled" || event?.error === "interrupted") return;
      setStatus(statusCopy.voiceUnavailable);
    };
    setPlaying(true);
    setStatus(plan.usedFallback ? statusCopy.speakingRoman : statusCopy.speaking);
    // Safety net for browsers where onend never fires.
    speakTimerRef.current = setTimeout(finish, Math.min(12000, 1700 + plan.text.length * 110));
    try {
      synth.speak(utterance);
    } catch {
      finish();
      setStatus(statusCopy.speechUnsupported);
      return false;
    }
    return true;
  };

  const speak = async (phrase, { rate } = {}) => {
    if (!phrase?.urdu_text) return false;
    const token = (speakTokenRef.current += 1);
    if (speakTimerRef.current) {
      clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    stopSpeechPlayback();
    const statusCopy = T[lang].status;
    const numericRate = rate || (slowMotion ? 0.78 : 0.92);
    setPlaying(true);

    if (neuralSpeechLikelyAvailable()) {
      setStatus(statusCopy.preparing);
      let neuralStarted = false;
      const result = await playNeuralSpeech({
        text: phrase.urdu_text,
        voice,
        rate: numericRate,
        onStart: () => {
          if (speakTokenRef.current !== token) return;
          neuralStarted = true;
          setPlaying(true);
          setStatus(statusCopy.speaking);
        },
        onEnd: () => {
          if (speakTokenRef.current !== token) return;
          setPlaying(false);
          setStatus(statusCopy.spoken);
        },
        onError: () => {
          if (speakTokenRef.current !== token) return;
          if (neuralStarted) {
            setPlaying(false);
            setStatus(statusCopy.voiceUnavailable);
          }
        },
      });
      if (speakTokenRef.current !== token || result.status === "cancelled") return false;
      if (result.status === "started") return true;
      // Neural voice unavailable or failed before playback: use the browser voice below.
    }
    return speakWithBrowserVoice(phrase, { rate: numericRate, token, statusCopy });
  };

  /* ---------------- live-session recording for signed-in roles ---------------- */
  const ensureSession = () => {
    if (sessionIdRef.current) return Promise.resolve(sessionIdRef.current);
    if (!sessionPromiseRef.current) {
      sessionPromiseRef.current = (async () => {
        try {
          const created = await api("/live-sessions", {
            method: "POST",
            body: { model_version: "translator-home-demo", confidence_threshold: 0.7 },
          });
          sessionIdRef.current = created.id;
          ownerRef.current = user.id;
          return created.id;
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            // A previous home-demo session for this account is still open: reuse it.
            const rows = await api("/live-sessions?status=running&limit=20");
            const mine = Array.isArray(rows) ? rows.find((row) => row.owner_id === user.id) : null;
            if (mine) {
              sessionIdRef.current = mine.id;
              ownerRef.current = user.id;
              return mine.id;
            }
          }
          throw err;
        }
      })().finally(() => {
        sessionPromiseRef.current = null;
      });
    }
    return sessionPromiseRef.current;
  };

  const recordPhrase = async (phrase, spoken, startedAt) => {
    if (!canRecord || !user) return;
    const actorId = user.id;
    setConnState("saving");
    setConnError("");
    try {
      const sessionId = await ensureSession();
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const elapsed = Math.max(1, Math.round((now - startedAt) * 10) / 10);
      await api(`/live-sessions/${sessionId}/events`, {
        method: "POST",
        body: {
          gloss_output: phrase.glosses,
          confidence: 0.95,
          outcome: "accepted",
          urdu_text: phrase.urdu_text,
          spoken: Boolean(spoken),
          timings: { home_selection: Math.min(elapsed, 9999) },
        },
      });
      if (ownerRef.current === actorId) {
        setRecorded((count) => count + 1);
        setConnState("connected");
      }
    } catch (err) {
      if (ownerRef.current === null || ownerRef.current === actorId) {
        setConnState("error");
        setConnError(err?.message || "Request failed");
      }
    }
  };

  /* ---------------- phrase selection ---------------- */
  const choosePhrase = async (phrase, { speakNow = speakAloud, closePanel = true } = {}) => {
    if (!phrase) return;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    setActive(phrase);
    setStatus(`${t.status.selected}: ${labelOf(phrase)}`);
    if (closePanel) setPanel(null);
    const didSpeak = speakNow ? await speak(phrase) : false;
    if (canRecord) recordPhrase(phrase, didSpeak, startedAt);
  };

  const handlePlay = async () => {
    if (!current) return;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const didSpeak = await speak(current);
    if (canRecord) recordPhrase(current, didSpeak, startedAt);
  };

  /* ---------------- copy / save ---------------- */
  const handleCopy = async () => {
    if (!current) return;
    const payload = [current.urdu_text, current.roman_text, current.english_text].filter(Boolean).join("\n");
    const ok = await copyToClipboard(payload);
    setStatus(ok ? t.status.copied : t.status.copyFailed);
  };

  const handleSave = () => {
    if (!current) return;
    const lines = [
      current.urdu_text,
      current.roman_text,
      current.english_text && current.english_text !== current.roman_text ? current.english_text : null,
      "",
      `— PSL2Speech · ${current.sentence_code}`,
    ].filter((line) => line !== null && line !== undefined);
    try {
      const blob = new Blob([`${lines.join("\n")}\n`], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `psl2speech-${String(current.sentence_code || "phrase").toLowerCase()}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setStatus(t.status.saved);
    } catch {
      setStatus(t.status.copyFailed);
    }
  };

  /* ---------------- camera preview controls ---------------- */
  const toggleMirror = () => {
    setMirror((value) => {
      setStatus(!value ? t.status.mirrorOn : t.status.mirrorOff);
      return !value;
    });
  };

  const toggleLighting = () => {
    setLighting((value) => {
      setStatus(!value ? t.status.lightOn : t.status.lightOff);
      return !value;
    });
  };

  const toggleSlowMotion = () => {
    setSlowMotion((value) => {
      setStatus(!value ? t.status.slowOn : t.status.slowOff);
      return !value;
    });
  };

  const clearUpload = () => {
    if (uploadUrlRef.current) URL.revokeObjectURL(uploadUrlRef.current);
    uploadUrlRef.current = null;
    setUpload(null);
    setStatus(t.status.videoCleared);
  };

  const handlePickVideo = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type && !file.type.startsWith("video/")) {
      setStatus(t.status.videoOnly);
      return;
    }
    if (file.size > 200 * 1024 * 1024) {
      setStatus(t.status.videoTooBig);
      return;
    }
    if (uploadUrlRef.current) URL.revokeObjectURL(uploadUrlRef.current);
    const url = URL.createObjectURL(file);
    uploadUrlRef.current = url;
    setUpload({ url, name: file.name });
    setStatus(t.status.videoLoaded);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!upload || !video) return;
    video.playbackRate = slowMotion ? 0.5 : 1;
    video.defaultPlaybackRate = slowMotion ? 0.5 : 1;
    video.play?.().catch(() => {});
  }, [upload, slowMotion]);

  /* ---------------- dialog panels ---------------- */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (panel) {
      if (typeof dialog.showModal === "function") {
        if (!dialog.open) dialog.showModal();
      } else if (!dialog.open) {
        dialog.setAttribute("open", "");
      }
      const frame =
        typeof window.requestAnimationFrame === "function"
          ? window.requestAnimationFrame.bind(window)
          : (fn) => setTimeout(fn, 0);
      frame(() => {
        if (panel === "dictionary") searchRef.current?.focus();
        else if (panel === "chat") chatEndRef.current?.scrollIntoView({ block: "nearest" });
      });
    } else if (dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [panel]);

  useEffect(() => {
    if (panel === "chat") {
      chatEndRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [panel, chatLog]);

  const openPanel = (next) => {
    setMenuOpen(false);
    if (next === "dictionary") setSearch("");
    if (next === "chat" && chatLog === null) {
      setChatLog([{ id: "seed", side: "listener", english: t.dialog.chatSeed }]);
    }
    setPanel(next);
  };

  const handleDialogClose = () => setPanel(null);

  const handleDialogClick = (event) => {
    if (event.target === dialogRef.current) setPanel(null);
  };

  const handleNav = (item) => {
    setMenuOpen(false);
    if (item.panel) {
      openPanel(item.panel);
    } else {
      setPanel(null);
      document.getElementById("live-translator")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleGetStarted = () => {
    setMenuOpen(false);
    navigate(user ? "/dashboard" : "/register");
  };

  /* ---------------- dictionary + chat helpers ---------------- */
  const filteredPhrases = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return dictionaryPhrases;
    return dictionaryPhrases.filter((phrase) =>
      [phrase.english_text, phrase.roman_text, phrase.urdu_text, phrase.glosses, phrase.sentence_code, phrase.domain]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [dictionaryPhrases, search]);

  const findPhraseByText = (text) => {
    const needle = normaliseLabel(text);
    if (!needle) return null;
    const candidates = dictionaryPhrases;
    const exact = candidates.find(
      (phrase) =>
        normaliseLabel(phrase.english_text) === needle ||
        normaliseLabel(phrase.roman_text) === needle ||
        normaliseLabel(phrase.english_text?.split("/")[0]) === needle,
    );
    if (exact) return exact;
    return (
      candidates.find((phrase) => {
        const english = normaliseLabel(phrase.english_text);
        const roman = normaliseLabel(phrase.roman_text);
        return (
          (english.length > 2 && needle.includes(english)) ||
          (roman.length > 2 && needle.includes(roman))
        );
      }) || null
    );
  };

  const pushChat = (message) => {
    chatIdRef.current += 1;
    const id = `msg-${chatIdRef.current}`;
    setChatLog((log) => [...(log || []), { id, ...message }]);
  };

  const handleChatPhrase = (phrase) => {
    pushChat({
      side: "signer",
      urdu_text: phrase.urdu_text,
      roman_text: phrase.roman_text,
      english_text: phrase.english_text,
    });
    choosePhrase(phrase, { closePanel: false });
  };

  const handleChatSend = (event) => {
    event.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    pushChat({ side: "listener", english: text });
    const match = findPhraseByText(text);
    if (match) {
      pushChat({
        side: "signer",
        note: t.dialog.chatAutoNote,
        urdu_text: match.urdu_text,
        roman_text: match.roman_text,
        english_text: match.english_text,
      });
      choosePhrase(match, { closePanel: false });
    } else {
      setStatus(t.dialog.chatNoMatch);
    }
  };

  /* ---------------- lifecycle effects ---------------- */
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    let media = null;
    const onChange = (event) => {
      if (event.matches) setMenuOpen(false);
    };
    if (typeof window.matchMedia === "function") {
      media = window.matchMedia("(min-width: 1120px)");
      media.addEventListener?.("change", onChange);
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      media?.removeEventListener?.("change", onChange);
    };
  }, [menuOpen]);

  // Reset the demo session when the signed-in account changes.
  useEffect(() => {
    const previousOwner = ownerRef.current;
    if (previousOwner && previousOwner !== user?.id) {
      sessionIdRef.current = null;
      ownerRef.current = null;
      setRecorded(0);
      setConnState("idle");
      setConnError("");
    }
  }, [user?.id]);

  // Leaving the page stops speech, releases the local video and ends the demo session.
  useEffect(() => {
    const stopBeacon = () => {
      const sessionId = sessionIdRef.current;
      const token = getAccessToken();
      if (!sessionId || !token) return;
      sessionIdRef.current = null;
      try {
        fetch(`${API_BASE}/live-sessions/${sessionId}/stop`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          credentials: "include",
          keepalive: true,
        }).catch(() => {});
      } catch {
        // ignore unload-time network failures
      }
    };
    window.addEventListener("pagehide", stopBeacon);
    return () => {
      window.removeEventListener("pagehide", stopBeacon);
      speakTokenRef.current += 1;
      if (speakTimerRef.current) clearTimeout(speakTimerRef.current);
      stopSpeechPlayback();
      if (uploadUrlRef.current) {
        URL.revokeObjectURL(uploadUrlRef.current);
        uploadUrlRef.current = null;
      }
      const sessionId = sessionIdRef.current;
      sessionIdRef.current = null;
      if (sessionId && getAccessToken()) {
        api(`/live-sessions/${sessionId}/stop`, { method: "POST", noRetry: true }).catch(() => {});
      }
    };
  }, []);

  /* ---------------- derived UI values ---------------- */
  const currentNav = panel || "live";
  const dialogOpen = Boolean(panel);
  const quickHeading = lang === "ur" ? "اشاروں کی پٹی" : "QUICK TALK";
  const quickUrdu = "اشاروں کی پٹی";

  const waveHtml = useMemo(
    () => (playing ? ART.waveform.split('class=""').join('class="animate-wave"') : ART.waveform),
    [playing],
  );

  const connection = (() => {
    if (!user) {
      return {
        tone: "is-guest",
        text: t.conn.guest,
        actions: (
          <>
            <Link to="/login" className="fh-conn-link">
              {t.conn.signIn}
            </Link>
            <Link to="/register" className="fh-conn-link">
              {t.conn.createAccount}
            </Link>
          </>
        ),
      };
    }
    if (!canRecord) {
      return {
        tone: "",
        text: `${t.conn.viewer} ${user.full_name} (${roleLabel}) · ${t.conn.viewerNote}`,
        actions: (
          <Link to="/dashboard" className="fh-conn-link">
            {t.conn.openWorkspace} <Art name="arrowRight" />
          </Link>
        ),
      };
    }
    if (connState === "error") {
      return {
        tone: "is-offline",
        text: `${t.conn.recordError} ${connError}`,
        actions: (
          <Link to="/dashboard" className="fh-conn-link">
            {t.conn.openWorkspace} <Art name="arrowRight" />
          </Link>
        ),
      };
    }
    const recordedText = connState === "saving" ? t.conn.saving : t.conn.recorded.replace("{n}", String(recorded));
    return {
      tone: "",
      text: `${t.conn.signedIn} ${user.full_name} (${roleLabel}) · ${recordedText}`,
      actions: (
        <Link to="/dashboard" className="fh-conn-link">
          {t.conn.openWorkspace} <Art name="arrowRight" />
        </Link>
      ),
    };
  })();

  const renderNavButton = (item) => {
    const isCurrent = currentNav === item.key;
    return (
      <button
        key={item.key}
        type="button"
        aria-current={isCurrent ? "page" : undefined}
        className={cx(NAV_BTN_CLASS, "fh-nav-btn")}
        style={{ backgroundColor: item.color }}
        onClick={() => handleNav(item)}
      >
        <Art name={item.icon} />
        {lang === "ur" ? (
          <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95]">
            {t.nav[item.key]}
          </span>
        ) : (
          t.nav[item.key]
        )}
      </button>
    );
  };

  const cameraButton = (key, icon, pressed, onToggle) => (
    <button
      type="button"
      aria-pressed={pressed}
      className="fh-cam-toggle flex min-h-11 items-center gap-2 rounded-[10px] border border-[#c5a47b] bg-[#fff4da] px-2 text-left text-sm leading-tight font-semibold text-[#392d39] shadow-[0_2px_0_#98675735] transition hover:border-[#694d55] lg:min-h-[55px]"
      onClick={onToggle}
    >
      <Art name={icon} />
      <span className="fh-tool-label">
        {lang === "ur" ? (
          <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px] font-bold">
            {t.camera[key]}
          </span>
        ) : (
          t.camera[key]
        )}
        {lang === "ur" ? (
          <span className="block text-[11px] font-medium text-[#65413e]" lang="en">
            {T.en.camera[key]}
          </span>
        ) : (
          <span
            className="block font-urdu leading-[1.95] text-[14px] font-medium text-[#65413e]"
            dir="rtl"
            lang="ur"
          >
            {T.ur.camera[key]}
          </span>
        )}
      </span>
    </button>
  );

  const dialogTitle = t.dialog.titles[panel] || "";
  const dialogSubtitle = t.dialog.subtitles[panel] || "";

  return (
    <div className="figma-home min-h-screen bg-ivory text-ink">
      <header className="relative z-10 border-b border-[#ba8b58] bg-ivory">
        <div className="mx-auto flex min-h-[93px] max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-7 lg:gap-4 xl:px-10">
          <Link
            aria-label="PSL2Speech home"
            className="shrink-0 rounded-md lg:min-w-[172px] xl:min-w-[210px]"
            to="/"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <span className="block font-display text-[27px] leading-none font-bold tracking-[-.06em] text-[#2e3f68] sm:text-[32px]">
              PSL<span className="text-[#a54b62]">2</span>Speech
            </span>
            <span
              className="inline-block font-urdu leading-[1.95] mt-0.5 text-[15px] text-[#694039]"
              dir="rtl"
              lang="ur"
            >
              اشارے سے آواز — برابری
            </span>
          </Link>

          <nav
            aria-label="Main navigation"
            className="hidden flex-1 items-center justify-center gap-2 min-[1120px]:flex xl:gap-3"
          >
            {NAV_ITEMS.map(renderNavButton)}
          </nav>

          <div className="flex shrink-0 items-center gap-2 xl:gap-3">
            <div
              aria-label={lang === "ur" ? "زبان" : "Language"}
              className="flex rounded-xl border border-[#d4bd99] bg-[#efe3ca] p-0.5"
              role="group"
            >
              <button
                type="button"
                aria-pressed={lang === "ur"}
                className={cx("min-h-11 min-w-11 rounded-[9px] text-sm", lang === "ur" && "bg-[#384a77] font-bold text-white")}
                lang="ur"
                onClick={() => setLang("ur")}
              >
                <span className="inline-block font-urdu leading-[1.95]" dir="rtl" lang="ur">
                  اردو
                </span>
              </button>
              <button
                type="button"
                aria-pressed={lang === "en"}
                className={cx("min-h-11 min-w-11 rounded-[9px] text-sm", lang === "en" && "bg-[#384a77] font-bold text-white")}
                lang="en"
                onClick={() => setLang("en")}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              className={cx(NAV_BTN_CLASS, "hidden bg-[#f0ce80] sm:inline-flex")}
              onClick={handleGetStarted}
            >
              <span className="flex flex-col leading-tight">
                <span className="inline-block font-urdu leading-[1.95] text-[15px]" dir="rtl" lang="ur">
                  شروع کریں
                </span>
                <span lang="en">Get Started</span>
              </span>
              <Art name="arrowRight" />
            </button>

            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? (lang === "ur" ? "مینو بند کریں" : "Close menu") : lang === "ur" ? "مینو کھولیں" : "Open menu"}
              className="grid size-11 place-items-center rounded-lg border border-[#bf9b69] bg-[#f8e5b9] min-[1120px]:hidden"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Art name="menu" />
            </button>
          </div>
        </div>

        <div id="mobile-menu" className={cx("fh-mobile-menu", menuOpen && "open")}>
          <div className="fh-mobile-menu-grid">
            <nav aria-label="Mobile navigation" className="fh-mobile-menu-grid">
              {NAV_ITEMS.map(renderNavButton)}
            </nav>
            <button
              type="button"
              className={cx(NAV_BTN_CLASS, "w-full bg-[#f0ce80]")}
              onClick={handleGetStarted}
            >
              <span className="flex flex-col leading-tight">
                <span className="inline-block font-urdu leading-[1.95] text-[15px]" dir="rtl" lang="ur">
                  شروع کریں
                </span>
                <span lang="en">Get Started</span>
              </span>
              <Art name="arrowRight" />
            </button>
          </div>
        </div>
      </header>

      <main>
        <section
          id="live-translator"
          aria-label="Live translator"
          tabIndex={-1}
          className="relative isolate bg-royal bg-[radial-gradient(ellipse_at_top,#4a5b8a_0%,#354779_48%,#2b3a63_100%)] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#f8d98b]"
        >
          <Art name="indigoStitch" />

          <div className="mx-auto grid max-w-[1440px] items-center gap-6 px-3 pt-6 pb-7 sm:px-7 md:grid-cols-2 md:gap-4 xl:gap-7 xl:px-9 xl:pt-7 xl:pb-9">
            {/* -------- Left: parchment camera panel -------- */}
            <div className="relative mx-auto flex min-h-[377px] w-full max-w-[660px] flex-col justify-center px-[8%] pt-[49px] pb-[47px] sm:min-h-[444px] md:min-h-[445px] lg:px-[6.1%] xl:min-h-[462px]">
              <div className="absolute inset-0 drop-shadow-[0_9px_13px_#142147a0]">
                <Art name="cameraFrame" />
              </div>

              <div className="relative z-1 mb-2 flex flex-wrap items-center justify-center gap-x-2 text-center text-[#5b3339]">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-[#bd3450] ring-3 ring-[#efb5ae]" />
                <h2 className="font-ui text-sm font-bold tracking-tight sm:text-base">PSL Live Camera</h2>
                <span aria-hidden="true" className="text-[#794f4f]">
                  ·
                </span>
                <span className="inline-block font-urdu leading-[1.95] text-[15px]" dir="rtl" lang="ur">
                  پی ایس ایل لائیو کیمرہ
                </span>
              </div>

              <div className="relative z-1 grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_114px] xl:grid-cols-[minmax(0,1fr)_122px]">
                <div className="relative aspect-[1.42] overflow-hidden rounded-[18px] border-[3px] border-[#804e50] bg-[#6a5143] shadow-[0_0_0_2px_#e7bc7d,0_3px_9px_#633e4355] md:aspect-[1.28] lg:aspect-auto lg:min-h-[305px] xl:min-h-[319px]">
                  {upload ? (
                    <>
                      <video
                        key={upload.url}
                        ref={videoRef}
                        className="fh-preview-video absolute inset-0 h-full w-full object-cover"
                        src={upload.url}
                        muted
                        loop
                        autoPlay
                        playsInline
                        style={{
                          transform: mirror ? FLIP_TRANSFORM : undefined,
                          filter: lighting ? LIGHT_FILTER : undefined,
                        }}
                      />
                      <button type="button" className="fh-remove-upload" onClick={clearUpload}>
                        {t.badge.removeUpload}
                      </button>
                    </>
                  ) : (
                    <img
                      alt="A smiling man wearing an embroidered green kurta with both hands raised."
                      className="absolute inset-0 h-full w-full object-cover object-[50%_45%] transition"
                      src="/psl-demo.png"
                      style={{
                        transform: mirror ? FLIP_TRANSFORM : undefined,
                        filter: lighting ? LIGHT_FILTER : undefined,
                      }}
                    />
                  )}
                  <span className="absolute bottom-2.5 left-2.5 rounded-md border border-white/35 bg-[#262638] px-2 py-1 font-ui text-xs font-semibold tracking-widest text-white">
                    {upload ? t.badge.uploaded : t.badge.demo}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-1 lg:content-center lg:gap-2">
                  {cameraButton("mirror", "iconMirror", mirror, toggleMirror)}
                  {cameraButton("lighting", "iconLighting", lighting, toggleLighting)}
                  {cameraButton("slow", "iconSlow", slowMotion, toggleSlowMotion)}

                  <button
                    type="button"
                    className="flex min-h-11 items-center gap-2 rounded-[10px] border border-[#c5a47b] bg-[#fff4da] px-2 text-left text-sm leading-tight font-semibold text-[#392d39] shadow-[0_2px_0_#98675735] transition hover:border-[#694d55] lg:min-h-[55px]"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Art name="iconUpload" />
                    <span className="fh-tool-label">
                      {lang === "ur" ? (
                        <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px] font-bold">
                          {t.camera.upload}
                        </span>
                      ) : (
                        t.camera.upload
                      )}
                      {lang === "ur" ? (
                        <span className="block text-[11px] font-medium text-[#65413e]" lang="en">
                          {T.en.camera.upload}
                        </span>
                      ) : (
                        <span
                          className="block font-urdu leading-[1.95] text-[14px] font-medium text-[#65413e]"
                          dir="rtl"
                          lang="ur"
                        >
                          {T.ur.camera.upload}
                        </span>
                      )}
                    </span>
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  accept="video/*"
                  className="hidden"
                  type="file"
                  onChange={handlePickVideo}
                />
              </div>
            </div>

            {/* -------- Right: paper output card -------- */}
            <div className="relative mx-auto w-full max-w-[650px] pt-3">
              <div className="absolute inset-x-[3%] top-2 bottom-0 -rotate-[1.3deg] rounded-[28px_24px_32px_24px] border border-[#c29a59] bg-[#dcb77f] shadow-[0_8px_17px_#19213f90]" />

              <div className="relative flex min-h-[435px] flex-col items-center overflow-hidden rounded-[26px_30px_24px_30px] border-2 border-[#d4a96c] bg-paper bg-[radial-gradient(ellipse_at_center,#fff9eb_40%,#f1dfb7_100%)] px-4 pt-[62px] pb-4 shadow-inner sm:px-8 md:px-4 lg:px-7 xl:min-h-[444px] xl:px-8">
                <Art name="paperGrain" />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[7px] rounded-[20px] border border-dashed border-[#b6845d]"
                />
                <Art name="cornerLeft" />
                <Art name="cornerRight" />

                <div aria-live="polite" className="relative z-1 w-full text-center">
                  <h1 className="font-bold text-[#2e3c65]">
                    <span
                      className="inline-block font-urdu leading-[1.95] text-[29px] sm:text-[38px] md:text-[30px] lg:text-[36px] xl:text-[42px]"
                      dir="rtl"
                      lang="ur"
                    >
                      اپنا پاکستان، اپنی آواز!
                    </span>
                  </h1>
                  <div
                    aria-hidden="true"
                    className="mx-auto mt-0.5 mb-1.5 flex w-32 items-center gap-2 text-[#a76266]"
                  >
                    <span className="h-px flex-1 bg-current" />
                    <span className="size-1.5 rotate-45 bg-current" />
                    <span className="h-px flex-1 bg-current" />
                  </div>
                  <p className="font-semibold text-[#32252c]">
                    <span
                      className="inline-block font-urdu leading-[1.95] text-[24px] sm:text-[31px] md:text-[26px] lg:text-[30px]"
                      dir="rtl"
                      lang="ur"
                    >
                      {current.urdu_text}
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm font-medium text-[#614740] sm:text-[15px]" lang="ur-Latn">
                    {current.roman_text || current.english_text || current.sentence_code}
                  </p>
                </div>

                <span style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: waveHtml }} />

                <div className="relative z-1 flex w-full max-w-[400px] items-center justify-center gap-3 sm:gap-5 lg:gap-8">
                  <button
                    type="button"
                    aria-label={t.playAria}
                    aria-pressed={playing}
                    className="fh-play relative before:pointer-events-none before:absolute before:inset-[4px] before:rounded-[inherit] before:border before:border-dashed before:border-current/45 grid size-[86px] shrink-0 content-center justify-items-center rounded-full border-2 border-[#a76657] bg-[#f3d998] text-[#65374a] shadow-[0_0_0_3px_#f3e4be,0_0_0_4px_#b68a5e,0_5px_9px_#68474444] transition hover:bg-[#f8e4aa] sm:size-[95px]"
                    onClick={handlePlay}
                  >
                    <Art name="iconPlay" />
                    <span className="mt-0.5 font-ui text-sm leading-tight font-extrabold tracking-widest">PLAY</span>
                    <span className="inline-block font-urdu leading-[1.95] text-[15px]" dir="rtl" lang="ur">
                      بولیں
                    </span>
                  </button>

                  <div className="grid min-w-0 flex-1 sm:max-w-[255px]">
                    <button
                      type="button"
                      aria-pressed={speakAloud}
                      className="fh-speak-toggle flex min-h-11 items-center gap-2 border-b border-[#b68a67]/35 text-left text-sm font-semibold hover:text-[#963f5c]"
                      onClick={() => setSpeakAloud((value) => !value)}
                    >
                      <Art name="iconMic" />
                      <span>
                        {lang === "ur" ? (
                          <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px]">
                            {t.speakAloud}
                          </span>
                        ) : (
                          t.speakAloud
                        )}
                      </span>
                      {lang === "en" && (
                        <span
                          className="inline-block font-urdu leading-[1.95] hidden font-normal sm:inline-block md:hidden lg:inline-block"
                          dir="rtl"
                          lang="ur"
                        >
                          آواز میں سنیں
                        </span>
                      )}
                      <span className="fh-star ml-auto text-[#a36054]">
                        <Art name="iconStarA" />
                      </span>
                    </button>

                    <label className="flex min-h-11 items-center gap-2 border-b border-[#b68a67]/35 text-sm font-semibold">
                      <Art name="iconVoice" />
                      <span>
                        {lang === "ur" ? (
                          <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px]">
                            {t.voiceLabel}
                          </span>
                        ) : (
                          t.voiceLabel
                        )}
                      </span>
                      <select
                        className="min-h-11 min-w-0 cursor-pointer rounded-md bg-transparent text-sm font-medium text-[#49384b]"
                        value={voice}
                        onChange={(event) => setVoice(event.target.value)}
                      >
                        <option value="women">{t.voices.women}</option>
                        <option value="men">{t.voices.men}</option>
                      </select>
                    </label>

                    <div className="flex flex-wrap gap-x-3">
                      <button
                        type="button"
                        className="fh-copy flex min-h-11 items-center gap-1.5 text-left text-sm font-semibold hover:text-[#963f5c]"
                        onClick={handleCopy}
                      >
                        <Art name="iconCopy" />
                        <span>
                          {lang === "ur" ? (
                            <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px]">
                              {t.copy}
                            </span>
                          ) : (
                            t.copy
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="fh-save flex min-h-11 items-center gap-1.5 text-left text-sm font-semibold hover:text-[#963f5c]"
                        title="Download the displayed phrase as text"
                        onClick={handleSave}
                      >
                        <Art name="iconSave" />
                        <span>
                          {lang === "ur" ? (
                            <span lang="ur" dir="rtl" className="inline-block font-urdu leading-[1.95] text-[15px]">
                              {t.save}
                            </span>
                          ) : (
                            t.save
                          )}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <p
                  className={cx("relative z-1 min-h-5 text-center text-sm text-[#65413e]", lang === "ur" && "fh-status-ur")}
                  lang={lang === "ur" ? "ur" : "en"}
                  role="status"
                >
                  {status}
                </p>
              </div>

              <div className="pointer-events-none absolute inset-x-[12%] -top-1 flex justify-center">
                <span className="absolute top-2 -left-4 h-9 w-12 bg-[#873c58] [clip-path:polygon(0_0,100%_0,100%_100%,0_100%,19%_50%)]" />
                <span className="absolute top-2 -right-4 h-9 w-12 bg-[#873c58] [clip-path:polygon(0_0,100%_0,81%_50%,100%_100%,0_100%)]" />
                <div className="relative before:pointer-events-none before:absolute before:inset-[4px] before:rounded-[inherit] before:border before:border-dashed before:border-current/45 relative flex min-h-11 w-full items-center justify-center gap-3 rounded-[7px_7px_12px_12px] border border-[#f0b78d] bg-[#a44e69] px-2 text-center font-ui text-sm font-semibold tracking-[.095em] text-[#fff5d8] shadow-[0_3px_5px_#57343a55]">
                  <Art name="iconStarA" />
                  SIGN TO SPEECH
                  <Art name="iconStarB" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <Art name="folkTrim" />

        {/* -------- Quick Talk strip -------- */}
        <section aria-labelledby="quick-heading" className="border-b border-[#d9bf9b] bg-[#fcf4df]">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-1.5 px-4 py-4 sm:px-7 md:flex-row md:items-center md:gap-4 xl:px-9">
            <div className="shrink-0 md:w-[110px] xl:w-[120px]">
              <h2
                className="font-ui text-[16px] leading-tight font-extrabold tracking-[.075em] text-[#3a4265]"
                id="quick-heading"
              >
                {quickHeading}
              </h2>
              {lang === "en" && (
                <span
                  className="inline-block font-urdu leading-[1.95] text-[17px] text-[#754757]"
                  dir="rtl"
                  lang="ur"
                >
                  {quickUrdu}
                </span>
              )}
            </div>

            <div
              aria-label={lang === "ur" ? "فوری گفتگو کے جملے" : "Quick Talk phrases"}
              className="fh-quick-strip flex min-w-0 flex-1 gap-2.5 overflow-x-auto px-1 py-1"
            >
              {quickPhrases.map((phrase, index) => (
                <button
                  key={phrase.id || `quick-${index}`}
                  type="button"
                  aria-pressed={current?.id === phrase.id}
                  className="fh-tile relative before:pointer-events-none before:absolute before:inset-[4px] before:rounded-[inherit] before:border before:border-dashed before:border-current/45 flex min-h-[76px] min-w-[152px] flex-1 items-center gap-1 rounded-[14px] border border-[#9e715b]/55 px-2 py-1 text-left shadow-[0_2px_0_#9f6c4a35] transition hover:brightness-105 xl:min-w-0"
                  style={{ backgroundColor: TILE_COLORS[index % TILE_COLORS.length] }}
                  onClick={() => choosePhrase(phrase)}
                >
                  <Art name={`hand${index}`} />
                  <span className="min-w-0">
                    <span
                      className="block font-urdu leading-[1.95] text-[18px] font-bold text-[#553144]"
                      dir="rtl"
                      lang="ur"
                    >
                      {phrase.urdu_text}
                    </span>
                    <span
                      className="block text-sm leading-tight font-semibold text-[#48323b]"
                      lang={
                        phrase.english_text && phrase.english_text === phrase.roman_text ? "ur-Latn" : "en"
                      }
                    >
                      {phrase.english_text || phrase.roman_text || phrase.glosses}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <p className="mx-auto max-w-[1440px] px-5 py-3 text-center text-sm text-[#604e51]">{t.footer}</p>

        {/* -------- Backend connection bar (signed-in recording + guest info) -------- */}
        <div className="fh-conn" role="note">
          <span className={cx("fh-conn-dot", connection.tone)} aria-hidden="true" />
          <span>{connection.text}</span>
          <span className="fh-conn-actions">{connection.actions}</span>
          {canRecord ? <span className="fh-conn-note">{t.conn.sessionNote}</span> : null}
          {source === "offline" && <span className="fh-conn-note">{t.conn.offlineNote}</span>}
        </div>
      </main>

      {/* -------- Dialog: dictionary / two-way chat / cultural stories -------- */}
      <dialog
        ref={dialogRef}
        aria-labelledby="panel-title"
        className="m-auto max-h-[85dvh] w-[min(92vw,540px)] overflow-y-auto rounded-3xl border-2 border-[#bc9064] bg-paper p-0 text-ink shadow-xl backdrop:bg-[#14213d]/65"
        onClose={handleDialogClose}
        onClick={handleDialogClick}
      >
        {dialogOpen && (
          <div className="p-5 sm:p-7">
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-dashed border-[#b88c69] pb-3">
              <div>
                <h2
                  className={cx(lang === "ur" ? "fh-dialog-title-ur" : "font-display text-2xl font-bold", "pt-1")}
                  id="panel-title"
                >
                  {dialogTitle}
                </h2>
                <span
                  className={cx("fh-dialog-sub", lang === "en" && "font-urdu leading-[1.95]")}
                  lang={lang === "en" ? "ur" : "en"}
                  dir={lang === "en" ? "rtl" : "ltr"}
                >
                  {dialogSubtitle}
                </span>
              </div>
              <button
                type="button"
                aria-label={t.dialog.close}
                className="fh-close-btn grid size-11 shrink-0 place-items-center rounded-full bg-[#eedbb3]"
                onClick={() => setPanel(null)}
              >
                <Art name="iconClose" />
              </button>
            </div>

            {panel === "dictionary" && (
              <>
                <label className="grid gap-2 text-sm font-semibold">
                  {t.dialog.search}
                  <input
                    ref={searchRef}
                    className="min-h-11 rounded-lg border border-[#a48469] bg-white/70 px-3 font-normal"
                    type="search"
                    value={search}
                    placeholder={t.dialog.searchPlaceholder}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <div className="fh-phrase-list mt-4 grid gap-2">
                  {filteredPhrases.length === 0 ? (
                    <p className="fh-empty">{t.dialog.noResults}</p>
                  ) : (
                    filteredPhrases.map((phrase) => (
                      <button
                        key={phrase.id}
                        type="button"
                        className={cx(NAV_BTN_CLASS, "fh-phrase-btn justify-between px-4")}
                        style={{
                          backgroundColor: phrase.quick_talk_rank
                            ? TILE_COLORS[(Number(phrase.quick_talk_rank) - 1) % TILE_COLORS.length]
                            : DICT_NEUTRAL,
                        }}
                        onClick={() => choosePhrase(phrase)}
                      >
                        <span>{labelOf(phrase)}</span>
                        <span className="inline-block font-urdu leading-[1.95]" dir="rtl" lang="ur">
                          {phrase.urdu_text}
                        </span>
                      </button>
                    ))
                  )}
                </div>
                <p className="fh-dialog-note">
                  <Art name="iconStarA" />
                  <span>
                    {t.dialog.dictionaryNote} · {dictionaryPhrases.length} {lang === "ur" ? "جملے" : "phrases"}
                  </span>
                </p>
              </>
            )}

            {panel === "chat" && (
              <>
                <p className="fh-chat-intro">{t.dialog.chatIntro}</p>
                <div
                  role="log"
                  aria-live="polite"
                  aria-label={t.dialog.chatLogAria}
                  className="fh-chat-log"
                >
                  {(chatLog || []).map((message) => (
                    <div
                      key={message.id}
                      className={cx("fh-bubble", message.side === "listener" ? "fh-bubble-listener" : "fh-bubble-signer")}
                    >
                      <span className="fh-bubble-who">
                        {message.note || (message.side === "listener" ? t.dialog.chatListener : t.dialog.chatSigner)}
                      </span>
                      {message.side === "signer" ? (
                        <>
                          <span className="fh-bubble-urdu" lang="ur" dir="rtl">
                            {message.urdu_text}
                          </span>
                          <span>{message.roman_text || message.english_text}</span>
                          {message.english_text && message.english_text !== message.roman_text ? (
                            <span className="fh-bubble-en"> · {message.english_text}</span>
                          ) : null}
                        </>
                      ) : (
                        <span>{message.english}</span>
                      )}
                    </div>
                  ))}
                  <span ref={chatEndRef} />
                </div>

                <div className="fh-chat-chips" role="group" aria-label={t.dialog.chatQuickLabel}>
                  {quickPhrases.map((phrase, index) => (
                    <button
                      key={`chip-${phrase.id || index}`}
                      type="button"
                      className="fh-chip"
                      style={{ backgroundColor: TILE_COLORS[index % TILE_COLORS.length] }}
                      onClick={() => handleChatPhrase(phrase)}
                    >
                      <span className="fh-chip-urdu" lang="ur" dir="rtl">
                        {phrase.urdu_text}
                      </span>
                      <span>· {phrase.english_text || phrase.roman_text}</span>
                    </button>
                  ))}
                </div>

                <form className="fh-chat-form" onSubmit={handleChatSend}>
                  <input
                    className="fh-chat-input"
                    type="text"
                    value={chatInput}
                    maxLength={240}
                    placeholder={t.dialog.chatInputPlaceholder}
                    aria-label={t.dialog.chatInput}
                    onChange={(event) => setChatInput(event.target.value)}
                  />
                  <button type="submit" className="fh-story-btn" disabled={!chatInput.trim()}>
                    {t.dialog.chatSend}
                  </button>
                </form>
                <p className="fh-chat-hint">{t.dialog.chatHint}</p>
              </>
            )}

            {panel === "stories" && (
              <>
                <div className="fh-stories">
                  {STORIES.map((story) => {
                    const phrase = byCode.get(story.phraseCode);
                    return (
                      <article className="fh-story" key={story.key}>
                        <div className="fh-story-head">
                          <span className="fh-story-art" aria-hidden="true">
                            <Art name={story.art} />
                          </span>
                          <div>
                            <h3 className={lang === "ur" ? "fh-story-urdu-title" : undefined}>
                              {lang === "ur" ? story.titleUr : story.title}
                            </h3>
                            <span
                              className={lang === "ur" ? "fh-story-en-sub" : "fh-story-urdu"}
                              lang={lang === "ur" ? "en" : "ur"}
                              dir={lang === "ur" ? "ltr" : "rtl"}
                            >
                              {lang === "ur" ? story.title : story.titleUr}
                            </span>
                          </div>
                        </div>
                        <p className={lang === "ur" ? "fh-story-urdu-body" : undefined} lang={lang === "ur" ? "ur" : "en"}>
                          {lang === "ur" ? story.bodyUr : story.body}
                        </p>
                        {phrase && (
                          <button
                            type="button"
                            className="fh-story-btn"
                            onClick={() => choosePhrase(phrase)}
                          >
                            <Art name="iconPlay" />
                            <span>
                              {t.dialog.storyPlay}
                              {phrase.english_text ? ` · ${phrase.english_text}` : ""}
                            </span>
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
                <p className="fh-dialog-note">
                  <Art name="iconStarA" />
                  <span>{t.dialog.storiesNote}</span>
                </p>
              </>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
