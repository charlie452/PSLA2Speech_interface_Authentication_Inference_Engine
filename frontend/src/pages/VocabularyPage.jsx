import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../components/Icon.jsx";
import {
  Banner,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  Spinner,
  StatusBadge,
} from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { api } from "../lib/api.js";
import { cx, formatDate } from "../lib/format.js";
import { DOMAIN_LABELS, DOMAIN_OPTIONS } from "../lib/permissions.js";

const STATUS_LABELS = {
  pending: "Pending review",
  verified: "Verified",
  correction: "Needs correction",
};

const STATUS_OPTIONS = ["pending", "verified", "correction"];

function parseGlosses(value) {
  return String(value || "")
    .split(/[,|]/)
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
}

const EMPTY_FORM = { sentence_code: "", glosses: "", urdu_text: "", domain: "greetings" };

export default function VocabularyPage() {
  const { can } = useAuth();
  const toast = useToast();
  const canWrite = can("vocabulary:write");
  const canVerify = can("vocabulary:verify");

  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [correctionNote, setCorrectionNote] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await api("/vocabulary");
      setEntries(rows);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(
    () => ({
      total: entries.length,
      pending: entries.filter((entry) => entry.review_status === "pending").length,
      verified: entries.filter((entry) => entry.review_status === "verified").length,
      correction: entries.filter((entry) => entry.review_status === "correction").length,
    }),
    [entries],
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (domainFilter && entry.domain !== domainFilter) return false;
      if (statusFilter && entry.review_status !== statusFilter) return false;
      if (!query) return true;
      return (
        entry.sentence_code.toLowerCase().includes(query) ||
        entry.glosses.toLowerCase().includes(query) ||
        entry.urdu_text.includes(search.trim()) ||
        (DOMAIN_LABELS[entry.domain] || entry.domain).toLowerCase().includes(query)
      );
    });
  }, [entries, search, domainFilter, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (entry) => {
    setEditing(entry);
    setForm({
      sentence_code: entry.sentence_code,
      glosses: entry.glosses.split("|").join(", "),
      urdu_text: entry.urdu_text,
      domain: entry.domain,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setFormError(null);
    const glosses = parseGlosses(form.glosses);
    if (!editing && !/^[A-Z0-9_-]{2,40}$/.test(form.sentence_code.trim().toUpperCase())) {
      setFormError("Sentence code must be 2–40 characters using A–Z, 0–9, underscore or hyphen.");
      return;
    }
    if (glosses.length === 0) {
      setFormError("Enter at least one gloss, separated by commas.");
      return;
    }
    if (!form.urdu_text.trim()) {
      setFormError("Enter the Urdu translation.");
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        const updated = await api(`/vocabulary/${editing.id}`, {
          method: "PATCH",
          body: { glosses, urdu_text: form.urdu_text.trim(), domain: form.domain },
        });
        setEntries((prev) => prev.map((entry) => (entry.id === updated.id ? updated : entry)));
        if (editing.review_status === "verified") {
          toast.info("Saved. Because the sentence changed, its expert verification was reset to pending.");
        } else {
          toast.success("Sentence updated.");
        }
      } else {
        const created = await api("/vocabulary", {
          method: "POST",
          body: {
            sentence_code: form.sentence_code.trim().toUpperCase(),
            glosses,
            urdu_text: form.urdu_text.trim(),
            domain: form.domain,
          },
        });
        setEntries((prev) => [...prev, created].sort((a, b) => a.sentence_code.localeCompare(b.sentence_code)));
        toast.success("Sentence added. It is now pending expert review.");
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  const verify = async (entry, decision, note) => {
    setVerifyBusy(entry.id);
    try {
      const updated = await api(`/vocabulary/${entry.id}/verify`, {
        method: "POST",
        body: { decision, note: note?.trim() ? note.trim() : null },
      });
      setEntries((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      if (decision === "verified") {
        toast.success(`${entry.sentence_code} marked as verified.`);
      } else {
        toast.info(`${entry.sentence_code} flagged for correction.`);
        setCorrectionTarget(null);
        setCorrectionNote("");
      }
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setVerifyBusy(null);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Sentence vocabulary</h2>
          <p>
            The 50–150 sentence PSL vocabulary that maps gloss sequences to Urdu translations. Edits by collectors are
            reviewed and verified by a PSL Expert before the model should rely on them.
          </p>
        </div>
        {canWrite && (
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={16} /> Add sentence
          </button>
        )}
      </div>

      {!canWrite && (
        <Banner tone="info" icon="eye">
          Your role has read-only access to the vocabulary. Data Collectors and PSL Experts can add or edit sentences;
          only PSL Experts can verify them.
        </Banner>
      )}

      <div className="summary-row">
        <span className="summary-chip">
          <strong>{counts.total}</strong> sentences
        </span>
        <span className="summary-chip">
          <span className="dot dot-ok" /> <strong>{counts.verified}</strong> verified
        </span>
        <span className="summary-chip">
          <span className="dot dot-warn" /> <strong>{counts.pending}</strong> pending review
        </span>
        <span className="summary-chip">
          <span className="dot dot-danger" /> <strong>{counts.correction}</strong> need correction
        </span>
      </div>

      <ErrorBanner error={error} onRetry={load} />

      <section className="card">
        <div className="toolbar">
          <div className="input-wrap toolbar-search">
            <Icon name="search" size={16} />
            <input
              className="input has-icon"
              type="search"
              placeholder="Search code, gloss or Urdu text…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search vocabulary"
            />
          </div>
          <select
            className="select toolbar-select"
            value={domainFilter}
            onChange={(event) => setDomainFilter(event.target.value)}
            aria-label="Filter by domain"
          >
            <option value="">All domains</option>
            {DOMAIN_OPTIONS.map((domain) => (
              <option key={domain} value={domain}>
                {DOMAIN_LABELS[domain]}
              </option>
            ))}
          </select>
          <select
            className="select toolbar-select"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter by review status"
          >
            <option value="">All review states</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          {(search || domainFilter || statusFilter) && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setSearch("");
                setDomainFilter("");
                setStatusFilter("");
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {loading ? (
          <LoadingBlock label="Loading vocabulary…" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon="book"
            title={entries.length === 0 ? "No sentences yet" : "No sentences match these filters"}
            text={
              entries.length === 0
                ? "Add the first sentence to start building the PSL vocabulary."
                : "Try clearing the search or choosing a different domain or review state."
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Sentence</th>
                  <th>Gloss sequence</th>
                  <th>Urdu translation</th>
                  <th>Review status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const glosses = entry.glosses.split("|").filter(Boolean);
                  const busyRow = verifyBusy === entry.id;
                  return (
                    <tr key={entry.id}>
                      <td>
                        <div className="cell-stack">
                          <span className="chip-code">{entry.sentence_code}</span>
                          <span className="cell-sub">{DOMAIN_LABELS[entry.domain] || entry.domain}</span>
                        </div>
                      </td>
                      <td>
                        <div className="gloss-row gloss-row-sm">
                          {glosses.map((gloss, index) => (
                            <span className="gloss-chip" key={`${gloss}-${index}`}>
                              {gloss}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <p className="table-urdu urdu" lang="ur" dir="rtl">
                          {entry.urdu_text}
                        </p>
                      </td>
                      <td>
                        <div className="cell-stack">
                          <StatusBadge status={entry.review_status} label={STATUS_LABELS[entry.review_status]} />
                          {entry.review_status === "verified" && entry.verified_at && (
                            <span className="cell-sub">Verified {formatDate(entry.verified_at)}</span>
                          )}
                          {entry.review_status === "pending" && (
                            <span className="cell-sub">Awaiting PSL expert</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="row-actions">
                          {canVerify && entry.review_status !== "verified" && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => verify(entry, "verified")}
                              disabled={busyRow}
                            >
                              {busyRow ? <Spinner size={13} /> : <Icon name="check" size={14} />} Verify
                            </button>
                          )}
                          {canVerify && entry.review_status !== "correction" && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setCorrectionTarget(entry);
                                setCorrectionNote("");
                              }}
                              disabled={busyRow}
                            >
                              <Icon name="alert" size={14} /> Correction
                            </button>
                          )}
                          {canWrite && (
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              onClick={() => openEdit(entry)}
                              title={`Edit ${entry.sentence_code}`}
                              aria-label={`Edit ${entry.sentence_code}`}
                            >
                              <Icon name="edit" size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {formOpen && (
        <Modal
          title={editing ? `Edit ${editing.sentence_code}` : "Add a sentence"}
          subtitle={
            editing
              ? "Saving an edit resets any previous expert verification back to pending."
              : "New sentences start as pending until a PSL Expert verifies them."
          }
          onClose={() => !saving && setFormOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setFormOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="submit" form="vocab-form" className="btn btn-primary" disabled={saving}>
                {saving ? <Spinner size={15} /> : <Icon name="check" size={15} />}
                {saving ? "Saving…" : editing ? "Save changes" : "Add sentence"}
              </button>
            </>
          }
        >
          <form id="vocab-form" className="form-stack" onSubmit={handleSave}>
            <ErrorBanner error={formError} />
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="vocab-code">Sentence code</label>
                <input
                  id="vocab-code"
                  className="input mono-input"
                  type="text"
                  value={form.sentence_code}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, sentence_code: event.target.value.toUpperCase() }))
                  }
                  placeholder="e.g. GREET_04"
                  maxLength={40}
                  disabled={Boolean(editing)}
                  required
                />
                <span className="hint">Uppercase letters, digits, underscore or hyphen. Cannot be changed later.</span>
              </div>
              <div className="field">
                <label htmlFor="vocab-domain">Domain</label>
                <select
                  id="vocab-domain"
                  className="select"
                  value={form.domain}
                  onChange={(event) => setForm((prev) => ({ ...prev, domain: event.target.value }))}
                >
                  {DOMAIN_OPTIONS.map((domain) => (
                    <option key={domain} value={domain}>
                      {DOMAIN_LABELS[domain]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="vocab-glosses">Gloss sequence</label>
              <input
                id="vocab-glosses"
                className="input mono-input"
                type="text"
                value={form.glosses}
                onChange={(event) => setForm((prev) => ({ ...prev, glosses: event.target.value }))}
                placeholder="e.g. ASSALAM_O_ALAIKUM or HOW, ARE, YOU"
                required
              />
              <span className="hint">Separate glosses with commas or pipes. They are normalised to uppercase.</span>
            </div>

            <div className="field">
              <label htmlFor="vocab-urdu">Urdu translation</label>
              <textarea
                id="vocab-urdu"
                className="textarea urdu-input"
                rows={3}
                dir="rtl"
                lang="ur"
                value={form.urdu_text}
                onChange={(event) => setForm((prev) => ({ ...prev, urdu_text: event.target.value }))}
                placeholder="السلام علیکم"
                maxLength={500}
                required
              />
              <span className="hint">Shown to signers and listeners in the live transcript.</span>
            </div>
          </form>
        </Modal>
      )}

      {correctionTarget && (
        <Modal
          title={`Request correction · ${correctionTarget.sentence_code}`}
          subtitle="Explain what needs to change. The sentence stays in the vocabulary but is marked as needing correction."
          onClose={() => !verifyBusy && setCorrectionTarget(null)}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setCorrectionTarget(null)}
                disabled={Boolean(verifyBusy)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => verify(correctionTarget, "correction", correctionNote)}
                disabled={Boolean(verifyBusy)}
              >
                {verifyBusy ? <Spinner size={15} /> : <Icon name="alert" size={15} />} Flag for correction
              </button>
            </>
          }
        >
          <div className="correction-preview">
            <span className="chip-code">{correctionTarget.sentence_code}</span>
            <p className="urdu" lang="ur" dir="rtl">
              {correctionTarget.urdu_text}
            </p>
          </div>
          <div className="field">
            <label htmlFor="correction-note">Reviewer note (optional)</label>
            <textarea
              id="correction-note"
              className="textarea"
              rows={3}
              value={correctionNote}
              onChange={(event) => setCorrectionNote(event.target.value)}
              placeholder="e.g. The gloss order should be THANK, YOU — translation should match singular form."
              maxLength={300}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
