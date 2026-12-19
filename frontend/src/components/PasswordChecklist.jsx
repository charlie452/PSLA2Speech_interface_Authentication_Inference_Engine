const RULES = [
  { label: "At least 12 characters", test: (v) => v.length >= 12 },
  { label: "Uppercase and lowercase letters", test: (v) => /[A-Z]/.test(v) && /[a-z]/.test(v) },
  { label: "At least one digit", test: (v) => /\d/.test(v) },
  { label: "At least one symbol", test: (v) => /[^A-Za-z0-9]/.test(v) },
  {
    label: "No common words (password, qwerty, …)",
    test: (v) => v.length > 0 && !/password|qwerty|letmein|welcome|iloveyou|changeme|abc123|123456/i.test(v),
  },
  { label: "No character repeated 3+ times", test: (v) => v.length > 0 && !/(.)\1{2,}/.test(v) },
];

export default function PasswordChecklist({ value }) {
  return (
    <ul className="checklist">
      {RULES.map((rule) => {
        const ok = rule.test(value || "");
        return (
          <li key={rule.label} className={ok ? "ok" : ""}>
            <span className="check-dot">{ok ? "✓" : "•"}</span>
            {rule.label}
          </li>
        );
      })}
    </ul>
  );
}

export function isPasswordStrong(value) {
  return RULES.every((rule) => rule.test(value || ""));
}
