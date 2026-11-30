// The theme of the interface (owner decision of 30.11.2026): light by default, dark, or as in the system of the
// device. It is remembered per device in a cookie, not per user: the same person may want a dark phone and a light
// office monitor. The value is only ever one of the three words below, so nothing else from the cookie reaches the page.
export const THEME_COOKIE = "nexus-theme";
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const DEFAULT_THEME: Theme = "light";
export const THEME_LABELS: Record<Theme, string> = { light: "Светлая", dark: "Тёмная", system: "Как в системе" };

export function readTheme(value: string | null | undefined): Theme {
  return (THEMES as readonly string[]).includes(value ?? "") ? value as Theme : DEFAULT_THEME;
}

/** The cookie a choice is saved in: the whole site, a year, sent only to this site, over HTTPS when the site is. */
export function themeCookie(theme: Theme, secure: boolean): string {
  return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
