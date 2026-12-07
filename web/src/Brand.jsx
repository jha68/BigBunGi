export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true">B</span>;
}

export default function Brand({ onClick, subtitle = false }) {
  return (
    <a className="brand" href={onClick ? "#home" : "/"} aria-label="빅분기 홈"
      onClick={onClick && (event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onClick();
      })}>
      <BrandMark />
      <span>빅분기<span className="brand-dot">.</span>{subtitle && <small>BigBunGi</small>}</span>
    </a>
  );
}
