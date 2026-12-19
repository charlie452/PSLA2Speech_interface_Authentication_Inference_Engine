import { useEffect } from "react";
import Icon from "./Icon.jsx";
import { cx } from "../lib/format.js";

export function Spinner({ size = 18, label = "Loading" }) {
  return (
    <span className="spinner" style={{ width: size, height: size }} role="status" aria-label={label} />
  );
}

export function LoadingBlock({ label = "Loading…" }) {
  return (
    <div className="loading-block">
      <Spinner size={22} />
      <span>{label}</span>
    </div>
  );
}

export function Badge({ tone = "neutral", children, className = "" }) {
  return <span className={cx("pill", `pill-${tone}`, className)}>{children}</span>;
}

function capitalize(value) {
  const text = String(value || "").replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const OUTCOME_TONES = { success: "ok", failure: "danger", denied: "warn" };
export function OutcomeBadge({ outcome }) {
  return <Badge tone={OUTCOME_TONES[outcome] || "neutral"}>{capitalize(outcome)}</Badge>;
}

const STATUS_TONES = {
  verified: "ok",
  pending: "warn",
  correction: "danger",
  accepted: "ok",
  retake: "warn",
  rejected: "danger",
  running: "teal",
  stopped: "neutral",
  active: "ok",
  withdrawn: "neutral",
  none: "danger",
  "low_confidence": "warn",
  "out_of_vocabulary": "neutral",
};
export function StatusBadge({ status, label }) {
  const text = label || capitalize(status);
  return <Badge tone={STATUS_TONES[status] || "neutral"}>{text}</Badge>;
}

export function Banner({ tone = "info", icon = "info", title, children, action }) {
  return (
    <div className={cx("banner", `banner-${tone}`)} role={tone === "error" ? "alert" : "note"}>
      <span className="banner-icon">
        <Icon name={icon} size={18} />
      </span>
      <div className="banner-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function ErrorBanner({ error, onRetry }) {
  if (!error) return null;
  const message = typeof error === "string" ? error : error.message;
  const problems = typeof error === "object" && error ? error.problems || [] : [];
  return (
    <Banner tone="error" icon="alert" title={message}>
      {problems.length > 0 && (
        <ul className="banner-list">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {onRetry && (
        <button type="button" className="btn btn-outline btn-sm banner-action" onClick={onRetry}>
          <Icon name="refresh" size={14} /> Try again
        </button>
      )}
    </Banner>
  );
}

export function EmptyState({ icon = "layers", title, text, action }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={24} />
      </span>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, wide = false }) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}>
      <div className={cx("modal", wide && "modal-wide")} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close dialog">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, htmlFor, hint, error, children, className = "" }) {
  return (
    <div className={cx("field", className)}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="error-text">{error}</span>}
    </div>
  );
}

export function StatCard({ icon, label, value, hint, tone = "teal" }) {
  return (
    <div className="stat-card">
      <span className={cx("stat-icon", `tone-${tone}`)}>
        <Icon name={icon} size={20} />
      </span>
      <div className="stat-copy">
        <span className="stat-label">{label}</span>
        <strong className="stat-value">{value}</strong>
        {hint && <span className="stat-hint">{hint}</span>}
      </div>
    </div>
  );
}

export function ConfirmModal({ title, text, confirmLabel = "Confirm", tone = "danger", busy, onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={cx("btn", tone === "danger" ? "btn-danger" : "btn-primary")}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy && <Spinner size={14} />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="modal-text">{text}</p>
    </Modal>
  );
}
