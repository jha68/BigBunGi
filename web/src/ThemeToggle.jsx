import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import "./theme.css";

const storageKey = "bigbungi.theme";
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const root = document.documentElement;

function isDark() {
  return root.dataset.theme ? root.dataset.theme === "dark" : systemTheme.matches;
}

export default function ThemeToggle() {
  const [dark, setDark] = useState(isDark);

  useEffect(() => {
    function updateFromSystem() {
      setDark(isDark());
    }

    function updateFromStorage(event) {
      if (event.storageArea !== window.localStorage) return;
      if (event.key !== storageKey && event.key !== null) return;
      const theme = event.newValue;
      if (theme === "light" || theme === "dark") root.dataset.theme = theme;
      else delete root.dataset.theme;
      setDark(isDark());
    }

    systemTheme.addEventListener("change", updateFromSystem);
    window.addEventListener("storage", updateFromStorage);
    updateFromSystem();
    return () => {
      systemTheme.removeEventListener("change", updateFromSystem);
      window.removeEventListener("storage", updateFromStorage);
    };
  }, []);

  function toggle() {
    const theme = isDark() ? "light" : "dark";
    root.dataset.theme = theme;
    setDark(theme === "dark");
    try {
      localStorage.setItem(storageKey, theme);
    } catch {}
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label="다크 모드"
      aria-pressed={dark}
      title={dark ? "라이트 모드로 전환" : "다크 모드로 전환"}
      onClick={toggle}
    >
      {dark ? (
        <Sun size={18} aria-hidden="true" />
      ) : (
        <Moon size={18} aria-hidden="true" />
      )}
    </button>
  );
}
