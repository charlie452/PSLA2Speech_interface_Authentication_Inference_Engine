import { Link } from "react-router-dom";
import Icon from "./Icon.jsx";
import { FolkMandala, FolkStar, FolkTrim } from "./Folk.jsx";

const POINTS = [
  {
    icon: "video",
    title: "Sentence-level recognition",
    text: "A seven-stage pipeline turns Pakistani Sign Language gestures into Urdu text and spoken Urdu in near real time.",
  },
  {
    icon: "shield",
    title: "Security built in from day one",
    text: "Argon2id password hashing, short-lived JWT access tokens, rotating refresh cookies, TOTP two-factor authentication and role-based access control.",
  },
  {
    icon: "database",
    title: "Consent before every recording",
    text: "Dataset capture is blocked server-side until an active consent record exists, and withdrawal takes effect immediately.",
  },
];

export default function AuthLayout({ children }) {
  return (
    <div className="auth-page">
      <section className="auth-hero" aria-label="About PSL2Speech">
        <div className="auth-hero-pattern" aria-hidden="true" />
        <FolkMandala className="auth-hero-mandala auth-hero-mandala-high" />
        <FolkMandala className="auth-hero-mandala auth-hero-mandala-low" />

        <div className="auth-hero-inner">
          <div className="auth-hero-top">
            <Link to="/" className="auth-hero-brand" aria-label="PSL2Speech translator home">
              <span className="auth-wordmark">
                PSL<span>2</span>Speech
              </span>
              <span className="auth-wordmark-tag" lang="ur" dir="rtl">
                اشارے سے آواز — برابری
              </span>
            </Link>
            <Link to="/" className="auth-home-link">
              <Icon name="activity" size={15} /> Translator home
            </Link>
          </div>

          <div className="auth-hero-copy">
            <span className="hero-eyebrow">
              <Icon name="activity" size={14} /> Pakistani Sign Language → Urdu text → Urdu speech
            </span>
            <h1>
              Give <em>every sign</em> a voice.
            </h1>
            <span className="auth-hero-urdu" lang="ur" dir="rtl">
              اپنا پاکستان، اپنی آواز!
            </span>
            <p>
              PSL2Speech bridges Deaf signers and hearing listeners with sentence-level recognition, readable Urdu
              transcripts and optional spoken output — while keeping every account and recording accountable.
            </p>
          </div>

          <ul className="auth-points">
            {POINTS.map((point) => (
              <li key={point.title}>
                <span className="auth-point-icon">
                  <Icon name={point.icon} size={18} />
                </span>
                <div>
                  <strong>{point.title}</strong>
                  <span>{point.text}</span>
                </div>
              </li>
            ))}
          </ul>

          <div className="hero-metrics">
            <div>
              <strong>7</strong>
              <span>pipeline stages</span>
            </div>
            <div>
              <strong>≤ 2 s</strong>
              <span>latency target</span>
            </div>
            <div>
              <strong>5</strong>
              <span>SRS actor roles</span>
            </div>
          </div>

          <p className="auth-hero-foot">Information Security semester project · FastAPI · React · SQLite</p>
        </div>

        <div className="auth-hero-trim" aria-hidden="true">
          <FolkTrim height={14} />
        </div>
      </section>

      <section className="auth-form-side">
        <div className="auth-form-side-pattern" aria-hidden="true" />
        <div className="auth-form-ornament auth-form-ornament-one" aria-hidden="true">
          <FolkStar size={34} />
        </div>
        <div className="auth-form-ornament auth-form-ornament-two" aria-hidden="true">
          <FolkStar size={22} />
        </div>
        <div className="auth-mobile-brand">
          <Link to="/" aria-label="PSL2Speech translator home">
            <span className="auth-wordmark auth-wordmark-dark">
              PSL<span>2</span>Speech
            </span>
            <span className="auth-wordmark-tag auth-wordmark-tag-dark" lang="ur" dir="rtl">
              اشارے سے آواز — برابری
            </span>
          </Link>
        </div>
        <div className="auth-card">
          <span className="auth-card-ribbon" aria-hidden="true">
            SIGN TO SPEECH
          </span>
          {children}
        </div>
        <p className="auth-legal">
          Authorised users only. Sign-in attempts, role changes and dataset actions are recorded in the append-only audit
          log.
        </p>
      </section>
    </div>
  );
}
