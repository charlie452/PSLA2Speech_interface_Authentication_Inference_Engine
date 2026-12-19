import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../components/Icon.jsx";
import {
  Banner,
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  Spinner,
  StatCard,
  StatusBadge,
} from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { api } from "../lib/api.js";
import { cx, formatDate, formatDuration } from "../lib/format.js";
import { DOMAIN_LABELS } from "../lib/permissions.js";

const DEFAULT_SCOPE = "PSL2Speech dataset recording";

export default function DatasetPage() {
  const { user, can } = useAuth();
  const toast = useToast();

  const isSigner = user.role === "signer";
  const canCollect = can("dataset:write");
  const canReadSamples = can("dataset:read");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Reviewer / collector workspace
  const [signers, setSigners] = useState([]);
  const [vocab, setVocab] = useState([]);
  const [samples, setSamples] = useState([]);
  const [consents, setConsents] = useState({});

  // Signer workspace
  const [ownConsent, setOwnConsent] = useState(null);
  const [ownForm, setOwnForm] = useState({ scope: DEFAULT_SCOPE, video_allowed: false });
  const [ownBusy, setOwnBusy] = useState(false);

  // Consent modal + withdrawal confirmation
  const [consentModal, setConsentModal] = useState(null);
  const [consentForm, setConsentForm] = useState({ scope: DEFAULT_SCOPE, video_allowed: false });
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState(null);
  const [withdrawTarget, setWithdrawTarget] = useState(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);

  // Sample capture form
  const [capture, setCapture] = useState({
    signerId: "",
    sentenceId: "",
    durationMs: 1800,
    landmarkFile: "",
    hasVideo: false,
    quality: "accepted",
  });
  const [captureBusy, setCaptureBusy] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isSigner) {
        const [consent, entries] = await Promise.all([
          api(`/consent/${user.id}`).catch((err) => (err.status === 404 ? null : Promise.reject(err))),
          api("/vocabulary").catch(() => []),
        ]);
        setOwnConsent(consent);
        setVocab(entries);
        return;
      }

      const [signerRows, entries, sampleRows] = await Promise.all([
        api("/signers"),
        api("/vocabulary").catch(() => []),
        canReadSamples ? api("/dataset/samples?limit=200") : Promise.resolve([]),
      ]);
      const consentResults = await Promise.allSettled(signerRows.map((signer) => api(`/consent/${signer.id}`)));
      const map = {};
      consentResults.forEach((result, index) => {
        map[signerRows[index].id] = result.status === "fulfilled" ? result.value : null;
      });

      setSigners(signerRows);
      setVocab(entries);
      setSamples(sampleRows);
      setConsents(map);

      const firstWithConsent = signerRows.find((signer) => map[signer.id] && !map[signer.id].withdrawn_at);
      const firstVerified = entries.find((entry) => entry.review_status === "verified") || entries[0];
      setCapture((prev) => ({
        ...prev,
        signerId:
          prev.signerId && signerRows.some((signer) => signer.id === prev.signerId)
            ? prev.signerId
            : firstWithConsent?.id || signerRows[0]?.id || "",
        sentenceId:
          prev.sentenceId && entries.some((entry) => entry.id === prev.sentenceId)
            ? prev.sentenceId
            : firstVerified?.id || "",
      }));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [canReadSamples, isSigner, user.id]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const activeConsentFor = useCallback(
    (signerId) => {
      const consent = consents[signerId];
      return consent && !consent.withdrawn_at ? consent : null;
    },
    [consents],
  );

  const signerById = useMemo(() => Object.fromEntries(signers.map((signer) => [signer.id, signer])), [signers]);
  const sentenceById = useMemo(() => Object.fromEntries(vocab.map((entry) => [entry.id, entry])), [vocab]);

  const activeConsentCount = signers.filter((signer) => activeConsentFor(signer.id)).length;
  const acceptedSamples = samples.filter((sample) => sample.quality_status === "accepted").length;
  const videoSamples = samples.filter((sample) => sample.has_video).length;

  const selectedConsent = activeConsentFor(capture.signerId);
  const selectedSentence = sentenceById[capture.sentenceId] || null;
  const selectedSigner = signerById[capture.signerId] || null;

  // ---------------------------------------------------------------- signer handlers
  const grantOwnConsent = async (event) => {
    event.preventDefault();
    setOwnBusy(true);
    try {
      const created = await api("/consent", {
        method: "POST",
        body: {
          signer_id: user.id,
          scope: ownForm.scope.trim() || DEFAULT_SCOPE,
          video_allowed: ownForm.video_allowed,
        },
      });
      setOwnConsent(created);
      toast.success("Consent recorded. A data collector can now capture samples you agree to.");
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setOwnBusy(false);
    }
  };

  // ---------------------------------------------------------------- collector handlers
  const openConsentModal = (signer) => {
    setConsentModal(signer);
    setConsentForm({ scope: DEFAULT_SCOPE, video_allowed: false });
    setConsentError(null);
  };

  const submitConsent = async (event) => {
    event.preventDefault();
    if (!consentModal) return;
    setConsentBusy(true);
    setConsentError(null);
    try {
      const created = await api("/consent", {
        method: "POST",
        body: {
          signer_id: consentModal.id,
          scope: consentForm.scope.trim() || DEFAULT_SCOPE,
          video_allowed: consentForm.video_allowed,
        },
      });
      setConsents((prev) => ({ ...prev, [consentModal.id]: created }));
      toast.success(`Consent recorded for ${consentModal.full_name}.`);
      setCapture((prev) =>
        prev.signerId ? prev : { ...prev, signerId: consentModal.id, hasVideo: false },
      );
      setConsentModal(null);
    } catch (err) {
      setConsentError(err);
    } finally {
      setConsentBusy(false);
    }
  };

  const confirmWithdraw = async () => {
    if (!withdrawTarget) return;
    setWithdrawBusy(true);
    try {
      const { consent, signerId } = withdrawTarget;
      const updated = await api(`/consent/${consent.id}/withdraw`, { method: "POST" });
      if (isSigner) {
        setOwnConsent(updated);
        toast.info("Consent withdrawn. Any future recording for your account is blocked.");
      } else {
        setConsents((prev) => ({ ...prev, [signerId]: updated }));
        setCapture((prev) => (prev.signerId === signerId ? { ...prev, hasVideo: false } : prev));
        toast.info("Consent withdrawn. New samples for this signer are now blocked.");
      }
      setWithdrawTarget(null);
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setWithdrawBusy(false);
    }
  };

  const submitSample = async (event) => {
    event.preventDefault();
    if (!capture.signerId || !capture.sentenceId) {
      toast.error("Choose a signer and a sentence first.");
      return;
    }
    if (!selectedConsent) {
      toast.error("No active consent record. Recording is blocked until consent is recorded (FR-18).");
      return;
    }
    if (capture.hasVideo && !selectedConsent.video_allowed) {
      toast.error("This signer did not consent to video storage.");
      return;
    }
    setCaptureBusy(true);
    try {
      const sentenceCode = selectedSentence?.sentence_code || "sentence";
      const landmarkFile =
        capture.landmarkFile.trim() ||
        `data/landmarks/${sentenceCode.toLowerCase()}_${Date.now()}.json`;
      const created = await api("/dataset/samples", {
        method: "POST",
        body: {
          sentence_id: capture.sentenceId,
          signer_id: capture.signerId,
          duration_ms: Number(capture.durationMs),
          landmark_file: landmarkFile,
          has_video: capture.hasVideo,
          quality_status: capture.quality,
        },
      });
      setSamples((prev) => [created, ...prev]);
      setCapture((prev) => ({ ...prev, landmarkFile: "", hasVideo: prev.hasVideo && Boolean(selectedConsent.video_allowed) }));
      toast.success("Sample recorded and linked to the active consent record.");
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setCaptureBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <LoadingBlock label="Loading consent and dataset workspace…" />
      </div>
    );
  }

  // ====================================================================== SIGNER VIEW
  if (isSigner) {
    const consentActive = ownConsent && !ownConsent.withdrawn_at;
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h2>Consent & privacy</h2>
            <p>
              Your consent decides whether data collectors may record samples from your signing. Without an active
              consent record, the server rejects every capture attempt for your account.
            </p>
          </div>
        </div>

        <ErrorBanner error={error} onRetry={loadWorkspace} />

        <div className="dataset-grid">
          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">My consent record</h3>
                <p className="card-subtitle">One active consent record can exist at a time. Withdrawal takes effect immediately.</p>
              </div>
              <StatusBadge
                status={consentActive ? "active" : ownConsent ? "withdrawn" : "none"}
                label={consentActive ? "Active consent" : ownConsent ? "Withdrawn" : "No consent on record"}
              />
            </div>

            {consentActive ? (
              <div className="consent-summary">
                <dl className="detail-list">
                  <div>
                    <dt>Scope</dt>
                    <dd>{ownConsent.scope}</dd>
                  </div>
                  <div>
                    <dt>Granted</dt>
                    <dd>{formatDate(ownConsent.granted_at)}</dd>
                  </div>
                  <div>
                    <dt>Video clips</dt>
                    <dd>
                      {ownConsent.video_allowed ? (
                        <span className="pill pill-ok">Video storage allowed</span>
                      ) : (
                        <span className="pill pill-neutral">Landmark files only</span>
                      )}
                    </dd>
                  </div>
                </dl>
                <Banner tone="ok" icon="check" title="Recording is currently permitted">
                  Data collectors can capture landmark samples for sentences covered by your consent. You can withdraw at
                  any time and new captures will be blocked immediately.
                </Banner>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => setWithdrawTarget({ consent: ownConsent, signerId: user.id })}
                >
                  <Icon name="x" size={15} /> Withdraw my consent
                </button>
              </div>
            ) : (
              <form className="form-stack" onSubmit={grantOwnConsent}>
                {ownConsent?.withdrawn_at && (
                  <Banner tone="warn" icon="alert" title="Your previous consent was withdrawn">
                    Withdrawn {formatDate(ownConsent.withdrawn_at)}. Recording stayed blocked until you grant a new
                    consent below.
                  </Banner>
                )}
                <div className="field">
                  <label htmlFor="own-scope">Consent scope</label>
                  <input
                    id="own-scope"
                    className="input"
                    type="text"
                    value={ownForm.scope}
                    maxLength={255}
                    onChange={(event) => setOwnForm((prev) => ({ ...prev, scope: event.target.value }))}
                  />
                  <span className="hint">Describes what your data may be used for.</span>
                </div>
                <label className={cx("check-card", ownForm.video_allowed && "checked")}>
                  <input
                    type="checkbox"
                    checked={ownForm.video_allowed}
                    onChange={(event) => setOwnForm((prev) => ({ ...prev, video_allowed: event.target.checked }))}
                  />
                  <span>
                    <strong>Allow video clips to be stored</strong>
                    <small>
                      Without this, only hand-landmark files are stored. Video is never required to contribute to the
                      dataset.
                    </small>
                  </span>
                </label>
                <button type="submit" className="btn btn-primary" disabled={ownBusy}>
                  {ownBusy ? <Spinner size={15} /> : <Icon name="shield" size={15} />}
                  {ownBusy ? "Recording consent…" : "Record my consent"}
                </button>
              </form>
            )}
          </section>

          <aside className="dataset-side">
            <section className="card tip-card">
              <h4>
                <Icon name="shield" size={16} /> How your data is protected
              </h4>
              <ul>
                <li>Dataset samples are linked to your account and to the consent record that authorised them.</li>
                <li>Without an active consent record the server returns HTTP 403 and logs the blocked attempt.</li>
                <li>If you do not allow video, any sample marked as video is rejected server-side.</li>
                <li>Recording, withdrawal and blocked attempts are all written to the append-only audit trail.</li>
                <li>Signer accounts cannot browse the stored dataset directly — only collectors, experts and developers can.</li>
              </ul>
            </section>
            <section className="card tip-card">
              <h4>
                <Icon name="book" size={16} /> Sentences that may be recorded
              </h4>
              {vocab.length === 0 ? (
                <p className="hint">No sentences are available yet.</p>
              ) : (
                <ul className="plain-list">
                  {vocab.slice(0, 6).map((entry) => (
                    <li key={entry.id}>
                      <span className="chip-code">{entry.sentence_code}</span>
                      <span className="urdu plain-urdu" lang="ur" dir="rtl">
                        {entry.urdu_text}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {vocab.length > 6 && <p className="hint">and {vocab.length - 6} more sentences…</p>}
            </section>
          </aside>
        </div>

        {withdrawTarget && (
          <ConfirmModal
            title="Withdraw consent?"
            text="New recordings will be blocked immediately. Samples that were already captured stay linked to the withdrawn consent record for audit purposes."
            confirmLabel="Withdraw consent"
            busy={withdrawBusy}
            onConfirm={confirmWithdraw}
            onClose={() => setWithdrawTarget(null)}
          />
        )}
      </div>
    );
  }

  // ============================================================ COLLECTOR / EXPERT / DEV VIEW
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Consent & dataset</h2>
          <p>
            Consent-gated dataset capture for the sentence-level PSL model. Samples can only be recorded against an
            active consent record, and video requires explicit video consent.
          </p>
        </div>
      </div>

      {!canCollect && (
        <Banner tone="info" icon="eye">
          Read-only dataset review. Data Collectors register consent and capture samples; your role can inspect consent
          status and stored samples.
        </Banner>
      )}

      <ErrorBanner error={error} onRetry={loadWorkspace} />

      <section className="stat-grid" aria-label="Dataset summary">
        <StatCard
          icon="users"
          label="Signers with active consent"
          value={`${activeConsentCount}/${signers.length}`}
          hint="capture allowed for these signers"
          tone="teal"
        />
        <StatCard icon="database" label="Dataset samples" value={samples.length} hint={`${acceptedSamples} accepted quality`} tone="blue" />
        <StatCard icon="camera" label="Samples with video" value={videoSamples} hint="require explicit video consent" tone="navy" />
        <StatCard
          icon="book"
          label="Sentences available"
          value={vocab.length}
          hint={`${vocab.filter((entry) => entry.review_status === "verified").length} expert-verified`}
          tone="amber"
        />
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Consent register</h3>
            <p className="card-subtitle">
              Every signer account and its current consent state. A withdrawn or missing consent blocks capture.
            </p>
          </div>
        </div>

        {signers.length === 0 ? (
          <EmptyState
            icon="users"
            title="No signer accounts yet"
            text="A user must register as a Signer before consent can be recorded."
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Signer</th>
                  <th>Consent status</th>
                  <th>Scope & storage</th>
                  <th>Granted / withdrawn</th>
                  {canCollect && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {signers.map((signer) => {
                  const consent = consents[signer.id];
                  const active = Boolean(consent && !consent.withdrawn_at);
                  return (
                    <tr key={signer.id}>
                      <td>
                        <div className="cell-stack">
                          <strong>{signer.full_name}</strong>
                          <span className="cell-sub">{signer.email}</span>
                        </div>
                      </td>
                      <td>
                        <StatusBadge
                          status={active ? "active" : consent ? "withdrawn" : "none"}
                          label={active ? "Active consent" : consent ? "Withdrawn" : "No consent"}
                        />
                      </td>
                      <td>
                        {consent ? (
                          <div className="cell-stack">
                            <span>{consent.scope}</span>
                            <span className={cx("pill", consent.video_allowed ? "pill-ok" : "pill-neutral")}>
                              {consent.video_allowed ? "Landmarks + video" : "Landmarks only"}
                            </span>
                          </div>
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                      <td>
                        {consent ? (
                          <div className="cell-stack">
                            <span>{formatDate(consent.granted_at)}</span>
                            {consent.withdrawn_at && (
                              <span className="cell-sub">Withdrawn {formatDate(consent.withdrawn_at)}</span>
                            )}
                          </div>
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                      {canCollect && (
                        <td>
                          <div className="row-actions">
                            {active ? (
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => setWithdrawTarget({ consent, signerId: signer.id })}
                              >
                                <Icon name="x" size={14} /> Withdraw
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => openConsentModal(signer)}
                              >
                                <Icon name="shield" size={14} /> Record consent
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canCollect && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Capture a dataset sample</h3>
              <p className="card-subtitle">
                In the full stack this form receives landmark files extracted on the signer's device. The consent gate is
                enforced again by the API on every submission.
              </p>
            </div>
          </div>

          {signers.length === 0 || vocab.length === 0 ? (
            <EmptyState
              icon={signers.length === 0 ? "users" : "book"}
              title={signers.length === 0 ? "No signer accounts" : "No vocabulary sentences"}
              text={
                signers.length === 0
                  ? "Register a Signer or ask a developer to promote an account before capturing samples."
                  : "Add at least one sentence to the vocabulary before capturing samples."
              }
            />
          ) : (
            <form className="capture-grid" onSubmit={submitSample}>
              <div className="capture-form">
                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="capture-signer">Signer</label>
                    <select
                      id="capture-signer"
                      className="select"
                      value={capture.signerId}
                      onChange={(event) => {
                        const signerId = event.target.value;
                        const consent = activeConsentFor(signerId);
                        setCapture((prev) => ({
                          ...prev,
                          signerId,
                          hasVideo: prev.hasVideo && Boolean(consent?.video_allowed),
                        }));
                      }}
                    >
                      {signers.map((signer) => {
                        const active = activeConsentFor(signer.id);
                        return (
                          <option key={signer.id} value={signer.id}>
                            {signer.full_name} — {active ? "(consent active)" : "(no active consent)"}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="capture-sentence">Sentence</label>
                    <select
                      id="capture-sentence"
                      className="select"
                      value={capture.sentenceId}
                      onChange={(event) => setCapture((prev) => ({ ...prev, sentenceId: event.target.value }))}
                    >
                      {vocab.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.sentence_code} · {DOMAIN_LABELS[entry.domain] || entry.domain}
                          {entry.review_status === "verified" ? "" : ` (${entry.review_status})`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {!selectedConsent ? (
                  <Banner tone="warn" icon="alert" title="Recording blocked — consent required (FR-18)">
                    {selectedSigner ? selectedSigner.full_name : "The selected signer"} has no active consent record.
                    Record consent above before capturing a sample. The server rejects unconsented captures with HTTP 403
                    and logs the blocked attempt.
                  </Banner>
                ) : (
                  <Banner tone="ok" icon="check" title="Active consent on file">
                    Consent authorised by {selectedSigner?.full_name} on {formatDate(selectedConsent.granted_at)} ·{" "}
                    {selectedConsent.video_allowed ? "video storage allowed" : "landmark files only"}.
                  </Banner>
                )}

                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="capture-quality">Quality decision</label>
                    <select
                      id="capture-quality"
                      className="select"
                      value={capture.quality}
                      onChange={(event) => setCapture((prev) => ({ ...prev, quality: event.target.value }))}
                    >
                      <option value="accepted">Accepted</option>
                      <option value="retake">Retake</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="capture-duration">
                      Clip duration <span className="range-value">{formatDuration(capture.durationMs / 1000)}</span>
                    </label>
                    <input
                      id="capture-duration"
                      type="range"
                      className="range"
                      min="300"
                      max="10000"
                      step="100"
                      value={capture.durationMs}
                      onChange={(event) =>
                        setCapture((prev) => ({ ...prev, durationMs: Number(event.target.value) }))
                      }
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="capture-landmarks">Landmark file path</label>
                  <input
                    id="capture-landmarks"
                    className="input mono-input"
                    type="text"
                    value={capture.landmarkFile}
                    onChange={(event) => setCapture((prev) => ({ ...prev, landmarkFile: event.target.value }))}
                    placeholder="Leave blank to auto-generate, e.g. data/landmarks/greet_01_1730000000.json"
                    maxLength={255}
                  />
                  <span className="hint">Reference to the extracted hand/pose landmark file stored locally.</span>
                </div>

                <label
                  className={cx(
                    "check-card",
                    capture.hasVideo && "checked",
                    (!selectedConsent || !selectedConsent.video_allowed) && "disabled",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={capture.hasVideo}
                    disabled={!selectedConsent || !selectedConsent.video_allowed}
                    onChange={(event) => setCapture((prev) => ({ ...prev, hasVideo: event.target.checked }))}
                  />
                  <span>
                    <strong>Include a video clip with this sample</strong>
                    <small>
                      {!selectedConsent
                        ? "Unavailable until the signer has an active consent record."
                        : selectedConsent.video_allowed
                          ? "Video storage is permitted by this signer's consent."
                          : "Disabled: this signer consented to landmark files only."}
                    </small>
                  </span>
                </label>

                <div className="capture-actions">
                  <button
                    type="submit"
                    className="btn btn-primary btn-lg"
                    disabled={captureBusy || !selectedConsent || !selectedSigner || !selectedSentence}
                  >
                    {captureBusy ? <Spinner size={16} /> : <Icon name="database" size={16} />}
                    {captureBusy ? "Recording sample…" : "Record sample"}
                  </button>
                  <span className="hint">Written to the dataset with the consent record ID and an audit entry.</span>
                </div>
              </div>

              <aside className="capture-preview">
                <span className="capture-preview-label">Selected sentence</span>
                {selectedSentence ? (
                  <>
                    <span className="chip-code">{selectedSentence.sentence_code}</span>
                    <div className="gloss-row gloss-row-sm">
                      {selectedSentence.glosses.split("|").map((gloss, index) => (
                        <span className="gloss-chip" key={`${gloss}-${index}`}>
                          {gloss}
                        </span>
                      ))}
                    </div>
                    <p className="capture-urdu urdu" lang="ur" dir="rtl">
                      {selectedSentence.urdu_text}
                    </p>
                    <StatusBadge
                      status={selectedSentence.review_status}
                      label={
                        selectedSentence.review_status === "verified"
                          ? "Expert-verified"
                          : selectedSentence.review_status === "pending"
                            ? "Awaiting expert review"
                            : "Needs correction"
                      }
                    />
                    {selectedSentence.review_status !== "verified" && (
                      <p className="hint">
                        Capturing samples for unverified sentences is allowed, but prefer expert-verified sentences for
                        training data.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="hint">Choose a sentence to see its gloss sequence and Urdu translation.</p>
                )}
              </aside>
            </form>
          )}
        </section>
      )}

      {canReadSamples && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Stored dataset samples</h3>
              <p className="card-subtitle">Newest first. Each row is permanently tied to the consent that authorised it.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={loadWorkspace}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>

          {samples.length === 0 ? (
            <EmptyState
              icon="database"
              title="No dataset samples yet"
              text="Capture a sample against an active consent record and it will appear here."
            />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Captured</th>
                    <th>Signer</th>
                    <th>Sentence</th>
                    <th>Duration</th>
                    <th>Landmark file</th>
                    <th>Video</th>
                    <th>Quality</th>
                  </tr>
                </thead>
                <tbody>
                  {samples.map((sample) => {
                    const signer = signerById[sample.signer_id];
                    const sentence = sentenceById[sample.sentence_id];
                    return (
                      <tr key={sample.id}>
                        <td>{formatDate(sample.captured_at)}</td>
                        <td>{signer ? signer.full_name : <span className="cell-sub">Unknown signer</span>}</td>
                        <td>
                          {sentence ? (
                            <span className="chip-code">{sentence.sentence_code}</span>
                          ) : (
                            <span className="cell-sub">—</span>
                          )}
                        </td>
                        <td className="nowrap">{formatDuration(sample.duration_ms / 1000)}</td>
                        <td>
                          <span className="mono cell-file" title={sample.landmark_file}>
                            {sample.landmark_file}
                          </span>
                        </td>
                        <td>
                          {sample.has_video ? (
                            <span className="pill pill-info">Video</span>
                          ) : (
                            <span className="pill pill-neutral">Landmarks</span>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={sample.quality_status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {consentModal && (
        <Modal
          title={`Record consent · ${consentModal.full_name}`}
          subtitle="Confirm the signer has given informed consent before capturing any sample from their account."
          onClose={() => !consentBusy && setConsentModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConsentModal(null)} disabled={consentBusy}>
                Cancel
              </button>
              <button type="submit" form="consent-form" className="btn btn-primary" disabled={consentBusy}>
                {consentBusy ? <Spinner size={15} /> : <Icon name="shield" size={15} />}
                {consentBusy ? "Recording…" : "Record consent"}
              </button>
            </>
          }
        >
          <form id="consent-form" className="form-stack" onSubmit={submitConsent}>
            <ErrorBanner error={consentError} />
            <div className="consent-signer">
              <span className="avatar">{consentModal.full_name.slice(0, 1).toUpperCase()}</span>
              <div>
                <strong>{consentModal.full_name}</strong>
                <small>{consentModal.email}</small>
              </div>
            </div>
            <div className="field">
              <label htmlFor="consent-scope">Consent scope</label>
              <input
                id="consent-scope"
                className="input"
                type="text"
                value={consentForm.scope}
                maxLength={255}
                onChange={(event) => setConsentForm((prev) => ({ ...prev, scope: event.target.value }))}
                required
              />
            </div>
            <label className={cx("check-card", consentForm.video_allowed && "checked")}>
              <input
                type="checkbox"
                checked={consentForm.video_allowed}
                onChange={(event) => setConsentForm((prev) => ({ ...prev, video_allowed: event.target.checked }))}
              />
              <span>
                <strong>Signer consented to video storage</strong>
                <small>
                  Leave unchecked for landmark-only consent. Samples marked as video will then be rejected with HTTP 403.
                </small>
              </span>
            </label>
            <p className="hint">This action is recorded in the audit trail with your account, IP address and timestamp.</p>
          </form>
        </Modal>
      )}

      {withdrawTarget && (
        <ConfirmModal
          title="Withdraw consent?"
          text={`New samples for ${
            signerById[withdrawTarget.signerId]?.full_name || "this signer"
          } will be blocked immediately. Existing samples remain linked to the withdrawn consent record for audit purposes.`}
          confirmLabel="Withdraw consent"
          busy={withdrawBusy}
          onConfirm={confirmWithdraw}
          onClose={() => setWithdrawTarget(null)}
        />
      )}
    </div>
  );
}
