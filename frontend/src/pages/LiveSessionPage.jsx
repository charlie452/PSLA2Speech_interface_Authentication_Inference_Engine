import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Icon from "../components/Icon.jsx";
import {
  Banner,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Spinner,
  StatusBadge,
} from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { api } from "../lib/api.js";
import { cx, formatDate, formatTime, percent } from "../lib/format.js";
import {
  buildSpeechPlan,
  listVoices,
  neuralSpeechLikelyAvailable,
  playNeuralSpeech,
  speechSupported,
  stopSpeechPlayback,
} from "../lib/speech.js";

const SIMULATION_PATTERN = [0.94, 0.86, 0.52, 0.91, 0.37, 0.83, 0.64];
const SIM_LATENCY_ALL = [1240, 1380, 1120, 1510, 980, 1320];
const LIVE_FRAME_INTERVAL_MS = 90;
const LIVE_PAUSE_MS = 2200;
const LIVE_MAX_WORDS = 8;

function timingsFor(total, seed = 0) {
  const jitter = ((seed % 3) - 1) * 0.03;
  return {
    "capture+landmarks": Math.round(total * (0.34 + jitter)),
    "normalisation+segmentation": Math.round(total * 0.16),
    recognition: Math.round(total * 0.26),
    "translation+tts": Math.round(total * (0.24 - jitter)),
  };
}

function totalLatency(timings) {
  if (!timings) return 0;
  return Object.values(timings).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

function glossChips(glosses) {
  if (!glosses) return [];
  return String(glosses)
    .split("|")
    .map((gloss) => gloss.trim())
    .filter(Boolean);
}

export default function LiveSessionPage() {
  const { user, can } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canStart = can("session:start");
  const canStop = can("session:stop");

  const [sessions, setSessions] = useState([]);
  const [vocab, setVocab] = useState([]);
  const [transcript, setTranscript] = useState(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [simulating, setSimulating] = useState(false);

  const [threshold, setThreshold] = useState(0.7);
  const [modelVersion, setModelVersion] = useState("demo-1.0");
  const [soundOn, setSoundOn] = useState(true);

  const [camera, setCamera] = useState({ status: "off", error: null });
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const simIndexRef = useRef(0);
  const voiceWarnedRef = useRef(false);
  const liveSpeechTokenRef = useRef(0);

  const [engine, setEngine] = useState({
    loading: true,
    available: false,
    words: [],
    labels: {},
    url: "",
    error: null,
  });
  const [engineWords, setEngineWords] = useState([]);
  const [engineResult, setEngineResult] = useState(null);
  const [engineBusy, setEngineBusy] = useState(null);

  const [realtime, setRealtime] = useState({
    status: "idle",
    signing: false,
    active: false,
    error: null,
  });
  const [pendingWords, setPendingWords] = useState([]);
  const [lastDetected, setLastDetected] = useState([]);
  const [livePreview, setLivePreview] = useState(null);
  const [finalizing, setFinalizing] = useState(false);
  const [realtimeRetry, setRealtimeRetry] = useState(0);

  const transcriptRef = useRef(null);
  const pendingRef = useRef([]);
  const pauseTimerRef = useRef(null);
  const finalizeInFlightRef = useRef(null);
  const previewSeqRef = useRef(0);
  const signingRef = useRef(false);
  const soundOnRef = useRef(soundOn);
  const speakRef = useRef(null);

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  const loadTranscript = useCallback(
    async (sessionId) => {
      setTranscriptLoading(true);
      try {
        const data = await api(`/live-sessions/${sessionId}/transcript`);
        setTranscript(data);
        setSearchParams({ session: sessionId }, { replace: true });
      } catch (err) {
        toast.error(err.message || "Could not load that transcript.", err.problems);
      } finally {
        setTranscriptLoading(false);
      }
    },
    [setSearchParams, toast],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [rows, entries] = await Promise.all([
          api("/live-sessions?limit=30"),
          api("/vocabulary").catch(() => []),
        ]);
        if (!active) return;
        setSessions(rows);
        setVocab(entries);

        const requested = searchParams.get("session");
        if (requested) {
          await loadTranscript(requested);
        } else if (canStart) {
          const running = rows.find((row) => row.status === "running" && row.owner_id === user.id);
          if (running) await loadTranscript(running.id);
        }
      } catch (err) {
        if (active) setError(err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // Runs once on mount; subsequent selections are driven by user actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Inference engine status (non-blocking: an offline engine never breaks the page).
  const loadEngineStatus = useCallback(async () => {
    try {
      const status = await api("/inference/status");
      setEngine({ loading: false, labels: {}, words: [], ...status });
    } catch (err) {
      setEngine({
        loading: false,
        available: false,
        words: [],
        labels: {},
        url: "",
        error: err.message || "Could not reach the inference status endpoint.",
      });
    }
  }, []);

  useEffect(() => {
    loadEngineStatus();
  }, [loadEngineStatus]);

  // Stop camera tracks and speech when leaving the page.
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (pauseTimerRef.current) window.clearTimeout(pauseTimerRef.current);
      liveSpeechTokenRef.current += 1;
      stopSpeechPlayback();
    },
    [],
  );

  const speak = useCallback(
    async (text, fallbackText = "") => {
      if (!text) return;
      const token = (liveSpeechTokenRef.current += 1);
      stopSpeechPlayback();

      if (neuralSpeechLikelyAvailable()) {
        const result = await playNeuralSpeech({
          text,
          voice: "women",
          rate: 0.95,
        });
        if (liveSpeechTokenRef.current !== token || result.status === "cancelled") return;
        if (result.status === "started") return;
        // Neural voice unavailable: fall through to the browser fallback below.
      }

      if (!speechSupported()) {
        toast.info("Speech synthesis is not available in this browser.");
        return;
      }
      const synth = window.speechSynthesis;
      const plan = buildSpeechPlan({
        text,
        fallbackText,
        gender: "women",
        voices: listVoices(synth),
      });
      if (plan.unavailable || !plan.text) {
        if (!voiceWarnedRef.current) {
          voiceWarnedRef.current = true;
          toast.info(
            "Natural Urdu speech is unavailable right now. Please try again in a moment.",
          );
        }
        return;
      }
      if (plan.usedFallback && !voiceWarnedRef.current) {
        voiceWarnedRef.current = true;
        toast.info(
          "Natural Urdu speech is unavailable — using the browser's English voice instead.",
        );
      }
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(plan.text);
      utterance.lang = plan.lang;
      utterance.rate = 0.95;
      if (plan.voice) utterance.voice = plan.voice;
      synth.speak(utterance);
    },
    [toast],
  );

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera({ status: "off", error: null });
  }, []);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera({
        status: "error",
        error: "Camera access needs a secure context (HTTPS or localhost) and a modern browser.",
      });
      return;
    }
    setCamera({ status: "requesting", error: null });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCamera({ status: "on", error: null });
    } catch (err) {
      const message =
        err?.name === "NotAllowedError"
          ? "Camera permission was denied. You can still use the simulation buttons without a camera."
          : err?.name === "NotFoundError"
            ? "No camera was found on this device."
            : "The camera could not be started in this browser.";
      setCamera({ status: "error", error: message });
    }
  }, []);

  const activeSession = transcript?.session || null;
  transcriptRef.current = transcript;
  speakRef.current = speak;
  const isRunning = activeSession?.status === "running";
  const canControl = Boolean(
    isRunning && activeSession && canStop && (activeSession.owner_id === user.id || user.role === "developer"),
  );
  const hasOwnRunning = sessions.some((row) => row.status === "running" && row.owner_id === user.id);
  const engineAvailable = engine.available;
  const engineError = engine.error;

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, []);

  const refreshLivePreview = useCallback(async () => {
    const entries = pendingRef.current;
    const seq = (previewSeqRef.current += 1);
    if (entries.length === 0) {
      setLivePreview(null);
      return;
    }
    try {
      const result = await api("/inference/sentence", {
        method: "POST",
        body: {
          candidates: entries.map((entry) => entry.top.map((item) => ({ word: item.word, prob: item.prob }))),
          use_krr: true,
        },
      });
      if (previewSeqRef.current !== seq || pendingRef.current.length === 0) return;
      setLivePreview({
        en: result.en || "",
        ur: result.ur || "",
        valid: Boolean(result.valid),
        frame: result.frame || null,
        reranked: Boolean(result.reranked),
      });
    } catch {
      // Sentence preview is best-effort; recording the event reports engine errors.
    }
  }, []);

  const finalizePending = useCallback(
    (sessionId) => {
      clearPauseTimer();
      if (finalizeInFlightRef.current) return finalizeInFlightRef.current;
      const session = transcriptRef.current?.session;
      if (!session || session.id !== sessionId || session.status !== "running") return Promise.resolve();
      const snapshot = pendingRef.current;
      if (snapshot.length === 0) return Promise.resolve();

      setFinalizing(true);
      const run = (async () => {
        try {
          const candidates = snapshot.map((entry) =>
            entry.top.map((item) => ({ word: item.word, prob: item.prob })),
          );
          const created = await api(`/live-sessions/${sessionId}/recognize`, {
            method: "POST",
            body: { candidates, spoken: Boolean(soundOnRef.current) },
          });
          const event = {
            id: created.id,
            gloss_output: created.gloss_output,
            confidence: created.confidence,
            outcome: created.outcome,
            created_at: created.created_at,
            urdu_text: created.urdu_text || null,
            english_text: created.english_text || null,
            spoken: Boolean(created.spoken),
            timings: created.timings || {},
          };
          setTranscript((prev) =>
            prev && prev.session.id === sessionId ? { ...prev, events: [...prev.events, event] } : prev,
          );
          const remaining = pendingRef.current.filter((entry) => !snapshot.includes(entry));
          pendingRef.current = remaining;
          setPendingWords(remaining);
          if (remaining.length === 0) {
            previewSeqRef.current += 1;
            setLivePreview(null);
            setLastDetected([]);
          } else {
            refreshLivePreview();
          }
          if (created.outcome === "accepted" && created.urdu_text) {
            if (soundOnRef.current) speakRef.current(created.urdu_text, created.english_text || "");
            toast.success("Sign sentence added to the live transcript.");
          } else {
            toast.info(
              created.outcome === "low_confidence"
                ? "Confidence was below the session threshold, so speech output was withheld (FR-08)."
                : "The recognised signs did not match a known sentence, so no speech was produced.",
            );
          }
        } catch (err) {
          toast.error(err.message, err.problems);
        } finally {
          finalizeInFlightRef.current = null;
          setFinalizing(false);
        }
      })();
      finalizeInFlightRef.current = run;
      return run;
    },
    [clearPauseTimer, refreshLivePreview, toast],
  );

  const scheduleFinalize = useCallback(
    (sessionId) => {
      clearPauseTimer();
      pauseTimerRef.current = window.setTimeout(() => {
        pauseTimerRef.current = null;
        if (signingRef.current) {
          scheduleFinalize(sessionId);
          return;
        }
        finalizePending(sessionId);
      }, LIVE_PAUSE_MS);
    },
    [clearPauseTimer, finalizePending],
  );

  const handleLiveDetection = useCallback(
    (detected, sessionId) => {
      const top = (detected || [])
        .map((item) => ({ word: String(item.word || "").toLowerCase(), prob: Number(item.prob) || 0 }))
        .filter((item) => item.word)
        .slice(0, 3);
      if (top.length === 0) return;
      setLastDetected(top);
      if (pendingRef.current.length >= LIVE_MAX_WORDS) {
        toast.info("A sentence holds at most 8 signs. Wait a moment or press “Send now”.");
        return;
      }
      pendingRef.current = [...pendingRef.current, { top, word: top[0].word, prob: top[0].prob }];
      setPendingWords(pendingRef.current);
      refreshLivePreview();
      scheduleFinalize(sessionId);
    },
    [refreshLivePreview, scheduleFinalize, toast],
  );

  const clearPending = useCallback(() => {
    clearPauseTimer();
    pendingRef.current = [];
    setPendingWords([]);
    setLastDetected([]);
    setLivePreview(null);
    previewSeqRef.current += 1;
    if (activeSession?.id) {
      api(`/live-sessions/${activeSession.id}/realtime/reset`, { method: "POST" }).catch(() => {});
    }
  }, [activeSession?.id, clearPauseTimer]);

  const retryRealtime = useCallback(() => {
    setRealtime({ status: "idle", signing: false, active: false, error: null });
    setRealtimeRetry((value) => value + 1);
    loadEngineStatus();
  }, [loadEngineStatus]);

  const stopCameraAndFlush = useCallback(async () => {
    const session = transcriptRef.current?.session;
    if (session?.status === "running" && pendingRef.current.length > 0) {
      await finalizePending(session.id);
    }
    stopCamera();
  }, [finalizePending, stopCamera]);

  // Reset pending words when switching sessions or when a session stops.
  useEffect(() => {
    clearPauseTimer();
    pendingRef.current = [];
    setPendingWords([]);
    setLastDetected([]);
    setLivePreview(null);
    previewSeqRef.current += 1;
  }, [activeSession?.id, isRunning, clearPauseTimer]);

  // Stream camera frames to the backend/engine while the camera is on and the session is running.
  useEffect(() => {
    const sessionId = activeSession?.id;
    if (camera.status !== "on" || !isRunning || !canControl || !sessionId) {
      signingRef.current = false;
      setRealtime((prev) =>
        prev.status === "idle" && !prev.signing && !prev.active && !prev.error
          ? prev
          : { status: "idle", signing: false, active: false, error: null },
      );
      return undefined;
    }
    if (!engineAvailable) {
      setRealtime({
        status: "error",
        signing: false,
        active: false,
        error: engineError || "The inference engine is offline.",
      });
      return undefined;
    }

    let cancelled = false;
    let failures = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

    api(`/live-sessions/${sessionId}/realtime/reset`, { method: "POST" }).catch(() => {});
    setRealtime({ status: "running", signing: false, active: false, error: null });

    const loop = async () => {
      while (!cancelled) {
        const tickStart = performance.now();
        const video = videoRef.current;
        if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          const width = 480;
          const height = Math.max(16, Math.round((video.videoHeight / video.videoWidth) * width));
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
          }
          ctx.drawImage(video, 0, 0, width, height);
          const image = canvas.toDataURL("image/jpeg", 0.6);
          try {
            const result = await api(`/live-sessions/${sessionId}/realtime/frame`, {
              method: "POST",
              body: { image },
            });
            if (cancelled) break;
            failures = 0;
            signingRef.current = Boolean(result.signing);
            setRealtime({
              status: "running",
              signing: Boolean(result.signing),
              active: Boolean(result.active),
              error: null,
            });
            if (Array.isArray(result.detected) && result.detected.length > 0) {
              handleLiveDetection(result.detected, sessionId);
            }
          } catch (err) {
            if (cancelled) break;
            if (err.status === 409) {
              setRealtime({
                status: "error",
                signing: false,
                active: false,
                error: "This session is no longer running.",
              });
              break;
            }
            if (err.status === 503) {
              signingRef.current = false;
              setRealtime({
                status: "error",
                signing: false,
                active: false,
                error: err.message || "The inference engine is unavailable.",
              });
              break;
            }
            failures += 1;
            if (failures >= 5) {
              setRealtime({
                status: "error",
                signing: false,
                active: false,
                error: err.message || "Live detection stopped responding.",
              });
              break;
            }
            await sleep(Math.min(1500, 250 * failures));
            continue;
          }
        }
        const elapsed = performance.now() - tickStart;
        await sleep(Math.max(LIVE_FRAME_INTERVAL_MS - elapsed, 20));
      }
    };
    loop();

    return () => {
      cancelled = true;
      signingRef.current = false;
      api(`/live-sessions/${sessionId}/realtime/reset`, { method: "POST" }).catch(() => {});
    };
  }, [
    camera.status,
    isRunning,
    canControl,
    activeSession?.id,
    engineAvailable,
    engineError,
    realtimeRetry,
    handleLiveDetection,
  ]);

  const handleStart = async () => {
    setBusy("start");
    try {
      const session = await api("/live-sessions", {
        method: "POST",
        body: {
          model_version: modelVersion.trim() || "demo-1.0",
          confidence_threshold: threshold,
        },
      });
      setSessions((prev) => [session, ...prev.filter((row) => row.id !== session.id)]);
      setTranscript({ session, events: [] });
      setSearchParams({ session: session.id }, { replace: true });
      simIndexRef.current = 0;
      toast.success("Live session started. Recognition events are now recorded.");
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setBusy(null);
    }
  };

  const handleStop = async () => {
    if (!activeSession) return;
    setBusy("stop");
    try {
      if (pendingRef.current.length > 0) {
        await finalizePending(activeSession.id);
      }
      const updated = await api(`/live-sessions/${activeSession.id}/stop`, { method: "POST" });
      setTranscript((prev) => (prev && prev.session.id === updated.id ? { ...prev, session: updated } : prev));
      setSessions((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      stopCamera();
      liveSpeechTokenRef.current += 1;
      stopSpeechPlayback();
      toast.success("Session stopped. The transcript is saved to your history.");
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setBusy(null);
    }
  };

  const simulate = async (mode = "auto") => {
    const session = transcript?.session;
    if (!session || session.status !== "running" || simulating) return;
    if (mode !== "oov" && vocab.length === 0) {
      toast.info("The vocabulary is empty. Add a sentence before running recognition.");
      return;
    }

    setSimulating(true);
    try {
      const sessionThreshold = session.confidence_threshold;
      let payload;
      let speakable = null;

      if (mode === "low") {
        const entry = vocab[simIndexRef.current % vocab.length];
        const lowConfidence = Number(Math.max(0.12, sessionThreshold - 0.28).toFixed(2));
        payload = {
          gloss_output: entry ? entry.glosses : "UNRECOGNISED",
          confidence: lowConfidence,
          outcome: "low_confidence",
          spoken: false,
          timings: timingsFor(870, simIndexRef.current),
        };
      } else if (mode === "oov") {
        payload = {
          gloss_output: null,
          confidence: 0.18,
          outcome: "out_of_vocabulary",
          spoken: false,
          timings: timingsFor(640, simIndexRef.current),
        };
      } else {
        const index = simIndexRef.current;
        simIndexRef.current += 1;
        const entry = vocab[index % vocab.length];
        const confidence = SIMULATION_PATTERN[index % SIMULATION_PATTERN.length];
        const accepted = confidence >= sessionThreshold;
        const spoken = accepted && soundOn;
        payload = {
          gloss_output: entry.glosses,
          confidence,
          outcome: accepted ? "accepted" : "low_confidence",
          urdu_text: accepted ? entry.urdu_text : null,
          spoken,
          timings: timingsFor(SIM_LATENCY_ALL[index % SIM_LATENCY_ALL.length], index),
        };
        if (accepted && spoken) {
          speakable = { urdu: entry.urdu_text, fallback: entry.english_text || entry.roman_text || "" };
        }
      }

      const created = await api(`/live-sessions/${session.id}/events`, {
        method: "POST",
        body: payload,
      });

      const event = {
        id: created.id,
        gloss_output: created.gloss_output,
        confidence: created.confidence,
        outcome: created.outcome,
        created_at: created.created_at,
        urdu_text: payload.urdu_text || null,
        english_text: speakable?.fallback || null,
        spoken: Boolean(payload.spoken),
        timings: payload.timings,
      };
      setTranscript((prev) =>
        prev && prev.session.id === session.id ? { ...prev, events: [...prev.events, event] } : prev,
      );

      if (speakable) {
        speak(speakable.urdu, speakable.fallback);
      } else if (payload.outcome !== "accepted") {
        toast.info("Confidence was below the threshold, so speech output was withheld (FR-08).");
      }
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setSimulating(false);
    }
  };

  const toggleEngineWord = (word) => {
    setEngineWords((prev) => {
      if (prev.includes(word)) return prev.filter((item) => item !== word);
      if (prev.length >= 8) {
        toast.info("The KRR engine accepts at most 8 words per sentence.");
        return prev;
      }
      return [...prev, word];
    });
    setEngineResult(null);
  };

  const removeEngineWord = (index) => {
    setEngineWords((prev) => prev.filter((_, i) => i !== index));
    setEngineResult(null);
  };

  const buildSentence = async () => {
    if (engineWords.length === 0) return;
    setEngineBusy("sentence");
    try {
      const result = await api("/inference/interpret", {
        method: "POST",
        body: { words: engineWords },
      });
      setEngineResult(result);
    } catch (err) {
      toast.error(err.message, err.problems);
      if (err.status === 503) setEngine((prev) => ({ ...prev, available: false, error: err.message }));
    } finally {
      setEngineBusy(null);
    }
  };

  const recordWithEngine = async () => {
    const session = transcript?.session;
    if (!session || session.status !== "running" || engineWords.length === 0) return;
    setEngineBusy("record");
    try {
      const candidates = engineWords.map((word) => [{ word, prob: 0.92 }]);
      const created = await api(`/live-sessions/${session.id}/recognize`, {
        method: "POST",
        body: { candidates, spoken: Boolean(soundOn) },
      });
      const event = {
        id: created.id,
        gloss_output: created.gloss_output,
        confidence: created.confidence,
        outcome: created.outcome,
        created_at: created.created_at,
        urdu_text: created.urdu_text || null,
        english_text: created.english_text || null,
        spoken: Boolean(created.outcome === "accepted" && soundOn),
        timings: created.timings || {},
      };
      setTranscript((prev) =>
        prev && prev.session.id === session.id ? { ...prev, events: [...prev.events, event] } : prev,
      );
      setEngineResult({
        en: created.outcome === "accepted" ? created.english_text || "" : "",
        ur: created.outcome === "accepted" ? created.urdu_text || "" : "",
        valid: created.valid,
        frame: created.frame,
        reranked: created.reranked,
        unused: [],
        warnings: [],
      });
      if (created.outcome === "accepted" && created.urdu_text) {
        if (soundOn) speak(created.urdu_text, created.english_text || "");
        toast.success("Engine sentence recorded in the live transcript.");
      } else {
        toast.info("The engine result was below the confidence threshold, so speech was withheld (FR-08).");
      }
    } catch (err) {
      toast.error(err.message, err.problems);
      if (err.status === 503) setEngine((prev) => ({ ...prev, available: false, error: err.message }));
    } finally {
      setEngineBusy(null);
    }
  };

  const events = transcript?.events || [];
  const stats = useMemo(() => {
    const accepted = events.filter((event) => event.outcome === "accepted");
    const withheld = events.length - accepted.length;
    const avgConfidence = events.length
      ? events.reduce((sum, event) => sum + (Number(event.confidence) || 0), 0) / events.length
      : null;
    const latencies = events.map((event) => totalLatency(event.timings)).filter((value) => value > 0);
    const avgLatency = latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : null;
    return { accepted: accepted.length, withheld, avgConfidence, avgLatency };
  }, [events]);

  if (loading) {
    return (
      <div className="page">
        <LoadingBlock label="Loading live workspace…" />
      </div>
    );
  }

  return (
    <div className="page">
      <ErrorBanner error={error} onRetry={() => window.location.reload()} />

      {!canStart && (
        <Banner tone="info" icon="eye" title="Read-only reviewer view">
          Your role can review live sessions and transcripts, but only Signers, Data Collectors and Developers can start
          or control a session.
        </Banner>
      )}

      <div className="live-grid">
        <div className="live-main">
          <section className="card stage-card">
            <div className="stage-header">
              <div>
                <h3 className="card-title">Live capture stage</h3>
                <p className="card-subtitle">
                  Camera frames go only to your local backend and PSL engine for landmark extraction and classification;
                  nothing is sent to third-party servers.
                </p>
              </div>
              <div className="stage-badges">
                {isRunning ? (
                  <span className="live-indicator">
                    <span className="live-dot" /> Live
                  </span>
                ) : (
                  <StatusBadge
                    status={activeSession?.status || "stopped"}
                    label={activeSession ? undefined : "No session selected"}
                  />
                )}
                {isRunning && camera.status === "on" && canControl && (
                  <span
                    className={cx(
                      "pill",
                      realtime.status === "running" ? (realtime.signing ? "pill-warn" : "pill-ok") : "pill-warn",
                    )}
                  >
                    <Icon name="activity" size={13} />
                    {realtime.status === "running"
                      ? realtime.signing
                        ? "Signing"
                        : "Listening"
                      : realtime.status === "error"
                        ? "Detection off"
                        : "Detecting…"}
                  </span>
                )}
                {activeSession && <span className="pill pill-neutral">Model {activeSession.model_version}</span>}
              </div>
            </div>

            <div className={cx("stage-viewport", camera.status === "on" && "camera-on")}>
              <video ref={videoRef} className="stage-video" playsInline muted />
              {camera.status !== "on" && (
                <div className="stage-placeholder">
                  <span className="stage-placeholder-icon">
                    {camera.status === "requesting" ? <Spinner size={26} /> : <Icon name="camera" size={34} />}
                  </span>
                  <strong>
                    {camera.status === "requesting" ? "Waiting for camera permission…" : "Camera preview is off"}
                  </strong>
                  <p>
                    Enable your camera to detect signs in real time, or use the simulation controls below to walk
                    through the recognition pipeline without a camera.
                  </p>
                  {camera.status === "error" && <span className="stage-camera-error">{camera.error}</span>}
                  <div className="stage-placeholder-actions">
                    {camera.status !== "on" && camera.status !== "requesting" && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={startCamera}>
                        <Icon name="camera" size={15} /> Enable camera
                      </button>
                    )}
                    {camera.status === "on" && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={stopCameraAndFlush}>
                        <Icon name="x" size={15} /> Stop camera
                      </button>
                    )}
                  </div>
                </div>
              )}
              {camera.status === "on" && (
                <div className="stage-overlay-bottom">
                  <span className="pill pill-dark">
                    <Icon name="camera" size={13} />{" "}
                    {isRunning && canControl && realtime.status === "running"
                      ? "Live detection · local engine"
                      : "Camera preview"}
                  </span>
                  <button type="button" className="btn btn-dark btn-sm" onClick={stopCameraAndFlush}>
                    <Icon name="x" size={14} /> Stop camera
                  </button>
                </div>
              )}
              {isRunning && (
                <div className="stage-frame-corners" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>

            {camera.status === "on" && isRunning && canControl && (
              <div className="live-detect" aria-live="polite">
                <div className="live-detect-head">
                  <span
                    className={cx(
                      "pill",
                      realtime.status === "running" ? (realtime.signing ? "pill-warn" : "pill-ok") : "pill-warn",
                    )}
                  >
                    <Icon name="activity" size={13} />
                    {realtime.status === "running"
                      ? realtime.signing
                        ? "Signing — finish, then lower both hands"
                        : realtime.active
                          ? "Hand detected — keep signing"
                          : "Listening for a sign…"
                      : realtime.status === "error"
                        ? "Detection unavailable"
                        : "Starting detection…"}
                  </span>
                  {realtime.status === "running" && lastDetected.length > 0 && (
                    <span className="live-top3">
                      Last sign: {lastDetected.map((item) => `${item.word} ${percent(item.prob)}`).join(" · ")}
                    </span>
                  )}
                </div>

                {realtime.status === "error" ? (
                  <>
                    <Banner tone="warn" icon="alert" title="Real-time detection is not running">
                      {realtime.error || "The inference engine is unavailable."} Run <code>run_engine.ps1</code> from
                      the project root; if camera detection packages are missing, run <code>setup.bat</code> once in{" "}
                      <code>psl_prototype_final\psl_prototype</code>. The simulator below still works.
                    </Banner>
                    <div className="engine-actions">
                      <button type="button" className="btn btn-outline btn-sm" onClick={retryRealtime}>
                        <Icon name="refresh" size={14} /> Retry detection
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="live-pending">
                      <div className="live-pending-words">
                        {pendingWords.length === 0 ? (
                          <span className="hint">
                            Sign one word, then lower both hands. Pause briefly after your last sign to build and record
                            the sentence.
                          </span>
                        ) : (
                          pendingWords.map((entry, index) => (
                            <span
                              className="gloss-chip"
                              key={`${entry.word}-${index}`}
                              title={`Top candidate ${percent(entry.prob)}`}
                            >
                              {entry.word.toUpperCase()}
                              <small> {percent(entry.prob)}</small>
                            </span>
                          ))
                        )}
                      </div>
                      {pendingWords.length > 0 && (
                        <div className="engine-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => activeSession && finalizePending(activeSession.id)}
                            disabled={finalizing}
                          >
                            {finalizing ? <Spinner size={14} /> : <Icon name="layers" size={14} />} Send now
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={clearPending}
                            disabled={finalizing}
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                    {(livePreview?.en || livePreview?.ur) && (
                      <div className="live-preview">
                        <span className="engine-result-label">Sentence preview</span>
                        <strong>{livePreview.en || "—"}</strong>
                        <span className="urdu live-preview-urdu" lang="ur" dir="rtl">
                          {livePreview.ur || "—"}
                        </span>
                      </div>
                    )}
                    {pendingWords.length > 0 && (
                      <p className="hint">
                        Recorded automatically after a short pause. Below-threshold results are logged without speech
                        (FR-08).
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {isRunning && canControl && (
              <div className="sim-bar">
                <div className="sim-bar-copy">
                  <strong>Simulate a signed sentence</strong>
                  <small>
                    Cycles through {vocab.length} vocabulary sentences with varied confidence so you can demonstrate
                    accepted, low-confidence and out-of-vocabulary behaviour.
                  </small>
                </div>
                <div className="sim-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => simulate("auto")}
                    disabled={simulating}
                  >
                    {simulating ? <Spinner size={14} /> : <Icon name="play" size={14} />} Simulate sign
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => simulate("low")}
                    disabled={simulating}
                  >
                    <Icon name="alert" size={14} /> Low confidence
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => simulate("oov")}
                    disabled={simulating}
                  >
                    <Icon name="x" size={14} /> Unknown sign
                  </button>
                </div>
              </div>
            )}

            {isRunning && !canControl && (
              <Banner tone="info" icon="eye">
                You are viewing another user's session. Simulation and stop controls are disabled.
              </Banner>
            )}
          </section>

          <section className="card transcript-card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Transcript</h3>
                <p className="card-subtitle">
                  Accepted segments produce Urdu text and optional speech. Low-confidence segments never produce speech
                  (FR-08).
                </p>
              </div>
              <button
                type="button"
                className={cx("btn btn-sm", soundOn ? "btn-outline" : "btn-ghost")}
                onClick={() => setSoundOn((value) => !value)}
                aria-pressed={soundOn}
                title="Speak accepted Urdu text with the browser's speech synthesis"
              >
                <Icon name={soundOn ? "volume" : "volumeOff"} size={15} /> Speech {soundOn ? "on" : "off"}
              </button>
            </div>

            {events.length > 0 && (
              <div className="transcript-stats">
                <span className="pill pill-ok">
                  <Icon name="check" size={13} /> {stats.accepted} accepted
                </span>
                <span className="pill pill-warn">
                  <Icon name="alert" size={13} /> {stats.withheld} withheld
                </span>
                <span className="pill pill-neutral">Avg confidence {percent(stats.avgConfidence ?? 0)}</span>
                <span className="pill pill-neutral">
                  Avg latency {stats.avgLatency ? `${Math.round(stats.avgLatency)} ms` : "—"}
                </span>
              </div>
            )}

            {transcriptLoading ? (
              <LoadingBlock label="Loading transcript…" />
            ) : !transcript ? (
              <EmptyState
                icon="video"
                title={canStart ? "Start a session to begin" : "Select a session from the history"}
                text={
                  canStart
                    ? "Choose a confidence threshold and start a live session. Recognised segments will appear here in real time."
                    : "Choose a session on the right to read its Urdu transcript and timing breakdown."
                }
              />
            ) : events.length === 0 ? (
              <EmptyState
                icon="activity"
                title={isRunning ? "Listening for signs…" : "No recognition events in this session"}
                text={
                  isRunning
                    ? "Sign in front of the camera — recognised signs are recorded automatically after a short pause — or press “Simulate sign” to run a sample through the pipeline."
                    : "This session ended without any recorded recognition events."
                }
              />
            ) : (
              <ol className="transcript-list">
                {events.map((event) => (
                  <TranscriptEvent key={event.id} event={event} onSpeak={speak} soundOn={soundOn} />
                ))}
              </ol>
            )}
          </section>
        </div>

        <aside className="live-side">
          {canStart && (
            <section className="card">
              <div className="card-header">
                <h3 className="card-title">Session control</h3>
              </div>

              {isRunning && activeSession ? (
                <div className="control-running">
                  <div className="control-meta">
                    <span>Status</span>
                    <StatusBadge status={activeSession.status} />
                  </div>
                  <div className="control-meta">
                    <span>Started</span>
                    <strong>{formatDate(activeSession.started_at)}</strong>
                  </div>
                  <div className="control-meta">
                    <span>Confidence threshold</span>
                    <strong>{percent(activeSession.confidence_threshold)}</strong>
                  </div>
                  <div className="control-meta">
                    <span>Model</span>
                    <strong>{activeSession.model_version}</strong>
                  </div>
                  <div className="control-meta">
                    <span>Events recorded</span>
                    <strong>{events.length}</strong>
                  </div>
                  {canControl && (
                    <button
                      type="button"
                      className="btn btn-danger btn-block"
                      onClick={handleStop}
                      disabled={busy === "stop"}
                    >
                      {busy === "stop" ? <Spinner size={15} /> : <Icon name="stop" size={15} />}
                      {busy === "stop" ? "Stopping…" : "Stop session"}
                    </button>
                  )}
                  <p className="hint">
                    Stopping ends capture, saves the transcript and turns the local camera off.
                  </p>
                </div>
              ) : (
                <div className="form-stack">
                  <div className="field">
                    <label htmlFor="live-threshold">
                      Confidence threshold <span className="range-value">{percent(threshold)}</span>
                    </label>
                    <input
                      id="live-threshold"
                      type="range"
                      min="0.5"
                      max="0.95"
                      step="0.05"
                      value={threshold}
                      onChange={(event) => setThreshold(Number(event.target.value))}
                      className="range"
                    />
                    <span className="hint">
                      Segments below {percent(threshold)} are marked low confidence and are never spoken (FR-08).
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor="live-model">Model version label</label>
                    <input
                      id="live-model"
                      className="input"
                      type="text"
                      value={modelVersion}
                      maxLength={60}
                      onChange={(event) => setModelVersion(event.target.value)}
                      placeholder="demo-1.0"
                    />
                  </div>
                  {hasOwnRunning && (
                    <Banner tone="warn" icon="alert">
                      A live session is already running on your account. Stop it or open it from the history below.
                    </Banner>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-block btn-lg"
                    onClick={handleStart}
                    disabled={busy === "start" || hasOwnRunning}
                  >
                    {busy === "start" ? <Spinner size={16} /> : <Icon name="play" size={16} />}
                    {busy === "start" ? "Starting…" : "Start live session"}
                  </button>
                  <p className="hint">Starting a session is recorded in the audit log with your account and IP address.</p>
                </div>
              )}
            </section>
          )}

          <section className="card engine-card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Inference engine</h3>
                <p className="card-subtitle">
                  PSL prototype KRR engine · <code>psl_prototype_final</code>
                </p>
              </div>
              <span
                className={cx(
                  "pill",
                  engine.loading ? "pill-neutral" : engine.available ? "pill-ok" : "pill-warn",
                )}
              >
                {engine.loading ? "Checking…" : engine.available ? "Online" : "Offline"}
              </span>
            </div>

            {engine.available ? (
              <>
                <p className="hint">
                  With the camera on, the engine classifies signed words automatically and sends them here. You can also
                  tap words in signing order (up to 8) to build a sentence by hand — useful for signs without camera
                  training clips such as salam, thanks, water and goodbye.
                </p>
                <div className="engine-chips" role="group" aria-label="Engine vocabulary">
                  {engine.words.map((word) => {
                    const selected = engineWords.includes(word);
                    const full = engineWords.length >= 8 && !selected;
                    return (
                      <button
                        key={word}
                        type="button"
                        className={cx("engine-chip", selected && "is-selected")}
                        onClick={() => toggleEngineWord(word)}
                        disabled={full}
                        aria-pressed={selected}
                      >
                        <span>{word}</span>
                        {engine.labels?.[word]?.urdu ? (
                          <span className="engine-chip-urdu urdu" lang="ur" dir="rtl">
                            {engine.labels[word].urdu}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div className="engine-build">
                  <div className="engine-build-words" aria-live="polite">
                    {engineWords.length === 0 ? (
                      <span className="hint">No words selected yet.</span>
                    ) : (
                      engineWords.map((word, index) => (
                        <button
                          key={`${word}-${index}`}
                          type="button"
                          className="engine-token"
                          onClick={() => removeEngineWord(index)}
                          title={`Remove ${word}`}
                          aria-label={`Remove ${word}`}
                        >
                          {word} <Icon name="x" size={12} />
                        </button>
                      ))
                    )}
                  </div>
                  <div className="engine-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={buildSentence}
                      disabled={engineWords.length === 0 || engineBusy !== null}
                    >
                      {engineBusy === "sentence" ? <Spinner size={14} /> : <Icon name="activity" size={14} />}
                      Build sentence
                    </button>
                    {isRunning && canControl && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={recordWithEngine}
                        disabled={engineWords.length === 0 || engineBusy !== null}
                      >
                        {engineBusy === "record" ? <Spinner size={14} /> : <Icon name="layers" size={14} />}
                        Record in session
                      </button>
                    )}
                    {engineWords.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setEngineWords([]);
                          setEngineResult(null);
                        }}
                        disabled={engineBusy !== null}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {engineResult && (
                  <div className="engine-result" aria-live="polite">
                    <div className="engine-result-line">
                      <span className="engine-result-label">English</span>
                      <strong>{engineResult.en || "—"}</strong>
                    </div>
                    <div className="engine-result-line">
                      <span className="engine-result-label">Urdu</span>
                      <span className="urdu engine-result-urdu" lang="ur" dir="rtl">
                        {engineResult.ur || "—"}
                      </span>
                    </div>
                    <div className="engine-result-meta">
                      <span className="pill pill-neutral">frame {engineResult.frame || "—"}</span>
                      {engineResult.valid ? (
                        <span className="pill pill-ok">
                          <Icon name="check" size={12} /> valid sentence
                        </span>
                      ) : (
                        <span className="pill pill-warn">word list only</span>
                      )}
                      {engineResult.reranked && <span className="pill pill-ok">KRR re-ranked</span>}
                      {engineResult.unused?.length > 0 && (
                        <span className="pill pill-neutral">unused: {engineResult.unused.join(", ")}</span>
                      )}
                    </div>
                    {engineResult.warnings?.length > 0 && (
                      <p className="hint">{engineResult.warnings.join(" ")}</p>
                    )}
                  </div>
                )}
                {!isRunning && (
                  <p className="hint">Start or open a running session to record the engine sentence in the transcript.</p>
                )}
              </>
            ) : (
              <div className="engine-offline">
                <Banner tone={engine.loading ? "info" : "warn"} icon="info">
                  {engine.loading
                    ? "Checking whether the inference engine is reachable…"
                    : engine.error || "The inference engine is offline."}
                </Banner>
                {engine.url && (
                  <p className="hint">
                    Expected at <code>{engine.url}</code>. Run <code>run_engine.ps1</code> from the
                    project root to start it.
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Session history</h3>
                <p className="card-subtitle">
                  {can("session:read_all") ? "All recent sessions." : "Sessions from your account."}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                title="Refresh session list"
                aria-label="Refresh session list"
                onClick={async () => {
                  try {
                    const rows = await api("/live-sessions?limit=30");
                    setSessions(rows);
                  } catch (err) {
                    toast.error(err.message);
                  }
                }}
              >
                <Icon name="refresh" size={16} />
              </button>
            </div>

            {sessions.length === 0 ? (
              <EmptyState
                icon="video"
                title="No sessions yet"
                text="Sessions appear here as soon as they are started."
              />
            ) : (
              <ul className="history-list">
                {sessions.map((session) => (
                  <li key={session.id}>
                    <button
                      type="button"
                      className={cx("history-item", activeSession?.id === session.id && "active")}
                      onClick={() => loadTranscript(session.id)}
                    >
                      <span className="history-main">
                        <strong>Model {session.model_version}</strong>
                        <small>
                          {formatDate(session.started_at)} · threshold {percent(session.confidence_threshold)}
                        </small>
                      </span>
                      <StatusBadge status={session.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card tip-card">
            <h4>
              <Icon name="info" size={16} /> How the demo pipeline behaves
            </h4>
            <ul>
              <li>With the camera on, frames stream to the local PSL engine, which segments each sign and returns its top-3 words.</li>
              <li>Recognised signs accumulate into a sentence and are recorded after a short pause, or immediately with “Send now”.</li>
              <li>Above-threshold results show Urdu text and can be spoken aloud; low-confidence or unknown results are logged but never spoken (FR-08).</li>
              <li>Every event stores per-stage timings so the ≤ 2 s target (NFR-01) can be checked.</li>
              <li>
                Run <code>setup.bat</code> once in <code>psl_prototype_final\psl_prototype</code> to install the camera
                detection packages; <code>run_engine.ps1</code> then uses that engine virtualenv automatically.
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}

function TranscriptEvent({ event, onSpeak, soundOn }) {
  const accepted = event.outcome === "accepted";
  const glosses = glossChips(event.gloss_output);
  const latency = totalLatency(event.timings);
  const tone = accepted ? "ok" : event.outcome === "low_confidence" ? "warn" : "neutral";

  return (
    <li className={cx("transcript-item", `outcome-${event.outcome}`)}>
      <div className="transcript-item-head">
        <div className="transcript-meta">
          <span className="transcript-time">{formatTime(event.created_at)}</span>
          <span className={cx("pill", `pill-${tone}`)}>
            {accepted ? "Accepted" : event.outcome === "low_confidence" ? "Low confidence" : "Out of vocabulary"}
          </span>
          {accepted && event.spoken && (
            <span className="pill pill-teal">
              <Icon name="volume" size={12} /> Spoken
            </span>
          )}
        </div>
        <span className="transcript-confidence">
          <span className="confidence-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((event.confidence || 0) * 100)}%` }} />
          </span>
          {percent(event.confidence || 0)} confidence
        </span>
      </div>

      {glosses.length > 0 ? (
        <div className="gloss-row">
          {glosses.map((gloss, index) => (
            <span className="gloss-chip" key={`${gloss}-${index}`}>
              {gloss}
            </span>
          ))}
        </div>
      ) : (
        <div className="gloss-row">
          <span className="gloss-chip gloss-chip-muted">NO MATCHING SENTENCE</span>
        </div>
      )}

      {accepted && event.urdu_text ? (
        <div className="transcript-urdu-wrap">
          <p className="transcript-urdu urdu" lang="ur" dir="rtl">
            {event.urdu_text}
          </p>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => onSpeak(event.urdu_text, event.english_text || "")}
            title="Speak this Urdu sentence"
          >
            <Icon name="volume" size={15} /> Speak
          </button>
        </div>
      ) : (
        <p className="transcript-withheld">
          <Icon name="volumeOff" size={15} />
          {event.outcome === "low_confidence"
            ? "Confidence is below the session threshold — Urdu output withheld and speech suppressed."
            : "Sign does not match a known vocabulary sentence — no speech produced."}
        </p>
      )}

      {event.spoken && !soundOn && (
        <p className="transcript-note">Speech output is muted in this view; press Speak to play it again.</p>
      )}

      {latency > 0 && (
        <div className="transcript-timings">
          {Object.entries(event.timings).map(([stage, ms]) => (
            <span key={stage}>
              {stage} <strong>{Math.round(ms)} ms</strong>
            </span>
          ))}
          <span className={cx("timing-total", latency > 2000 && "timing-over")}>
            total <strong>{Math.round(latency)} ms</strong>
          </span>
        </div>
      )}
    </li>
  );
}
