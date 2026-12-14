export default function TabList({ label, className, listRef, children }) {
  function moveFocus(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = [...event.currentTarget.querySelectorAll('button[role="tab"]:enabled')];
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  }

  return <div role="tablist" aria-label={label} className={className} ref={listRef} onKeyDown={moveFocus}>{children}</div>;
}

export function TabButton({ active, className = "", ...props }) {
  return (
    <button
      {...props}
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      className={active ? ("active " + className).trim() : className}
    />
  );
}
