export const NAV_SECTIONS = [
  {
    label: "Workspace",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: "grid" },
      {
        to: "/live",
        label: "Live session",
        icon: "video",
        any: ["session:start", "session:read_all"],
      },
      {
        to: "/vocabulary",
        label: "Vocabulary",
        icon: "book",
        any: ["vocabulary:read"],
      },
      {
        to: "/dataset",
        label: "Dataset & consent",
        icon: "database",
        any: ["consent:write", "consent:read", "dataset:read"],
      },
    ],
  },
  {
    label: "Administration",
    items: [
      { to: "/users", label: "Users & roles", icon: "users", any: ["user:manage"] },
      { to: "/audit", label: "Audit log", icon: "shield", any: ["audit:read"] },
    ],
  },
  {
    label: "Account",
    items: [{ to: "/security", label: "Security & profile", icon: "lock" }],
  },
];

export const PAGE_TITLES = {
  "/dashboard": "Dashboard",
  "/live": "Live session",
  "/vocabulary": "Vocabulary",
  "/dataset": "Dataset & consent",
  "/users": "Users & roles",
  "/audit": "Audit log",
  "/security": "Security & profile",
};

export const PIPELINE_STAGES = [
  "Camera capture",
  "Hand & pose landmarks",
  "Normalisation",
  "Temporal segmentation",
  "Gloss recognition",
  "Urdu translation",
  "Speech synthesis",
];
