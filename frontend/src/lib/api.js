export const API_BASE = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

let accessToken = null;
let refreshInFlight = null;
let sessionExpiredHandler = null;

/** Register a callback fired when the refresh session is definitively rejected. */
export function onSessionExpired(handler) {
  sessionExpiredHandler = handler;
  return () => {
    if (sessionExpiredHandler === handler) sessionExpiredHandler = null;
  };
}

export class ApiError extends Error {
  constructor(message, status = 0, problems = [], retryAfter = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.problems = problems;
    this.retryAfter = retryAfter;
  }
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export function getAccessToken() {
  return accessToken;
}

function readCookie(name) {
  const parts = document.cookie ? document.cookie.split("; ") : [];
  for (const part of parts) {
    const index = part.indexOf("=");
    if (part.slice(0, index) === name) {
      return decodeURIComponent(part.slice(index + 1));
    }
  }
  return null;
}

function csrfHeaders() {
  const token = readCookie("psl2s_csrf");
  return token ? { "X-CSRF-Token": token } : {};
}

function describeError(payload, status, response) {
  let message = `Request failed (${status})`;
  let problems = [];
  if (typeof payload === "string" && payload) {
    message = payload;
  } else if (payload && typeof payload === "object") {
    const detail = payload.detail;
    if (typeof detail === "string") {
      message = detail;
    } else if (detail && typeof detail === "object" && !Array.isArray(detail)) {
      message = detail.message || message;
      problems = Array.isArray(detail.problems) ? detail.problems : [];
    } else if (Array.isArray(detail)) {
      problems = detail.map((item) => {
        const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : "";
        return field ? `${field}: ${item.msg}` : item.msg;
      });
      message = "Please correct the highlighted fields";
    }
  }
  if (status === 429) {
    message = message || "Too many attempts. Please wait and try again.";
  }
  const retryAfter = response.headers.get("Retry-After");
  return { message, problems, retryAfter };
}

async function send(path, options = {}) {
  const {
    method = "GET",
    body,
    headers = {},
    withAuth = true,
    useCsrf = false,
  } = options;

  const finalHeaders = { ...headers };
  if (body !== undefined) finalHeaders["Content-Type"] = "application/json";
  if (withAuth && accessToken) finalHeaders.Authorization = `Bearer ${accessToken}`;
  if (useCsrf) Object.assign(finalHeaders, csrfHeaders());

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: finalHeaders,
      credentials: "include",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Cannot reach the PSL2Speech API. Is the backend running on port 8000?", 0);
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const { message, problems, retryAfter } = describeError(payload, response.status, response);
    throw new ApiError(message, response.status, problems, retryAfter);
  }
  return payload;
}

/** Exchange the HttpOnly refresh cookie (plus CSRF header) for a new access token. */
export async function refreshSession() {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const data = await send("/auth/refresh", {
          method: "POST",
          withAuth: false,
          useCsrf: true,
        });
        accessToken = data.access_token;
        return data;
      } catch (error) {
        accessToken = null;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          sessionExpiredHandler?.();
        }
        throw error;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

/** Authenticated request with a single transparent refresh-and-retry on 401. */
export async function api(path, options = {}) {
  try {
    return await send(path, options);
  } catch (error) {
    const skipRefresh =
      options.noRetry ||
      path.startsWith("/auth/refresh") ||
      path.startsWith("/auth/login") ||
      path.startsWith("/auth/register");
    if (error instanceof ApiError && error.status === 401 && !skipRefresh) {
      try {
        await refreshSession();
        return await send(path, options);
      } catch (refreshError) {
        if (refreshError instanceof ApiError && refreshError.status === 0) throw refreshError;
        accessToken = null;
        throw error;
      }
    }
    throw error;
  }
}
