"use client";

import { useSyncExternalStore } from "react";
import { themeKey, type Theme } from "@/lib/theme";
import { Icon } from "./ui";

const themeEvent = "cloudploy-theme-change";

function subscribe(notify: () => void) {
  function sync(event: StorageEvent) {
    if (event.key !== themeKey && event.key !== null) return;
    document.documentElement.dataset.theme = event.newValue === "light" ? "light" : "dark";
    notify();
  }
  window.addEventListener(themeEvent, notify);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(themeEvent, notify);
    window.removeEventListener("storage", sync);
  };
}

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function defaultTheme(): Theme {
  return "dark";
}

function changeTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // The current tab still updates when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(themeEvent));
}

export function ThemeSwitch() {
  const theme = useSyncExternalStore(subscribe, currentTheme, defaultTheme);
  return (
    <div className="theme-switch" role="group" aria-label="Color theme">
      <button type="button" data-mode="light" aria-pressed={theme === "light"} onClick={() => changeTheme("light")}><Icon name="sun" size={15} /> Light</button>
      <button type="button" data-mode="dark" aria-pressed={theme === "dark"} onClick={() => changeTheme("dark")}><Icon name="moon" size={15} /> Dark</button>
    </div>
  );
}
