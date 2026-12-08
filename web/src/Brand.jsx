import logo from "./assets/bigbungi-logo.svg?no-inline";

export function BrandName() {
  return (
    <svg className="brand-name" viewBox="0 0 137 48" role="img" aria-label="빅분기">
      <use href={`${logo}#name`} />
    </svg>
  );
}

export function BrandLogo({ subtitle = false }) {
  return (
    <>
      <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
        <use href={`${logo}#mark`} />
      </svg>
      <span className="brand-caption">
        <BrandName />
        {subtitle && <small>BigBunGi</small>}
      </span>
    </>
  );
}

export default function Brand({ onClick, subtitle = false }) {
  return (
    <a className="brand" href={onClick ? "#home" : "/"} aria-label="빅분기 홈"
      onClick={onClick && (event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onClick();
      })}>
      <BrandLogo subtitle={subtitle} />
    </a>
  );
}
