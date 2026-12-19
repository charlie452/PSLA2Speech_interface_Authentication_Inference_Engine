import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../components/Icon.jsx";
import { Banner, EmptyState, ErrorBanner, LoadingBlock, StatCard, StatusBadge } from "../components/ui.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../lib/api.js";
import { formatDate, initials } from "../lib/format.js";
import { ROLE_LABELS } from "../lib/permissions.js";

const ROLE_VALUES = ["signer", "listener", "collector", "expert", "developer"];

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const toast = useToast();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (appliedQuery) params.set("q", appliedQuery);
      if (roleFilter) params.set("role", roleFilter);
      const rows = await api(`/users?${params.toString()}`);
      setUsers(rows);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [appliedQuery, roleFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const summary = useMemo(
    () => ({
      total: users.length,
      active: users.filter((item) => item.is_active).length,
      developers: users.filter((item) => item.role === "developer").length,
      mfa: users.filter((item) => item.totp_enabled).length,
    }),
    [users],
  );

  const handleSearch = (event) => {
    event.preventDefault();
    setAppliedQuery(queryInput.trim());
  };

  const changeRole = async (target, role) => {
    if (role === target.role) return;
    setBusyId(target.id);
    try {
      const updated = await api(`/users/${target.id}/role`, { method: "PATCH", body: { role } });
      setUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`${target.full_name} is now ${ROLE_LABELS[updated.role] || updated.role}.`);
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setBusyId(null);
    }
  };

  const toggleStatus = async (target) => {
    setBusyId(target.id);
    try {
      const updated = await api(`/users/${target.id}/status`, {
        method: "PATCH",
        body: { is_active: !target.is_active },
      });
      setUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`${target.full_name} was ${updated.is_active ? "reactivated" : "deactivated"}.`);
    } catch (err) {
      toast.error(err.message, err.problems);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Users & roles</h2>
          <p>
            Assign the five SRS actor roles and enable or disable accounts. Every role change and status change is
            recorded in the audit trail with your account and IP address.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </div>

      <Banner tone="info" icon="shield" title="Role safety rails">
        Public registration can only create Signer or Hearing Listener accounts. The last Developer account cannot be
        demoted or deactivated, and you cannot deactivate your own account.
      </Banner>

      <section className="stat-grid" aria-label="User summary">
        <StatCard icon="users" label="Accounts listed" value={summary.total} hint="matching current filters" tone="teal" />
        <StatCard icon="check" label="Active accounts" value={summary.active} hint="enabled for sign-in" tone="blue" />
        <StatCard icon="shield" label="Two-factor enabled" value={summary.mfa} hint="TOTP-protected accounts" tone="navy" />
        <StatCard icon="key" label="Developers" value={summary.developers} hint="administrator-equivalent role" tone="amber" />
      </section>

      <ErrorBanner error={error} onRetry={load} />

      <section className="card">
        <form className="toolbar" onSubmit={handleSearch}>
          <div className="input-wrap toolbar-search">
            <Icon name="search" size={16} />
            <input
              className="input has-icon"
              type="search"
              placeholder="Search name or email…"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              aria-label="Search users"
            />
          </div>
          <select
            className="select toolbar-select"
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            aria-label="Filter by role"
          >
            <option value="">All roles</option>
            {ROLE_VALUES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary btn-sm">
            <Icon name="search" size={14} /> Search
          </button>
          {(appliedQuery || roleFilter || queryInput) && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setQueryInput("");
                setAppliedQuery("");
                setRoleFilter("");
              }}
            >
              Clear filters
            </button>
          )}
        </form>

        {loading ? (
          <LoadingBlock label="Loading accounts…" />
        ) : users.length === 0 ? (
          <EmptyState
            icon="users"
            title="No accounts match"
            text="Try a different search term or role filter."
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>2FA</th>
                  <th>Last sign-in</th>
                  <th>Created</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {users.map((item) => {
                  const isSelf = item.id === currentUser.id;
                  const busy = busyId === item.id;
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="user-cell">
                          <span className="avatar avatar-sm">{initials(item.full_name)}</span>
                          <div className="cell-stack">
                            <strong>
                              {item.full_name}
                              {isSelf && <span className="self-tag">you</span>}
                            </strong>
                            <span className="cell-sub">{item.email}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <select
                          className="select select-sm"
                          value={item.role}
                          onChange={(event) => changeRole(item, event.target.value)}
                          disabled={busy}
                          aria-label={`Role for ${item.full_name}`}
                        >
                          {ROLE_VALUES.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <StatusBadge
                          status={item.is_active ? "active" : "none"}
                          label={item.is_active ? "Active" : "Disabled"}
                        />
                      </td>
                      <td>
                        {item.totp_enabled ? (
                          <span className="pill pill-ok">
                            <Icon name="shield" size={12} /> On
                          </span>
                        ) : (
                          <span className="pill pill-neutral">Off</span>
                        )}
                      </td>
                      <td className="nowrap">{item.last_login_at ? formatDate(item.last_login_at) : "Never"}</td>
                      <td className="nowrap">{formatDate(item.created_at)}</td>
                      <td>
                        <button
                          type="button"
                          className={item.is_active ? "btn btn-outline btn-sm" : "btn btn-primary btn-sm"}
                          onClick={() => toggleStatus(item)}
                          disabled={busy || isSelf}
                          title={
                            isSelf
                              ? "You cannot deactivate your own account"
                              : item.is_active
                                ? "Block this account from signing in"
                                : "Allow this account to sign in again"
                          }
                        >
                          {item.is_active ? "Deactivate" : "Activate"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
