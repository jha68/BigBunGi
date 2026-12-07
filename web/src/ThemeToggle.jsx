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
  const index = Math.max(0, themes.findIndex(theme => theme.value === current));
  const { label, icon: Icon } = themes[index];
  const next = themes[(index + 1) % themes.length];
  return (
    <button className="theme-toggle" type="button" title={`${next.label}로 변경`}
      aria-label={`화면 테마 변경, 현재 ${label}, 다음 ${next.label}`}
      onClick={() => window.dispatchEvent(new CustomEvent("bigbungi:select-theme", { detail: next.value }))}>
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
