// Mirrors backend/app/security/rbac.py. The server is the source of truth;
// this copy only hides controls the current role cannot use.

export const ROLE_LABELS = {
  signer: "Signer",
  listener: "Hearing Listener",
  collector: "Data Collector",
  expert: "PSL Expert",
  developer: "Developer",
};

const SIGNER = [
  "profile:read",
  "profile:update",
  "session:start",
  "session:stop",
  "session:read_own",
  "transcript:read_own",
  "vocabulary:read",
  "consent:write",
  "model:read",
];

const LISTENER = [
  "profile:read",
  "profile:update",
  "session:read_all",
  "transcript:read_all",
  "vocabulary:read",
  "model:read",
];

const COLLECTOR = [
  "profile:read",
  "profile:update",
  "session:start",
  "session:stop",
  "session:read_all",
  "transcript:read_all",
  "vocabulary:read",
  "vocabulary:write",
  "consent:read",
  "consent:write",
  "dataset:read",
  "dataset:write",
  "model:read",
];

const EXPERT = [
  "profile:read",
  "profile:update",
  "session:read_all",
  "transcript:read_all",
  "vocabulary:read",
  "vocabulary:write",
  "vocabulary:verify",
  "consent:read",
  "dataset:read",
  "model:read",
];

const ALL = [
  "profile:read",
  "profile:update",
  "session:start",
  "session:stop",
  "session:read_own",
  "session:read_all",
  "transcript:read_own",
  "transcript:read_all",
  "vocabulary:read",
  "vocabulary:write",
  "vocabulary:verify",
  "consent:read",
  "consent:write",
  "dataset:read",
  "dataset:write",
  "model:read",
  "model:train",
  "model:evaluate",
  "audit:read",
  "user:manage",
  "settings:manage",
];

export const ROLE_PERMISSIONS = {
  signer: SIGNER,
  listener: LISTENER,
  collector: COLLECTOR,
  expert: EXPERT,
  developer: ALL,
};

export function hasPermission(role, permission) {
  return (ROLE_PERMISSIONS[role] || []).includes(permission);
}

export const DOMAIN_LABELS = {
  greetings: "Greetings",
  directions: "Directions",
  education: "Education",
  medical: "Basic medical",
  general: "General",
};

export const DOMAIN_OPTIONS = ["greetings", "directions", "education", "medical", "general"];
