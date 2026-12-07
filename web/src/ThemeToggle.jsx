import { useSyncExternalStore } from "react";
import { Moon, Sun, Waves } from "lucide-react";
import "./theme.css";

const themes = [
  { value: "editorial-dark", label: "다크 모드", icon: Moon },
  { value: "bright", label: "라이트 모드", icon: Sun },
  { value: "cool-blue", label: "쿨 블루 모드", icon: Waves },
];

function subscribe(update) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export default function ThemeToggle() {
  const current = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme);
  return (
    <div className="theme-toggle" role="group" aria-label="화면 테마">
      {themes.map(({ value, label, icon: Icon }) => (
        <button key={value} type="button" title={label} aria-label={label} aria-pressed={current === value}
          onClick={() => window.dispatchEvent(new CustomEvent("bigbungi:select-theme", { detail: value }))}>
          <Icon size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
