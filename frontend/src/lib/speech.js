/* Shared browser speech-synthesis helpers.
 *
 * Primary playback uses the backend's neural Urdu voice (edge-tts) for natural
 * pronunciation. If the network/backend is unavailable, we fall back to the
 * browser's speechSynthesis. Most Windows/Chrome installs only ship English
 * voices, so when no Urdu-capable browser voice exists the fallback speaks the
 * Roman/English text with an available voice instead of silently failing.
 */

import { API_BASE } from "./api.js";

export const URDU_LANG = "ur-PK";

const SCRIPT_LANG_ORDER = ["ur", "fa", "ps", "ar", "hi"];
const ENGLISH_LANG_ORDER = ["en-in", "en-pk", "en-gb", "en-us"];

const FEMALE_VOICE_RE =
  /(female|woman|zira|susan|hazel|heera|swara|kalpana|uzma|gulnar|samantha|victoria|karen|moira|tessa|fiona|salli|joanna|aria|jenny)/i;
const MALE_VOICE_RE =
  /(male|man|david|mark|george|ravi|rishi|prabhat|asad|daniel|alex|fred|tom|guy|ryan|william|james)/i;

export function speechSupported() {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

export function listVoices(synth) {
  try {
    return (synth || window.speechSynthesis)?.getVoices?.() || [];
  } catch {
    return [];
  }
}

function normaliseLang(lang) {
  return String(lang || "")
    .toLowerCase()
    .replace(/_/g, "-");
}

function langRoot(lang) {
  return normaliseLang(lang).split("-")[0];
}

function pickByGender(candidates, gender = "women") {
  if (!candidates.length) return null;
  const pattern = gender === "men" ? MALE_VOICE_RE : FEMALE_VOICE_RE;
  return candidates.find((voice) => pattern.test(voice.name || "")) || candidates[0];
}

export function hasUrduVoice(voices = listVoices()) {
  return voices.some((voice) => langRoot(voice.lang) === "ur");
}

export function findScriptVoice(voices, gender = "women") {
  for (const prefix of SCRIPT_LANG_ORDER) {
    const matches = voices.filter((voice) => langRoot(voice.lang) === prefix);
    if (!matches.length) continue;
    if (prefix === "ur") {
      const pakistani = matches.filter((voice) => normaliseLang(voice.lang).startsWith("ur-pk"));
      return pickByGender(pakistani.length ? pakistani : matches, gender);
    }
    return pickByGender(matches, gender);
  }
  return null;
}

export function findFallbackVoice(voices, gender = "women") {
  const english = voices.filter((voice) => langRoot(voice.lang) === "en");
  for (const preferred of ENGLISH_LANG_ORDER) {
    const matches = english.filter((voice) => {
      const lang = normaliseLang(voice.lang);
      return lang === preferred || lang.startsWith(`${preferred}-`);
    });
    if (matches.length) return pickByGender(matches, gender);
  }
  if (english.length) return pickByGender(english, gender);
  if (voices.length) return pickByGender(voices, gender);
  return null;
}

/**
 * Decide what text/voice to use for a phrase.
 * - If the device has an Urdu (or related script) voice, speak the Urdu text.
 * - Otherwise speak `fallbackText` (Roman transliteration / English) with an
 *   available voice so the user hears speech instead of silence.
 */
export function buildSpeechPlan({ text, fallbackText = "", gender = "women", voices } = {}) {
  const spokenText = String(text || "").trim();
  const all = voices || listVoices();
  const scriptVoice = findScriptVoice(all, gender);
  if (scriptVoice) {
    return {
      text: spokenText,
      lang: scriptVoice.lang || URDU_LANG,
      voice: scriptVoice,
      hasUrduVoice: langRoot(scriptVoice.lang) === "ur",
      usedFallback: false,
    };
  }

  const fallback = String(fallbackText || "").trim();
  const fallbackVoice = findFallbackVoice(all, gender);
  if (fallback && fallback !== spokenText) {
    return {
      text: fallback,
      lang: fallbackVoice?.lang || "en-US",
      voice: fallbackVoice,
      hasUrduVoice: false,
      usedFallback: true,
    };
  }

  // No Urdu voice and no usable fallback text: do not pretend to speak.
  return {
    text: spokenText,
    lang: URDU_LANG,
    voice: null,
    hasUrduVoice: false,
    usedFallback: false,
    unavailable: true,
  };
}

/* --------------------------------------------------------------------------
 * Neural Urdu speech (backend /api/public/tts, edge-tts MP3)
 * ------------------------------------------------------------------------ */

const NEURAL_CACHE_LIMIT = 48;
const neuralAudioCache = new Map(); // key -> Promise<blob object URL>
let neuralDownUntil = 0;
let activeNeuralAudio = null;
let neuralPlaybackToken = 0;

export function neuralSpeechSupported() {
  return (
    typeof window !== "undefined" &&
    typeof window.Audio !== "undefined" &&
    typeof fetch === "function"
  );
}

export function neuralSpeechLikelyAvailable() {
  return neuralSpeechSupported() && Date.now() >= neuralDownUntil;
}

function markNeuralSpeechUnavailable(delayMs = 15000) {
  neuralDownUntil = Date.now() + Math.max(3000, delayMs);
}

async function requestNeuralAudio({ text, voice, rate }) {
  let response;
  try {
    response = await fetch(`${API_BASE}/public/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, voice, rate }),
      credentials: "omit",
    });
  } catch {
    markNeuralSpeechUnavailable(12000);
    const error = new Error("Cannot reach the Urdu speech service.");
    error.code = "network";
    throw error;
  }
  if (!response.ok) {
    let detail = `Speech request failed (${response.status})`;
    try {
      const payload = await response.json();
      if (typeof payload?.detail === "string") detail = payload.detail;
    } catch {
      // ignore non-JSON error bodies
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After") || 15);
      markNeuralSpeechUnavailable(Math.min(60000, Math.max(5000, retryAfter * 1000)));
    } else if (response.status >= 500) {
      markNeuralSpeechUnavailable(15000);
    }
    const error = new Error(detail);
    error.status = response.status;
    throw error;
  }
  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error("The Urdu speech service returned no audio.");
  }
  return URL.createObjectURL(blob);
}

export function getNeuralSpeechAudio({ text, voice = "women", rate = 0.95 } = {}) {
  const key = `${voice}|${Number(rate).toFixed(2)}|${text}`;
  const existing = neuralAudioCache.get(key);
  if (existing) {
    neuralAudioCache.delete(key);
    neuralAudioCache.set(key, existing);
    return existing;
  }
  const promise = requestNeuralAudio({ text, voice, rate });
  neuralAudioCache.set(key, promise);
  promise.catch(() => {
    if (neuralAudioCache.get(key) === promise) neuralAudioCache.delete(key);
  });
  while (neuralAudioCache.size > NEURAL_CACHE_LIMIT) {
    const oldestKey = neuralAudioCache.keys().next().value;
    const oldest = neuralAudioCache.get(oldestKey);
    neuralAudioCache.delete(oldestKey);
    Promise.resolve(oldest)
      .then((oldUrl) => {
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      })
      .catch(() => {});
  }
  return promise;
}

/** Stop any playing neural audio and any browser speechSynthesis utterance. */
export function stopSpeechPlayback() {
  neuralPlaybackToken += 1;
  const audio = activeNeuralAudio;
  activeNeuralAudio = null;
  if (audio) {
    try {
      audio.pause();
    } catch {
      // ignore
    }
    try {
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // ignore
    }
  }
  try {
    if (typeof window !== "undefined") window.speechSynthesis?.cancel?.();
  } catch {
    // ignore
  }
  return neuralPlaybackToken;
}

/**
 * Fetch (or reuse cached) neural Urdu audio and play it.
 * Returns { status: "started" } once playback begins, { status: "cancelled" }
 * if another call superseded it, or { status: "failed", error }.
 * onEnd runs when playback finishes; onError runs on mid/post-start failure.
 */
export async function playNeuralSpeech({
  text,
  voice = "women",
  rate = 0.95,
  onLoading,
  onStart,
  onEnd,
  onError,
} = {}) {
  if (!neuralSpeechSupported() || !text) {
    return { status: "failed", error: new Error("Neural speech is not supported.") };
  }
  stopSpeechPlayback();
  const token = neuralPlaybackToken;
  const audio = new window.Audio();
  audio.preload = "auto";
  activeNeuralAudio = audio;
  let started = false;
  let errorNotified = false;

  const notifyError = (error) => {
    if (errorNotified || token !== neuralPlaybackToken) return;
    errorNotified = true;
    if (activeNeuralAudio === audio) activeNeuralAudio = null;
    onError?.(error);
  };

  audio.addEventListener("playing", () => {
    if (token !== neuralPlaybackToken || started) return;
    started = true;
    onStart?.();
  });
  audio.addEventListener("ended", () => {
    if (token !== neuralPlaybackToken) return;
    if (activeNeuralAudio === audio) activeNeuralAudio = null;
    onEnd?.();
  });
  audio.addEventListener("error", () => {
    notifyError(new Error("Audio playback failed."));
  });

  try {
    onLoading?.();
    const url = await getNeuralSpeechAudio({ text, voice, rate });
    if (token !== neuralPlaybackToken) return { status: "cancelled" };
    audio.src = url;
    await audio.play();
    if (token !== neuralPlaybackToken) {
      try {
        audio.pause();
      } catch {
        // ignore
      }
      return { status: "cancelled" };
    }
    return { status: "started" };
  } catch (error) {
    if (token !== neuralPlaybackToken) return { status: "cancelled" };
    if (activeNeuralAudio === audio) activeNeuralAudio = null;
    notifyError(error);
    return { status: "failed", error };
  }
}

/** Subscribe to voice-list changes (Chrome loads voices asynchronously). */
export function subscribeVoiceAvailability(onChange) {
  if (!speechSupported()) {
    onChange({ supported: false, voices: [], hasUrduVoice: false, hasUsableVoice: false });
    return () => {};
  }
  const synth = window.speechSynthesis;
  const report = () => {
    const voices = listVoices(synth);
    onChange({
      supported: true,
      voices,
      hasUrduVoice: voices.some((voice) => langRoot(voice.lang) === "ur"),
      hasUsableVoice: voices.length > 0,
    });
  };
  report();
  if (typeof synth.addEventListener === "function") {
    synth.addEventListener("voiceschanged", report);
    return () => synth.removeEventListener("voiceschanged", report);
  }
  const previous = synth.onvoiceschanged;
  synth.onvoiceschanged = report;
  return () => {
    if (synth.onvoiceschanged === report) synth.onvoiceschanged = previous;
  };
}
