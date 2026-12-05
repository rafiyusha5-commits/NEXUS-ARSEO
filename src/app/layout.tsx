import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies, headers } from "next/headers";
import { Suspense } from "react";
import { AssistantDock } from "@/components/assistant/assistant-dock";
import { readTheme, THEME_COOKIE } from "@/lib/theme/theme";
import "./globals.css";

// ARSEO brand type: Jost (close to the site's geometric headings) and Golos Text for interface text.
// Vendored originals include Latin/Cyrillic; neither builds nor browsers need Google Fonts.
const display = localFont({ src: "./fonts/Jost-Variable.ttf", weight: "500 700", style: "normal", variable: "--font-display", display: "swap" });
const body = localFont({ src: "./fonts/GolosText-Variable.ttf", weight: "400 700", style: "normal", variable: "--font-body", display: "swap" });

export const metadata: Metadata = {
  title: "Nexus-ARSEO",
  description: "Управление импортом, экспортом и логистикой ТОО ARSEO",
};

// Reading the request headers renders every page per request, so each response carries the nonce of its own
// Content-Security-Policy (src/proxy.ts); Next.js adds the nonce to its scripts itself. The theme comes from the
// cookie of this device (src/lib/theme/theme.ts), so the page arrives already in it: no script, no flash.
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await headers();
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);
  // The assistant on every page lives here, outside the pages, so a conversation goes on from page to page; it shows
  // itself only to employees the assistant accepts questions from (src/components/assistant/assistant-dock.tsx).
  return <html lang="ru" data-theme={theme} data-scroll-behavior="smooth" className={`${display.variable} ${body.variable}`}><body>{children}<Suspense fallback={null}><AssistantDock /></Suspense></body></html>;
}
