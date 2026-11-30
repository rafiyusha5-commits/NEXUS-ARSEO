"use client";

import { useEffect } from "react";
import { foldsCookie, parseFolds, rememberFold, FOLDS_COOKIE } from "@/lib/ui/folds";

// Remembers on this device what a person opens or folds (src/lib/ui/folds.ts), and offers to open or fold every block
// of the page at once. One per page with folding blocks. A choice equal to the block's default is forgotten.
function remember(event: Event) {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.dataset.fold) return;
  const cookie = document.cookie.split("; ").find(item => item.startsWith(`${FOLDS_COOKIE}=`))?.slice(FOLDS_COOKIE.length + 1);
  const next = rememberFold(parseFolds(cookie), details.dataset.fold, details.open, details.dataset.foldDefault === "1");
  document.cookie = foldsCookie(next, window.location.protocol === "https:");
}

export function FoldControls({ openLabel = "Развернуть всё", closeLabel = "Свернуть всё" }: { openLabel?: string; closeLabel?: string }) {
  useEffect(() => {
    // "toggle" does not bubble: it is caught on its way down.
    document.addEventListener("toggle", remember, true);
    return () => document.removeEventListener("toggle", remember, true);
  }, []);
  const all = (open: boolean) => document.querySelectorAll<HTMLDetailsElement>("details[data-fold]").forEach(details => { details.open = open; });
  return <div className="fold-controls">
    <button type="button" className="ghost" onClick={() => all(true)}>{openLabel}</button>
    <button type="button" className="ghost" onClick={() => all(false)}>{closeLabel}</button>
  </div>;
}
