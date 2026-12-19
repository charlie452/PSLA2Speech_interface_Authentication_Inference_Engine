import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, onSessionExpired, refreshSession, setAccessToken } from "../lib/api.js";
import { hasPermission } from "../lib/permissions.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => setUser(null));
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await refreshSession();
        if (active) setUser(data.user);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const applySession = useCallback((data) => {
    setAccessToken(data.access_token);
    setUser(data.user);
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await api("/auth/login", {
      method: "POST",
      body: { email, password },
      withAuth: false,
    });
    if (data.mfa_required) {
      return { mfaRequired: true, mfaToken: data.mfa_token };
    }
    applySession(data);
    return { mfaRequired: false };
  }, [applySession]);

  const verifyMfa = useCallback(async (mfaToken, code) => {
    const data = await api("/auth/login/2fa", {
      method: "POST",
      body: { mfa_token: mfaToken, code },
      withAuth: false,
    });
    applySession(data);
    return data.user;
  }, [applySession]);

  const register = useCallback(async (payload) => {
    return api("/auth/register", {
      method: "POST",
      body: payload,
      withAuth: false,
    });
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", useCsrf: true, noRetry: true });
    } catch {
      // Even if the server is unreachable, clear local state.
    }
    setAccessToken(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const fresh = await api("/auth/me");
    setUser(fresh);
    return fresh;
  }, []);

  const value = useMemo(
    () => ({
      user,
      booting,
      login,
      verifyMfa,
      register,
      logout,
      refreshUser,
      applySession,
      can: (permission) => hasPermission(user?.role, permission),
      canAny: (...permissions) => permissions.some((p) => hasPermission(user?.role, p)),
    }),
    [user, booting, login, verifyMfa, register, logout, refreshUser, applySession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
