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
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await api("/inference/status");
        if (active) setEngine({ loading: false, labels: {}, words: [], ...status });
      } catch (err) {
        if (active) {
          setEngine({
            loading: false,
            available: false,
            words: [],
            labels: {},
            url: "",
            error: err.message || "Could not reach the inference status endpoint.",
          });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Stop camera tracks and speech when leaving the page.
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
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
  const isRunning = activeSession?.status === "running";
  const canControl = Boolean(
    isRunning && activeSession && canStop && (activeSession.owner_id === user.id || user.role === "developer"),
  );
  const hasOwnRunning = sessions.some((row) => row.status === "running" && row.owner_id === user.id);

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
                  Frames stay on this device. Only recognised gloss events and timings are sent to the API.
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
                    Enable your camera for a local preview, or use the simulation controls below to walk through the
                    recognition pipeline without a camera.
                  </p>
                  {camera.status === "error" && <span className="stage-camera-error">{camera.error}</span>}
                  <div className="stage-placeholder-actions">
                    {camera.status !== "on" && camera.status !== "requesting" && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={startCamera}>
                        <Icon name="camera" size={15} /> Enable camera
                      </button>
                    )}
                    {camera.status === "on" && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={stopCamera}>
                        <Icon name="x" size={15} /> Stop camera
                      </button>
                    )}
                  </div>
                </div>
              )}
              {camera.status === "on" && (
                <div className="stage-overlay-bottom">
                  <span className="pill pill-dark">
                    <Icon name="camera" size={13} /> Local preview · nothing uploaded
                  </span>
                  <button type="button" className="btn btn-dark btn-sm" onClick={stopCamera}>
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
                    ? "Sign a sentence in front of the camera, or press “Simulate sign” to run a sample through the pipeline."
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
                  PSL prototype KRR engine · <code>psl_prototype_fixed</code>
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
                  Tap words in signing order (up to 8). The Prolog knowledge base re-ranks and builds an
                  English + Urdu sentence, then records it in a running session.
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
              <li>Above-threshold segments show Urdu text and can be spoken aloud.</li>
              <li>Low-confidence or unknown signs are logged but never spoken.</li>
              <li>Every event stores per-stage timings so the ≤ 2 s target (NFR-01) can be checked.</li>
              <li>
                The backend calls the KRR engine from <code>psl_prototype_fixed</code> to build English + Urdu
                sentences from recognised words; camera classification needs a trained model, so the simulator and
                engine word builder stand in for the classifier.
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
