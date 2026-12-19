export default function Logo({ subtitle = true, className = "" }) {
  return (
    <span className={`brand ${className}`.trim()}>
      <span className="brand-word">
        PSL<span className="brand-two">2</span>Speech
      </span>
      {subtitle && (
        <span className="brand-tag" lang="ur" dir="rtl">
          اشارے سے آواز — برابری
        </span>
      )}
    </span>
  );
}
