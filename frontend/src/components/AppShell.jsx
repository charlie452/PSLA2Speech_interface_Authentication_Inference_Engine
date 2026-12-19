import { useEffect, useState } from "react";
import { NavLink, Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { NAV_SECTIONS, PAGE_TITLES } from "../lib/nav.js";
import { ROLE_LABELS } from "../lib/permissions.js";
import { cx, initials } from "../lib/format.js";
import Icon from "./Icon.jsx";
import Logo from "./Logo.jsx";

export default function AppShell() {
  const { user, can, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const title = PAGE_TITLES[location.pathname] || "PSL2Speech";

  const handleLogout = async () => {
    await logout();
    toast.info("Signed out securely.");
    navigate("/login", { replace: true });
  };

  return (
    <div className={cx("shell", open && "nav-open")}>
      {open && <div className="sidebar-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />}

      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-top">
          <Link to="/" className="sidebar-brand" aria-label="PSL2Speech translator home">
            <Logo size={38} />
          </Link>
          <button
            type="button"
            className="btn btn-icon btn-ghost sidebar-close"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <Link to="/" className="sidebar-home-link">
          <Icon name="activity" size={16} />
          <span>Translator home</span>
          <Icon name="arrowRight" size={14} />
        </Link>

        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((section) => {
            const items = section.items.filter((item) => !item.any || item.any.some((p) => can(p)));
            if (items.length === 0) return null;
            return (
              <div className="nav-group" key={section.label}>
                <span className="nav-label">{section.label}</span>
                {items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => cx("nav-item", isActive && "active")}
                  >
                    <Icon name={item.icon} size={18} />
                    <span>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-note">
            <Icon name="shield" size={15} />
            <span>Role-based access is enforced on the server. Sensitive actions are written to the audit trail.</span>
          </div>
          <button type="button" className="btn btn-sidebar-logout" onClick={handleLogout}>
            <Icon name="logout" size={17} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="shell-main">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-menu"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
          >
            <Icon name="menu" size={20} />
          </button>
          <div className="topbar-title">
            <span className="crumb">PSL2Speech workspace</span>
            <h1>{title}</h1>
          </div>
          <div className="topbar-right">
            <Link to="/" className="topbar-home" title="Open the public translator home">
              <Icon name="activity" size={15} />
              <span>Translator</span>
            </Link>
            <Link
              to="/security"
              className={cx("pill topbar-2fa", user.totp_enabled ? "pill-ok" : "pill-warn")}
              title="Two-factor authentication status"
            >
              <Icon name="shield" size={13} /> 2FA {user.totp_enabled ? "on" : "off"}
            </Link>
            <span className="topbar-user">
              <span className="avatar avatar-sm">{initials(user.full_name)}</span>
              <span className="topbar-user-text">
                <strong>{user.full_name}</strong>
                <small>{ROLE_LABELS[user.role] || user.role}</small>
              </span>
            </span>
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
