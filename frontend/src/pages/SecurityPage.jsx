import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import Icon from "../components/Icon.jsx";
import PasswordChecklist, { isPasswordStrong } from "../components/PasswordChecklist.jsx";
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
import { cx, formatDate } from "../lib/format.js";
import { ROLE_LABELS } from "../lib/permissions.js";

export default function SecurityPage() {
  const { user, refreshUser, applySession, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  // Profile
  const [profileName, setProfileName] = useState(user.full_name);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState(null);

  // Password
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNext, setShowNext] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState(null);

  // Two-factor authentication
  const [totpSetup, setTotpSetup] = useState(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpBusy, setTotpBusy] = useState(null);
  const [totpError, setTotpError] = useState(null);
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableError, setDisableError] = useState(null);

  // Sessions
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState(null);
  const [revokeBusyId, setRevokeBusyId] = useState(null);
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      setSessions(await api("/auth/sessions"));
    } catch (err) {
      setSessionsError(err);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    setProfileName(user.full_name);
  }, [user.full_name]);

  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied to clipboard.`);
    } catch {
      toast.error("Clipboard access was blocked. Select and copy the text manually.");
    }
  };

  // ------------------------------------------------------------------ profile
  const saveProfile = async (event) => {
    event.preventDefault();
    setProfileError(null);
    const clean = profileName.trim().replace(/\s+/g, " ");
    if (clean.length < 2) {
      setProfileError("Enter your full name (at least 2 characters).");
      return;
    }
    setProfileBusy(true);
    try {
      const fresh = await api("/auth/me", { method: "PATCH", body: { full_name: clean } });
      await refreshUser();
      setProfileName(fresh.full_name);
      toast.success("Profile updated.");
    } catch (err) {
      setProfileError(err);
    } finally {
      setProfileBusy(false);
    }
  };

  // ------------------------------------------------------------------ password
  const changePassword = async (event) => {
    event.preventDefault();
    setPwdError(null);
    if (!isPasswordStrong(nextPassword)) {
      setPwdError({
        message: "Your new password does not meet every requirement yet.",
        problems: ["Complete all items in the password checklist."],
      });
      return;
    }
    if (nextPassword !== confirmPassword) {
      setPwdError("The two new passwords do not match.");
      return;
    }
    setPwdBusy(true);
    try {
      const data = await api("/auth/change-password", {
        method: "POST",
        body: { current_password: currentPassword, new_password: nextPassword },
      });
      applySession(data);
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
      toast.success("Password changed. Other sessions were revoked and a fresh token pair was issued.");
      loadSessions();
    } catch (err) {
      setPwdError(err);
    } finally {
      setPwdBusy(false);
    }
  };

  // ------------------------------------------------------------------ 2FA
  const beginTotpSetup = async () => {
    setTotpBusy("setup");
    setTotpError(null);
    try {
      const data = await api("/auth/2fa/setup", { method: "POST" });
      setTotpSetup(data);
      setTotpCode("");
    } catch (err) {
      setTotpError(err);
    } finally {
      setTotpBusy(null);
    }
  };

  const enableTotp = async (event) => {
    event.preventDefault();
    setTotpError(null);
    if (!/^\d{6}$/.test(totpCode.trim())) {
      setTotpError("Enter the 6-digit code shown in your authenticator app.");
      return;
    }
    setTotpBusy("enable");
    try {
      const data = await api("/auth/2fa/enable", {
        method: "POST",
        body: { code: totpCode.trim() },
      });
      setRecoveryCodes(data.recovery_codes);
      setTotpSetup(null);
      setTotpCode("");
      await refreshUser();
      toast.success("Two-factor authentication is now enabled.");
    } catch (err) {
      setTotpError(err);
    } finally {
      setTotpBusy(null);
    }
  };

  const disableTotp = async (event) => {
    event.preventDefault();
    setDisableError(null);
    if (!disablePassword || !disableCode.trim()) {
      setDisableError("Enter your password and a current authenticator code.");
      return;
    }
    setTotpBusy("disable");
    try {
      await api("/auth/2fa/disable", {
        method: "POST",
        body: { password: disablePassword, code: disableCode.trim() },
      });
      await refreshUser();
      setDisablePassword("");
      setDisableCode("");
      toast.info("Two-factor authentication was disabled. We recommend keeping it enabled.");
    } catch (err) {
      setDisableError(err);
    } finally {
      setTotpBusy(null);
    }
  };

  // ------------------------------------------------------------------ sessions
  const revokeSession = async (sessionId) => {
    setRevokeBusyId(sessionId);
    try {
      await api(`/auth/sessions/${sessionId}`, { method: "DELETE" });
      setSessions((prev) => prev.filter((session) => session.id !== sessionId));
      toast.success("Session revoked.");
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setRevokeBusyId(null);
    }
  };

  const signOutEverywhere = async () => {
    setLogoutAllBusy(true);
    try {
      await api("/auth/logout-all", { method: "POST" });
      await logout();
      toast.info("All sessions were revoked. Please sign in again.");
      navigate("/login", { replace: true });
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setLogoutAllBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Security & profile</h2>
          <p>
            Manage your profile, password, two-factor authentication and active sessions. Security-sensitive changes are
            audited and take effect immediately.
          </p>
        </div>
      </div>

      <div className="security-grid">
        <div className="security-main">
          {/* ------------------------------------------------------------ Profile */}
          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Profile</h3>
                <p className="card-subtitle">Your display name appears on sessions, consent records and audit entries.</p>
              </div>
              <span className="pill pill-teal">{ROLE_LABELS[user.role] || user.role}</span>
            </div>
            <form className="form-stack" onSubmit={saveProfile}>
              <ErrorBanner error={profileError} />
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="profile-name">Full name</label>
                  <input
                    id="profile-name"
                    className="input"
                    type="text"
                    value={profileName}
                    onChange={(event) => setProfileName(event.target.value)}
                    maxLength={120}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="profile-email">Email address</label>
                  <input id="profile-email" className="input" type="email" value={user.email} disabled readOnly />
                  <span className="hint">Contact a developer to change the email on your account.</span>
                </div>
              </div>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={profileBusy || profileName.trim() === user.full_name}>
                  {profileBusy ? <Spinner size={15} /> : <Icon name="check" size={15} />}
                  {profileBusy ? "Saving…" : "Save profile"}
                </button>
              </div>
            </form>
          </section>

          {/* ------------------------------------------------------------ Password */}
          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Change password</h3>
                <p className="card-subtitle">
                  Changing your password revokes every other session and invalidates earlier access tokens. Your last
                  three passwords cannot be reused.
                </p>
              </div>
              <span className="pill pill-neutral">
                <Icon name="key" size={13} /> Argon2id
              </span>
            </div>
            <form className="form-stack" onSubmit={changePassword}>
              <ErrorBanner error={pwdError} />
              <div className="field">
                <label htmlFor="pwd-current">Current password</label>
                <div className="input-wrap">
                  <Icon name="lock" size={16} />
                  <input
                    id="pwd-current"
                    className="input has-icon"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="pwd-new">New password</label>
                  <div className="input-wrap">
                    <Icon name="key" size={16} />
                    <input
                      id="pwd-new"
                      className="input has-icon has-suffix"
                      type={showNext ? "text" : "password"}
                      autoComplete="new-password"
                      value={nextPassword}
                      onChange={(event) => setNextPassword(event.target.value)}
                      maxLength={128}
                      required
                    />
                    <button
                      type="button"
                      className="input-suffix"
                      onClick={() => setShowNext((value) => !value)}
                      aria-label={showNext ? "Hide new password" : "Show new password"}
                    >
                      <Icon name={showNext ? "eyeOff" : "eye"} size={16} />
                    </button>
                  </div>
                  <PasswordChecklist value={nextPassword} />
                </div>
                <div className="field">
                  <label htmlFor="pwd-confirm">Confirm new password</label>
                  <div className="input-wrap">
                    <Icon name="lock" size={16} />
                    <input
                      id="pwd-confirm"
                      className="input has-icon"
                      type={showNext ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      maxLength={128}
                      required
                    />
                  </div>
                  {confirmPassword.length > 0 && (
                    <span className={nextPassword === confirmPassword ? "hint hint-ok" : "hint hint-error"}>
                      {nextPassword === confirmPassword ? "Passwords match." : "Passwords do not match yet."}
                    </span>
                  )}
                </div>
              </div>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={pwdBusy}>
                  {pwdBusy ? <Spinner size={15} /> : <Icon name="key" size={15} />}
                  {pwdBusy ? "Updating password…" : "Update password"}
                </button>
              </div>
            </form>
          </section>

          {/* ------------------------------------------------------------ 2FA */}
          <section className="card" id="two-factor">
            <div className="card-header">
              <div>
                <h3 className="card-title">Two-factor authentication (TOTP)</h3>
                <p className="card-subtitle">
                  Add a time-based one-time password from an authenticator app to your sign-in. Secrets are encrypted at
                  rest and codes cannot be replayed.
                </p>
              </div>
              <StatusBadge
                status={user.totp_enabled ? "active" : "none"}
                label={user.totp_enabled ? "2FA enabled" : "2FA not enabled"}
              />
            </div>

            {recoveryCodes ? (
              <div className="recovery-panel">
                <Banner tone="ok" icon="check" title="Two-factor authentication is enabled">
                  Store these single-use recovery codes somewhere safe. Each code works once, and they will not be shown
                  again after you leave this page.
                </Banner>
                <ul className="recovery-codes">
                  {recoveryCodes.map((code) => (
                    <li key={code}>{code}</li>
                  ))}
                </ul>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => copyText(recoveryCodes.join("\n"), "Recovery codes")}
                  >
                    <Icon name="copy" size={15} /> Copy all codes
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => setRecoveryCodes(null)}>
                    <Icon name="check" size={15} /> I have saved these codes
                  </button>
                </div>
              </div>
            ) : user.totp_enabled ? (
              <div className="form-stack">
                <Banner tone="ok" icon="shield" title="Two-factor protection is active">
                  Signing in now requires your password plus a 6-digit authenticator code. Recovery codes cover a lost
                  device.
                </Banner>
                <form className="disable-totp" onSubmit={disableTotp}>
                  <div className="disable-totp-head">
                    <strong>Turn off two-factor authentication</strong>
                    <small>Confirm with your password and a current authenticator code.</small>
                  </div>
                  <ErrorBanner error={disableError} />
                  <div className="form-grid-2">
                    <div className="field">
                      <label htmlFor="disable-password">Account password</label>
                      <div className="input-wrap">
                        <Icon name="lock" size={16} />
                        <input
                          id="disable-password"
                          className="input has-icon"
                          type="password"
                          autoComplete="current-password"
                          value={disablePassword}
                          onChange={(event) => setDisablePassword(event.target.value)}
                          required
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="disable-code">Current authenticator code</label>
                      <div className="input-wrap">
                        <Icon name="key" size={16} />
                        <input
                          id="disable-code"
                          className="input has-icon code-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={10}
                          placeholder="123456"
                          value={disableCode}
                          onChange={(event) => setDisableCode(event.target.value)}
                          required
                        />
                      </div>
                      <span className="hint">
                        Each code works once — if you just used one to sign in, wait for the next code.
                      </span>
                    </div>
                  </div>
                  <div className="form-actions">
                    <button type="submit" className="btn btn-danger" disabled={totpBusy === "disable"}>
                      {totpBusy === "disable" ? <Spinner size={15} /> : <Icon name="x" size={15} />}
                      {totpBusy === "disable" ? "Disabling…" : "Disable two-factor"}
                    </button>
                  </div>
                </form>
              </div>
            ) : totpSetup ? (
              <form className="form-stack" onSubmit={enableTotp}>
                <ErrorBanner error={totpError} />
                <ol className="setup-steps">
                  <li>
                    <div className="setup-step-copy">
                      <strong>Scan this QR code with your authenticator app</strong>
                      <small>Google Authenticator, Microsoft Authenticator, Authy, 1Password and similar apps work.</small>
                    </div>
                    <div className="qr-panel">
                      <div className="qr-frame">
                        <QRCodeSVG value={totpSetup.otpauth_uri} size={176} fgColor="#0d2238" bgColor="#ffffff" level="M" />
                      </div>
                      <div className="qr-manual">
                        <span className="hint">Can't scan? Enter this setup key manually ({totpSetup.issuer}):</span>
                        <div className="secret-box">
                          <code>{totpSetup.secret}</code>
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            onClick={() => copyText(totpSetup.secret, "Setup key")}
                            aria-label="Copy setup key"
                            title="Copy setup key"
                          >
                            <Icon name="copy" size={16} />
                          </button>
                        </div>
                        <span className="hint">Time-based (TOTP), 6 digits, 30-second period.</span>
                      </div>
                    </div>
                  </li>
                  <li>
                    <div className="setup-step-copy">
                      <strong>Verify the code from your app</strong>
                      <small>Enter the 6-digit code currently shown to finish enabling 2FA and receive recovery codes.</small>
                    </div>
                    <div className="verify-code-row">
                      <div className="input-wrap">
                        <Icon name="key" size={16} />
                        <input
                          className="input has-icon code-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          placeholder="123456"
                          value={totpCode}
                          onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                          aria-label="Six digit verification code"
                        />
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={totpBusy === "enable" || totpCode.length !== 6}>
                        {totpBusy === "enable" ? <Spinner size={15} /> : <Icon name="shield" size={15} />}
                        {totpBusy === "enable" ? "Verifying…" : "Verify & enable 2FA"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => {
                          setTotpSetup(null);
                          setTotpError(null);
                          setTotpCode("");
                        }}
                        disabled={totpBusy === "enable"}
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                </ol>
              </form>
            ) : (
              <div className="form-stack">
                <ErrorBanner error={totpError} />
                <Banner tone="info" icon="shield" title="Strongly recommended for collectors, experts and developers">
                  Without 2FA, a stolen password is enough to reach privileged data. With TOTP enabled, an attacker also
                  needs the code from your authenticator device.
                </Banner>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={beginTotpSetup}
                    disabled={totpBusy === "setup"}
                  >
                    {totpBusy === "setup" ? <Spinner size={15} /> : <Icon name="qr" size={15} />}
                    {totpBusy === "setup" ? "Preparing setup…" : "Set up two-factor authentication"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* ------------------------------------------------------------ Side column */}
        <aside className="security-side">
          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Active sessions</h3>
                <p className="card-subtitle">Devices holding a valid refresh token for your account.</p>
              </div>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={loadSessions}
                title="Refresh sessions"
                aria-label="Refresh sessions"
              >
                <Icon name="refresh" size={16} />
              </button>
            </div>

            <ErrorBanner error={sessionsError} onRetry={loadSessions} />

            {sessionsLoading ? (
              <LoadingBlock label="Loading sessions…" />
            ) : sessions.length === 0 ? (
              <EmptyState icon="key" title="No active sessions" text="Sign in again to create a new session." />
            ) : (
              <ul className="device-list">
                {sessions.map((session) => (
                  <li key={session.id} className="device-row">
                    <span className="device-icon">
                      <Icon name="key" size={16} />
                    </span>
                    <div className="device-main">
                      <strong title={session.user_agent || ""}>{session.user_agent || "Unknown client"}</strong>
                      <small>
                        IP {session.ip_address || "unknown"} · issued {formatDate(session.issued_at)}
                      </small>
                      <small>Expires {formatDate(session.expires_at)}</small>
                    </div>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => revokeSession(session.id)}
                      disabled={revokeBusyId === session.id}
                    >
                      {revokeBusyId === session.id ? <Spinner size={13} /> : <Icon name="x" size={14} />} Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="sessions-foot">
              <button
                type="button"
                className="btn btn-danger btn-block"
                onClick={signOutEverywhere}
                disabled={logoutAllBusy}
              >
                {logoutAllBusy ? <Spinner size={15} /> : <Icon name="logout" size={15} />}
                {logoutAllBusy ? "Revoking sessions…" : "Sign out all devices"}
              </button>
              <p className="hint">
                If you revoke the session you are currently using, you are signed out as soon as your short-lived access
                token expires or you make the next authenticated request.
              </p>
            </div>
          </section>

          <section className="card tip-card">
            <h4>
              <Icon name="shield" size={16} /> Controls protecting your account
            </h4>
            <ul>
              <li>Salted Argon2id password hashes (64 MiB memory, 3 iterations).</li>
              <li>15-minute JWT access tokens held in memory only — never in localStorage.</li>
              <li>Rotating refresh tokens in an HttpOnly cookie with reuse detection: replaying a used token revokes the whole session family.</li>
              <li>CSRF double-submit token required for refresh, sign-out and sign-out-all.</li>
              <li>Account lockout for 15 minutes after 5 failed attempts, plus per-IP and per-account rate limits.</li>
              <li>TOTP replay protection, encrypted shared secrets and hashed single-use recovery codes.</li>
              <li>Append-only audit trail of sign-ins, failures, lockouts, role changes and dataset actions.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
