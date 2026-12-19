import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout.jsx";
import Icon from "../components/Icon.jsx";
import PasswordChecklist, { isPasswordStrong } from "../components/PasswordChecklist.jsx";
import { Banner, ErrorBanner, Spinner } from "../components/ui.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { cx } from "../lib/format.js";

const ROLES = [
  {
    value: "signer",
    icon: "user",
    title: "Signer",
    text: "I communicate using Pakistani Sign Language and want live Urdu text and speech.",
  },
  {
    value: "listener",
    icon: "volume",
    title: "Hearing listener",
    text: "I want to follow what is signed through live Urdu transcripts.",
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function RegisterPage() {
  const { user, booting, register, login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("signer");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!booting && user) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);

    const cleanName = fullName.trim().replace(/\s+/g, " ");
    if (cleanName.length < 2) {
      setError("Enter your full name (at least 2 characters).");
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (!isPasswordStrong(password)) {
      setError({
        message: "Your password does not meet every requirement yet.",
        problems: ["Complete all items in the password checklist below."],
      });
      return;
    }
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      await register({
        full_name: cleanName,
        email: email.trim().toLowerCase(),
        role,
        password,
      });
    } catch (err) {
      setError(err);
      setBusy(false);
      return;
    }

    // Account exists: sign in immediately so the first-run experience is seamless.
    try {
      const result = await login(email.trim().toLowerCase(), password);
      if (result.mfaRequired) {
        navigate("/login", { replace: true });
        return;
      }
      toast.success("Account created. Welcome to PSL2Speech!");
      navigate("/dashboard", { replace: true });
    } catch {
      toast.info("Account created. Please sign in with your new credentials.");
      navigate("/login", { replace: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <header className="auth-head">
        <span className="auth-kicker">Create account</span>
        <h2>Join PSL2Speech</h2>
        <p>Public sign-up creates a Signer or Hearing Listener account. Other roles are assigned by a developer.</p>
      </header>

      <ErrorBanner error={error} />

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="reg-name">Full name</label>
          <div className="input-wrap">
            <Icon name="user" size={17} />
            <input
              id="reg-name"
              className="input has-icon"
              type="text"
              autoComplete="name"
              placeholder="e.g. Ayesha Khan"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              maxLength={120}
              required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="reg-email">Email address</label>
          <div className="input-wrap">
            <Icon name="mail" size={17} />
            <input
              id="reg-email"
              className="input has-icon"
              type="email"
              autoComplete="email"
              placeholder="you@example.org"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
        </div>

        <fieldset className="role-fieldset">
          <legend>I am registering as</legend>
          <div className="role-options">
            {ROLES.map((option) => (
              <label key={option.value} className={cx("role-option", role === option.value && "selected")}>
                <input
                  type="radio"
                  name="role"
                  value={option.value}
                  checked={role === option.value}
                  onChange={() => setRole(option.value)}
                />
                <span className="role-option-icon">
                  <Icon name={option.icon} size={18} />
                </span>
                <span className="role-option-copy">
                  <strong>{option.title}</strong>
                  <small>{option.text}</small>
                </span>
                <span className="role-radio" aria-hidden="true" />
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="reg-password">Password</label>
          <div className="input-wrap">
            <Icon name="lock" size={17} />
            <input
              id="reg-password"
              className="input has-icon has-suffix"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Create a strong passphrase"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={128}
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
          <PasswordChecklist value={password} />
        </div>

        <div className="field">
          <label htmlFor="reg-confirm">Confirm password</label>
          <div className="input-wrap">
            <Icon name="lock" size={17} />
            <input
              id="reg-confirm"
              className="input has-icon"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Repeat your password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              maxLength={128}
              required
            />
          </div>
          {confirm.length > 0 && (
            <span className={password === confirm ? "hint hint-ok" : "hint hint-error"}>
              {password === confirm ? "Passwords match." : "Passwords do not match yet."}
            </span>
          )}
        </div>

        <Banner tone="info" icon="shield">
          Passwords are stored only as salted Argon2id hashes. We never log, email or return your password.
        </Banner>

        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <Spinner size={16} /> : <Icon name="shield" size={16} />}
          {busy ? "Creating account…" : "Create secure account"}
        </button>
      </form>

      <p className="auth-switch">
        Already registered? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
