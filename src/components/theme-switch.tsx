"use client";

import { useSyncExternalStore } from "react";
import { readTheme, THEME_LABELS, THEMES, themeCookie, type Theme } from "@/lib/theme/theme";

// The switch of the theme: three buttons, the chosen one pressed. The page arrives already in its theme
// (src/app/layout.tsx reads the cookie into <html data-theme>), so the switch only reads that attribute and changes it:
// a click repaints the page at once and saves the choice for this device. The server does not know the attribute
// while rendering the menu, so no button is pressed until the page has loaded.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
const current = () => readTheme(document.documentElement.dataset.theme);
const unknown = () => null;

function choose(theme: Theme) {
  document.cookie = themeCookie(theme, window.location.protocol === "https:");
  document.documentElement.dataset.theme = theme;
}

export function ThemeSwitch() {
  const theme = useSyncExternalStore<Theme | null>(subscribe, current, unknown);
  return <div className="theme-switch" role="group" aria-label="Тема оформления">
    {THEMES.map(item => <button type="button" key={item} aria-pressed={theme === item} onClick={() => choose(item)}>{THEME_LABELS[item]}</button>)}
  </div>;
}
