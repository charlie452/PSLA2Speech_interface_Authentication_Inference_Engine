import { useCallback, useEffect, useState } from "react";
import Icon from "../components/Icon.jsx";
import { Banner, EmptyState, ErrorBanner, LoadingBlock, OutcomeBadge } from "../components/ui.jsx";
import { api } from "../lib/api.js";
import { formatDate } from "../lib/format.js";

const OUTCOMES = ["success", "failure", "denied"];

const COMMON_ACTIONS = [
  "auth.login.success",
  "auth.login.failure",
  "auth.login.locked",
  "auth.mfa.challenge",
  "auth.mfa.success",
  "auth.mfa.failure",
  "auth.mfa.enabled",
  "auth.mfa.disabled",
  "auth.refresh.reuse_detected",
  "password.changed",
  "rbac.denied",
  "user.role_changed",
  "user.status_changed",
  "consent.recorded",
  "consent.withdrawn",
  "dataset.sample.created",
  "dataset.sample.blocked_no_consent",
  "vocabulary.verified",
  "vocabulary.correction",
  "audit.viewed",
];

export default function AuditPage() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [actionInput, setActionInput] = useState("");
  const [actorInput, setActorInput] = useState("");
  const [outcomeInput, setOutcomeInput] = useState("");
  const [filters, setFilters] = useState({ action: "", actor_email: "", outcome: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "150" });
      if (filters.action) params.set("action", filters.action);
      if (filters.actor_email) params.set("actor_email", filters.actor_email);
      if (filters.outcome) params.set("outcome", filters.outcome);
      const rows = await api(`/audit?${params.toString()}`);
      setEntries(rows);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);

  const applyFilters = (event) => {
    event.preventDefault();
    setFilters({
      action: actionInput.trim(),
      actor_email: actorInput.trim().toLowerCase(),
      outcome: outcomeInput,
    });
  };

  const clearFilters = () => {
    setActionInput("");
    setActorInput("");
    setOutcomeInput("");
    setFilters({ action: "", actor_email: "", outcome: "" });
  };

  const counts = entries.reduce(
    (acc, entry) => {
      acc[entry.outcome] = (acc[entry.outcome] || 0) + 1;
      return acc;
    },
    { success: 0, failure: 0, denied: 0 },
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Audit log</h2>
          <p>
            Append-only record of authentication, authorisation, administration, consent and dataset events. Newest
            events appear first; reading the log is itself audited as <code>audit.viewed</code>.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </div>

      <Banner tone="info" icon="shield" title="Tamper-evident by design">
        Database triggers reject every UPDATE and DELETE on audit rows. Each entry records the acting account, IP
        address, user agent, outcome and a JSON detail payload.
      </Banner>

      <div className="summary-row">
        <span className="summary-chip">
          <strong>{entries.length}</strong> entries shown
        </span>
        <span className="summary-chip">
          <span className="dot dot-ok" /> <strong>{counts.success || 0}</strong> success
        </span>
        <span className="summary-chip">
          <span className="dot dot-danger" /> <strong>{counts.failure || 0}</strong> failure
        </span>
        <span className="summary-chip">
          <span className="dot dot-warn" /> <strong>{counts.denied || 0}</strong> denied
        </span>
      </div>

      <section className="card">
        <form className="toolbar" onSubmit={applyFilters}>
          <div className="input-wrap toolbar-search">
            <Icon name="search" size={16} />
            <input
              className="input has-icon mono-input"
              type="text"
              list="audit-actions"
              placeholder="Action, e.g. auth.login.failure"
              value={actionInput}
              onChange={(event) => setActionInput(event.target.value)}
              aria-label="Filter by action"
            />
            <datalist id="audit-actions">
              {COMMON_ACTIONS.map((action) => (
                <option key={action} value={action} />
              ))}
            </datalist>
          </div>
          <input
            className="input toolbar-select"
            type="text"
            placeholder="Actor email"
            value={actorInput}
            onChange={(event) => setActorInput(event.target.value)}
            aria-label="Filter by actor email"
          />
          <select
            className="select toolbar-select"
            value={outcomeInput}
            onChange={(event) => setOutcomeInput(event.target.value)}
            aria-label="Filter by outcome"
          >
            <option value="">All outcomes</option>
            {OUTCOMES.map((outcome) => (
              <option key={outcome} value={outcome}>
                {outcome}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary btn-sm">
            <Icon name="search" size={14} /> Apply
          </button>
          {(filters.action || filters.actor_email || filters.outcome) && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </form>

        <ErrorBanner error={error} onRetry={load} />

        {loading ? (
          <LoadingBlock label="Loading audit trail…" />
        ) : entries.length === 0 ? (
          <EmptyState
            icon="shield"
            title="No audit entries match"
            text="Try clearing the filters. New security-relevant events are recorded as they happen."
          />
        ) : (
          <div className="table-wrap">
            <table className="data audit-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Outcome</th>
                  <th>Target</th>
                  <th>Source IP</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="nowrap">{formatDate(entry.created_at)}</td>
                    <td>
                      {entry.actor_email ? (
                        <span className="audit-actor">{entry.actor_email}</span>
                      ) : (
                        <span className="cell-sub">anonymous / system</span>
                      )}
                    </td>
                    <td>
                      <span className="mono audit-action">{entry.action}</span>
                    </td>
                    <td>
                      <OutcomeBadge outcome={entry.outcome} />
                    </td>
                    <td>
                      {entry.target_type ? (
                        <div className="cell-stack">
                          <span>{entry.target_type}</span>
                          {entry.target_id && (
                            <span className="cell-sub mono" title={entry.target_id}>
                              {entry.target_id.slice(0, 8)}…
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="cell-sub">—</span>
                      )}
                    </td>
                    <td className="nowrap mono cell-sub">{entry.ip_address || "—"}</td>
                    <td>
                      <span className="audit-detail mono" title={entry.detail || ""}>
                        {entry.detail || "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
