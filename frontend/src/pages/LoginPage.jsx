import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout.jsx";
import Icon from "../components/Icon.jsx";
import { ErrorBanner, Spinner } from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";

const DEMO_PASSWORD = "Demo-Str0ng-Pass!2026";
const DEMO_ACCOUNTS = [
  { role: "Signer", email: "signer@psl2speech.test", note: "Runs live sessions, grants own consent" },
  { role: "Hearing listener", email: "listener@psl2speech.test", note: "Reads live transcripts" },
  { role: "Data collector", email: "collector@psl2speech.test", note: "Vocabulary, consent, dataset capture" },
  { role: "PSL expert", email: "expert@psl2speech.test", note: "Verifies sentences and translations" },
  { role: "Developer", email: "developer@psl2speech.test", note: "Users, audit log, full access" },
];

export default function LoginPage() {
  const { user, booting, login, verifyMfa } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from || "/dashboard";

  const [mode, setMode] = useState("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [mfaToken, setMfaToken] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!booting && user) {
    return <Navigate to={from} replace />;
  }

  const handlePasswordLogin = async (event) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email address and password.");
      return;
    }
    setBusy(true);
    try {
      const result = await login(email.trim(), password);
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken);
        setMode("mfa");
        setCode("");
        setPassword("");
        toast.info("Password accepted. Enter your authenticator code to continue.");
      } else {
        toast.success("Signed in securely.");
        navigate(from, { replace: true });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleMfa = async (event) => {
    event.preventDefault();
    setError(null);
    if (!code.trim()) {
      setError("Enter the 6-digit code from your authenticator app or a recovery code.");
      return;
    }
    setBusy(true);
    try {
      await verifyMfa(mfaToken, code.trim());
      toast.success("Two-factor verification passed.");
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const backToPassword = () => {
    setMode("password");
    setMfaToken("");
    setCode("");
    setError(null);
  };

  const useDemo = (demoEmail) => {
    setEmail(demoEmail);
    setPassword(DEMO_PASSWORD);
    setError(null);
  };

  return (
    <AuthLayout>
      {mode === "password" ? (
        <>
          <header className="auth-head">
            <span className="auth-kicker">Welcome back</span>
            <h2>Sign in to PSL2Speech</h2>
            <p>Use your account email and password. Privileged roles require an administrator to assign them.</p>
          </header>

          <ErrorBanner error={error} />

          <form className="form-stack" onSubmit={handlePasswordLogin} noValidate>
            <div className="field">
              <label htmlFor="login-email">Email address</label>
              <div className="input-wrap">
                <Icon name="mail" size={17} />
                <input
                  id="login-email"
                  className="input has-icon"
                  type="email"
                  autoComplete="username"
                  placeholder="you@example.org"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="input-wrap">
                <Icon name="lock" size={17} />
                <input
                  id="login-password"
                  className="input has-icon has-suffix"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button
                  type="button"
                  className="input-suffix"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  <Icon name={showPassword ? "eyeOff" : "eye"} size={17} />
                </button>
              </div>
            </div>

            <div className="form-meta">
              <span>
                <Icon name="shield" size={13} /> Protected by rate limiting and account lockout
              </span>
            </div>

            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <Spinner size={16} /> : <Icon name="lock" size={16} />}
              {busy ? "Verifying…" : "Sign in"}
            </button>
          </form>

          <details className="demo-accounts">
            <summary>Demo accounts for evaluation</summary>
            <p className="demo-hint">
              Seeded accounts share the password <code>{DEMO_PASSWORD}</code>. Select an account to fill the form.
            </p>
            <ul>
              {DEMO_ACCOUNTS.map((account) => (
                <li key={account.email}>
                  <button type="button" onClick={() => useDemo(account.email)}>
                    <span className="demo-role">{account.role}</span>
                    <span className="demo-email">{account.email}</span>
                    <span className="demo-note">{account.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>

          <p className="auth-switch">
            New to PSL2Speech? <Link to="/register">Create an account</Link>
          </p>
        </>
      ) : (
        <>
          <header className="auth-head">
            <span className="auth-kicker">Step 2 of 2</span>
            <h2>Two-factor verification</h2>
            <p>
              Enter the 6-digit code from your authenticator app for <strong>{email}</strong>. Lost your device? Use one
              of your single-use recovery codes instead.
            </p>
          </header>

          <ErrorBanner error={error} />

          <form className="form-stack" onSubmit={handleMfa} noValidate>
            <div className="field">
              <label htmlFor="login-code">Verification code</label>
              <div className="input-wrap">
                <Icon name="key" size={17} />
                <input
                  id="login-code"
                  className="input has-icon code-input"
                  type="text"
                  inputMode="text"
                  autoComplete="one-time-code"
                  autoFocus
                  placeholder="123456 or XXXX-XXXX"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  maxLength={20}
                  required
                />
              </div>
            </div>

            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? <Spinner size={16} /> : <Icon name="shield" size={16} />}
              {busy ? "Checking code…" : "Verify and sign in"}
            </button>

            <button type="button" className="btn btn-ghost btn-block" onClick={backToPassword} disabled={busy}>
              <Icon name="arrowRight" size={15} className="flip-x" /> Use a different account
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
