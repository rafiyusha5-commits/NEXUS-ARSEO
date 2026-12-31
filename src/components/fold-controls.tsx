"use client";

import { useEffect } from "react";
import { foldsCookie, parseFolds, rememberFold, FOLDS_COOKIE } from "@/lib/ui/folds";

// Remembers on this device what a person opens or folds (src/lib/ui/folds.ts), and offers to open or fold every block
// of the page at once. One per page with folding blocks. A choice equal to the block's default is forgotten.
function remember(event: Event, within?: string) {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.dataset.fold || within && !details.closest(within)) return;
  const cookie = document.cookie.split("; ").find(item => item.startsWith(`${FOLDS_COOKIE}=`))?.slice(FOLDS_COOKIE.length + 1);
  const next = rememberFold(parseFolds(cookie), details.dataset.fold, details.open, details.dataset.foldDefault === "1");
  document.cookie = foldsCookie(next, window.location.protocol === "https:");
}

// A link to a block or a row inside a folded block («#document-check», «#source-result-…») opens the blocks around
// it first, then scrolls to it: a link never lands on something hidden.
function reveal(id: string) {
  const target = id ? document.getElementById(id) : null;
  if (!target) return;
  for (let node: HTMLElement | null = target; node; node = node.parentElement)
    if (node instanceof HTMLDetailsElement && !node.open && (node !== target || node.dataset.fold)) node.open = true;
  target.scrollIntoView({ block: "start" });
}
const revealHash = () => reveal(decodeURIComponent(window.location.hash.slice(1)));
function revealClicked(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='#']") : null;
  // Clicking the same link again fires no hashchange: reveal after the browser has moved to it.
  if (link) window.setTimeout(() => reveal(decodeURIComponent(link.hash.slice(1))), 0);
}

/** `within`: a selector of the part of the page these buttons belong to; other blocks are neither moved nor remembered. */
export function FoldControls({ openLabel = "Развернуть всё", closeLabel = "Свернуть всё", within }: { openLabel?: string; closeLabel?: string; within?: string }) {
  useEffect(() => {
    // "toggle" does not bubble: it is caught on its way down.
    const toggled = (event: Event) => remember(event, within);
    document.addEventListener("toggle", toggled, true);
    document.addEventListener("click", revealClicked);
    window.addEventListener("hashchange", revealHash);
    revealHash();
    return () => {
      document.removeEventListener("toggle", toggled, true);
      document.removeEventListener("click", revealClicked);
      window.removeEventListener("hashchange", revealHash);
    };
  }, [within]);
  const all = (open: boolean) => document.querySelectorAll<HTMLDetailsElement>(`${within ? `${within} ` : ""}details[data-fold]`).forEach(details => { details.open = open; });
  return <div className="fold-controls">
    <button type="button" className="ghost" onClick={() => all(true)}>{openLabel}</button>
    <button type="button" className="ghost" onClick={() => all(false)}>{closeLabel}</button>
  </div>;
}
