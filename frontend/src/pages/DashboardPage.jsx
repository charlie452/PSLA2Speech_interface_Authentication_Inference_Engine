import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "../components/Icon.jsx";
import {
  Banner,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  OutcomeBadge,
  StatCard,
  StatusBadge,
} from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../lib/api.js";
import { formatDate, formatTime, percent } from "../lib/format.js";
import { PIPELINE_STAGES } from "../lib/nav.js";
import { hasPermission, ROLE_LABELS } from "../lib/permissions.js";

const HERO_COPY = {
  signer:
    "Start a live session to see your signs recognised into Urdu text and optional spoken Urdu. Review your consent choices whenever you like.",
  listener:
    "Open a live session transcript to follow what is being signed in Urdu. When confidence is too low, PSL2Speech deliberately withholds output instead of guessing.",
  collector:
    "Register consent before capturing any sample. Every dataset sample is linked to an active consent record and written to the audit trail.",
  expert:
    "Review pending sentences, confirm Urdu translations and flag anything that needs correction before it reaches the recognition model.",
  developer:
    "Monitor accounts, roles and the append-only audit trail. The full recognition stack, vocabulary and dataset are visible from here.",
};

const HERO_ACTION = {
  signer: { to: "/live", label: "Open live session", icon: "video" },
  listener: { to: "/live", label: "View live transcripts", icon: "video" },
  collector: { to: "/dataset", label: "Dataset & consent", icon: "database" },
  expert: { to: "/vocabulary", label: "Review vocabulary", icon: "book" },
  developer: { to: "/users", label: "Manage users & roles", icon: "users" },
};

const PERMISSION_LABELS = {
  "profile:read": "Read own profile",
  "profile:update": "Update own profile",
  "session:start": "Start live sessions",
  "session:stop": "Stop live sessions",
  "session:read_own": "View own sessions",
  "session:read_all": "View all sessions",
  "transcript:read_own": "Read own transcripts",
  "transcript:read_all": "Read all transcripts",
  "vocabulary:read": "Browse vocabulary",
  "vocabulary:write": "Add & edit sentences",
  "vocabulary:verify": "Verify translations",
  "consent:read": "View consent records",
  "consent:write": "Record & withdraw consent",
  "dataset:read": "View dataset samples",
  "dataset:write": "Capture dataset samples",
  "model:read": "View model info",
  "model:train": "Train models",
  "model:evaluate": "Evaluate models",
  "audit:read": "Read audit trail",
  "user:manage": "Manage users & roles",
  "settings:manage": "Manage settings",
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const EMPTY_DATA = {
  vocab: [],
  sessions: [],
  samples: [],
  signers: [],
  consents: {},
  audit: [],
  users: [],
  ownConsent: null,
};

export default function DashboardPage() {
  const { user } = useAuth();
  const location = useLocation();
  const [data, setData] = useState(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const role = user.role;
  const userId = user.id;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const jobs = {
      vocab: hasPermission(role, "vocabulary:read") ? api("/vocabulary") : Promise.resolve(null),
      sessions: api("/live-sessions?limit=8"),
      samples: hasPermission(role, "dataset:read") ? api("/dataset/samples?limit=200") : Promise.resolve(null),
      signers: hasPermission(role, "consent:read") ? api("/signers") : Promise.resolve(null),
      audit: hasPermission(role, "audit:read") ? api("/audit?limit=6") : Promise.resolve(null),
      users: hasPermission(role, "user:manage") ? api("/users?limit=200") : Promise.resolve(null),
      ownConsent:
        role === "signer"
          ? api(`/consent/${userId}`).catch((err) => (err.status === 404 ? null : Promise.reject(err)))
          : Promise.resolve(null),
    };

    const keys = Object.keys(jobs);
    const settled = await Promise.allSettled(keys.map((key) => jobs[key]));
    const results = {};
    keys.forEach((key, index) => {
      results[key] = settled[index].status === "fulfilled" ? settled[index].value : null;
    });

    const firstError = settled.find(
      (entry) => entry.status === "rejected" && entry.reason?.status !== 403,
    )?.reason;
    if (firstError && settled.every((entry) => entry.status === "rejected")) {
      setError(firstError);
    }

    let consents = {};
    if (results.signers) {
      const consentResults = await Promise.allSettled(
        results.signers.map((signer) => api(`/consent/${signer.id}`)),
      );
      consentResults.forEach((entry, index) => {
        consents[results.signers[index].id] = entry.status === "fulfilled" ? entry.value : null;
      });
    }

    setData({
      vocab: results.vocab || [],
      sessions: results.sessions || [],
      samples: results.samples || [],
      signers: results.signers || [],
      consents,
      audit: results.audit || [],
      users: results.users || [],
      ownConsent: results.ownConsent,
    });
    setLoading(false);
  }, [role, userId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!user) return null;

  const { vocab, sessions, samples, signers, consents, audit, users, ownConsent } = data;
  const pending = vocab.filter((entry) => entry.review_status === "pending");
  const verified = vocab.filter((entry) => entry.review_status === "verified");
  const activeConsentSigners = signers.filter((signer) => {
    const consent = consents[signer.id];
    return consent && !consent.withdrawn_at;
  });
  const acceptedSamples = samples.filter((sample) => sample.quality_status === "accepted");
  const action = HERO_ACTION[role] || HERO_ACTION.signer;
  const firstName = user.full_name.split(" ")[0];
  const isConsentActive = ownConsent && !ownConsent.withdrawn_at;
  const permissions = [
    "profile:read",
    "profile:update",
    "session:start",
    "session:stop",
    "session:read_own",
    "session:read_all",
    "transcript:read_own",
    "transcript:read_all",
    "vocabulary:read",
    "vocabulary:write",
    "vocabulary:verify",
    "consent:read",
    "consent:write",
    "dataset:read",
    "dataset:write",
    "model:read",
    "audit:read",
    "user:manage",
  ]
    .filter((permission) => hasPermission(role, permission))
    .map((permission) => [permission, PERMISSION_LABELS[permission] || permission]);

  const stats = [];
  if (role === "developer") {
    stats.push({
      icon: "users",
      label: "Active users",
      value: `${users.filter((item) => item.is_active).length}/${users.length}`,
      hint: "enabled accounts",
      tone: "teal",
    });
    stats.push({
      icon: "shield",
      label: "Recent audit entries",
      value: audit.length,
      hint: "latest security events",
      tone: "navy",
    });
    stats.push({
      icon: "database",
      label: "Dataset samples",
      value: samples.length,
      hint: `${acceptedSamples.length} accepted`,
      tone: "blue",
    });
    stats.push({
      icon: "book",
      label: "Vocabulary",
      value: vocab.length,
      hint: `${pending.length} pending review`,
      tone: "amber",
    });
  } else if (role === "expert") {
    stats.push({
      icon: "alert",
      label: "Pending review",
      value: pending.length,
      hint: "awaiting PSL expert check",
      tone: "amber",
    });
    stats.push({
      icon: "check",
      label: "Verified sentences",
      value: verified.length,
      hint: `of ${vocab.length} in vocabulary`,
      tone: "teal",
    });
    stats.push({
      icon: "database",
      label: "Dataset samples",
      value: samples.length,
      hint: "read-only review",
      tone: "blue",
    });
    stats.push({
      icon: "users",
      label: "Signers with consent",
      value: `${activeConsentSigners.length}/${signers.length}`,
      hint: "active consent records",
      tone: "navy",
    });
  } else if (role === "collector") {
    stats.push({
      icon: "shield",
      label: "Signers with consent",
      value: `${activeConsentSigners.length}/${signers.length}`,
      hint: "recording allowed only with consent",
      tone: "teal",
    });
    stats.push({
      icon: "database",
      label: "Dataset samples",
      value: samples.length,
      hint: `${acceptedSamples.length} accepted quality`,
      tone: "blue",
    });
    stats.push({
      icon: "book",
      label: "Vocabulary",
      value: vocab.length,
      hint: `${pending.length} awaiting verification`,
      tone: "amber",
    });
    stats.push({
      icon: "video",
      label: "Live sessions",
      value: sessions.length,
      hint: "most recent sessions",
      tone: "navy",
    });
  } else if (role === "listener") {
    stats.push({
      icon: "video",
      label: "Live sessions",
      value: sessions.length,
      hint: "transcripts available to read",
      tone: "teal",
    });
    stats.push({
      icon: "book",
      label: "Vocabulary sentences",
      value: vocab.length,
      hint: "supported sentence set",
      tone: "blue",
    });
    stats.push({
      icon: "shield",
      label: "Account security",
      value: user.totp_enabled ? "2FA on" : "2FA off",
      hint: user.totp_enabled ? "TOTP active" : "enable in security settings",
      tone: user.totp_enabled ? "teal" : "amber",
    });
  } else {
    stats.push({
      icon: "shield",
      label: "My consent",
      value: isConsentActive ? "Active" : "Not recorded",
      hint: isConsentActive
        ? ownConsent.video_allowed
          ? "landmarks + video allowed"
          : "landmarks only"
        : "recording is blocked until consent exists",
      tone: isConsentActive ? "teal" : "amber",
    });
    stats.push({
      icon: "video",
      label: "My live sessions",
      value: sessions.length,
      hint: "recent sessions on this account",
      tone: "blue",
    });
    stats.push({
      icon: "book",
      label: "Vocabulary sentences",
      value: vocab.length,
      hint: `${verified.length} expert-verified`,
      tone: "navy",
    });
    stats.push({
      icon: "lock",
      label: "Account security",
      value: user.totp_enabled ? "2FA on" : "2FA off",
      hint: user.totp_enabled ? "TOTP active" : "enable in security settings",
      tone: user.totp_enabled ? "teal" : "amber",
    });
  }

  return (
    <div className="page">
      {location.state?.denied && (
        <Banner tone="warn" icon="alert" title="Access restricted">
          Your role does not have permission to open that page. You were redirected to your dashboard.
        </Banner>
      )}

      <section className="hero-card">
        <div className="hero-card-decoration" aria-hidden="true" />
        <div className="hero-card-copy">
          <span className="hero-pill">
            <Icon name="user" size={13} /> {ROLE_LABELS[role] || role}
          </span>
          <h2>
            {greeting()}, {firstName}.
          </h2>
          <p>{HERO_COPY[role]}</p>
          <div className="hero-actions">
            <Link to={action.to} className="btn btn-hero">
              <Icon name={action.icon} size={17} /> {action.label}
            </Link>
            <Link to="/security" className="btn btn-hero-ghost">
              <Icon name="shield" size={16} /> Security settings
            </Link>
            <Link to="/" className="btn btn-hero-ghost">
              <Icon name="activity" size={16} /> Translator home
            </Link>
          </div>
        </div>
        <div className="hero-card-badge" aria-hidden="true">
          <span className="hero-ring hero-ring-outer" />
          <span className="hero-ring hero-ring-inner" />
          <span className="hero-badge-core">
            <Icon name="activity" size={30} />
          </span>
        </div>
      </section>

      <ErrorBanner error={error} onRetry={load} />

      <section className="stat-grid" aria-label="Overview statistics">
        {loading
          ? Array.from({ length: 4 }).map((_, index) => (
              <div className="stat-card stat-skeleton" key={index} aria-hidden="true" />
            ))
          : stats.map((stat) => <StatCard key={stat.label} {...stat} />)}
      </section>

      <div className="dash-grid">
        <section className="card dash-sessions">
          <div className="card-header">
            <div>
              <h3 className="card-title">Recent live sessions</h3>
              <p className="card-subtitle">
                {role === "signer" ? "Sessions started from your account." : "Sessions you can review as your role."}
              </p>
            </div>
            {hasPermission(role, "session:start") || hasPermission(role, "session:read_all") ? (
              <Link to="/live" className="btn btn-ghost btn-sm">
                Open live workspace <Icon name="arrowRight" size={14} />
              </Link>
            ) : null}
          </div>

          {loading ? (
            <LoadingBlock label="Loading sessions…" />
          ) : sessions.length === 0 ? (
            <EmptyState
              icon="video"
              title="No live sessions yet"
              text={
                role === "signer"
                  ? "Start your first live session to see signs recognised into Urdu text and speech."
                  : "Sessions started by signers will appear here for review."
              }
              action={
                hasPermission(role, "session:start") ? (
                  <Link to="/live" className="btn btn-primary btn-sm">
                    <Icon name="play" size={14} /> Go to live session
                  </Link>
                ) : null
              }
            />
          ) : (
            <ul className="session-list">
              {sessions.slice(0, 5).map((session) => (
                <li key={session.id}>
                  <Link to={`/live?session=${session.id}`} className="session-row">
                    <span className="session-row-icon">
                      <Icon name="video" size={17} />
                    </span>
                    <span className="session-row-main">
                      <strong>
                        Model {session.model_version}
                        <span className="session-row-threshold">threshold {percent(session.confidence_threshold)}</span>
                      </strong>
                      <small>
                        Started {formatDate(session.started_at)}
                        {session.ended_at ? ` · ended ${formatTime(session.ended_at)}` : " · in progress"}
                      </small>
                    </span>
                    <StatusBadge status={session.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {role === "expert" && pending.length > 0 && !loading && (
            <div className="needs-attention">
              <h4>
                <Icon name="alert" size={15} /> Needs expert review
              </h4>
              <ul>
                {pending.slice(0, 3).map((entry) => (
                  <li key={entry.id}>
                    <span className="chip-code">{entry.sentence_code}</span>
                    <span className="urdu attention-urdu">{entry.urdu_text}</span>
                  </li>
                ))}
              </ul>
              <Link to="/vocabulary" className="btn btn-outline btn-sm">
                Review in vocabulary <Icon name="arrowRight" size={14} />
              </Link>
            </div>
          )}
        </section>

        <aside className="dash-side">
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">Security posture</h3>
              <StatusBadge status={user.is_active ? "active" : "none"} label={user.is_active ? "Account active" : "Disabled"} />
            </div>
            <ul className="posture-list">
              <li>
                <span className="posture-icon tone-teal">
                  <Icon name="shield" size={16} />
                </span>
                <div>
                  <strong>Two-factor authentication</strong>
                  <small>
                    {user.totp_enabled ? "TOTP is protecting your sign-in." : "Add a TOTP authenticator for stronger sign-in."}
                  </small>
                </div>
                <Link to="/security" className="btn btn-ghost btn-sm">
                  {user.totp_enabled ? "Manage" : "Enable"}
                </Link>
              </li>
              <li>
                <span className="posture-icon tone-blue">
                  <Icon name="clock" size={16} />
                </span>
                <div>
                  <strong>Last sign-in</strong>
                  <small>{formatDate(user.last_login_at)}</small>
                </div>
              </li>
              <li>
                <span className="posture-icon tone-navy">
                  <Icon name="lock" size={16} />
                </span>
                <div>
                  <strong>Session model</strong>
                  <small>15-minute access JWT in memory + rotating HttpOnly refresh cookie.</small>
                </div>
              </li>
            </ul>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title">Your role at a glance</h3>
              <span className="pill pill-teal">{ROLE_LABELS[role] || role}</span>
            </div>
            <p className="card-subtitle">
              Permissions enforced by the server for this role. Controls outside these permissions are hidden and blocked.
            </p>
            <ul className="permission-list">
              {permissions.map(([key, label]) => (
                <li key={key}>
                  <Icon name="check" size={14} />
                  {label}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      {role === "developer" && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Latest audit activity</h3>
              <p className="card-subtitle">Append-only trail of security-relevant events.</p>
            </div>
            <Link to="/audit" className="btn btn-ghost btn-sm">
              Open audit log <Icon name="arrowRight" size={14} />
            </Link>
          </div>
          {loading ? (
            <LoadingBlock label="Loading audit entries…" />
          ) : audit.length === 0 ? (
            <EmptyState icon="shield" title="No audit entries yet" text="Authentication and administration events will appear here." />
          ) : (
            <ul className="mini-audit">
              {audit.map((entry) => (
                <li key={entry.id}>
                  <OutcomeBadge outcome={entry.outcome} />
                  <span className="mini-audit-action mono">{entry.action}</span>
                  <span className="mini-audit-actor">{entry.actor_email || "anonymous / system"}</span>
                  <span className="mini-audit-time">{formatDate(entry.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="card pipeline-card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Recognition pipeline</h3>
            <p className="card-subtitle">
              Seven stages from camera frame to spoken Urdu. Target end-to-end latency is 2 seconds or less (NFR-01).
            </p>
          </div>
          <span className="pill pill-neutral">
            <Icon name="activity" size={13} /> ≤ 2 s target
          </span>
        </div>
        <ol className="pipeline">
          {PIPELINE_STAGES.map((stage, index) => (
            <li key={stage}>
              <span className="pipeline-index">{index + 1}</span>
              <span className="pipeline-name">{stage}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
