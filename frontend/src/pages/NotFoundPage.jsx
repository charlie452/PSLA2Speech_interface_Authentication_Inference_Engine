import { Link } from "react-router-dom";
import Icon from "../components/Icon.jsx";
import { FolkStar, FolkTrim } from "../components/Folk.jsx";
import { useAuth } from "../context/AuthContext.jsx";

export default function NotFoundPage() {
  const { user } = useAuth();

  return (
    <div className="not-found-page">
      <div className="not-found">
        <div className="not-found-ornament" aria-hidden="true">
          <FolkStar size={30} />
        </div>
        <span className="not-found-urdu" lang="ur" dir="rtl">
          یہ صفحہ موجود نہیں
        </span>
        <span className="not-found-code">404</span>
        <h2>That page doesn't exist</h2>
        <p>
          The link may be outdated, or the page may have moved. Head back to the translator or open your workspace to
          get back on track.
        </p>
        <div className="not-found-actions">
          <Link to="/" className="btn btn-primary">
            <Icon name="activity" size={16} /> Translator home
          </Link>
          {user ? (
            <Link to="/dashboard" className="btn btn-outline">
              <Icon name="grid" size={16} /> Back to dashboard
            </Link>
          ) : (
            <Link to="/login" className="btn btn-outline">
              <Icon name="lock" size={16} /> Sign in
            </Link>
          )}
        </div>
      </div>
      <div className="not-found-trim" aria-hidden="true">
        <FolkTrim height={16} />
      </div>
    </div>
  );
}
