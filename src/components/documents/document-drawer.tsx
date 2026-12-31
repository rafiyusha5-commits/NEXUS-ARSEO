"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
const FOCUSABLE = "a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,iframe";

// A document, or a step of adding one, over the list on the right (22.12.2026). What is open is in the address: a
// link can be sent, and the browser's Back closes it. Closing is a link too, so it works the same on the full page
// and in the shipment's own panel over the list of shipments (shipment-side-panel.tsx).
export function DocumentDrawer({ title, subtitle, closeHref, nav, place, children }: { title: string; subtitle?: ReactNode; closeHref: string; /** The previous and the next thing. */ nav?: ReactNode; /** What is open, when titles may repeat. */ place?: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    panel.current?.focus({ preventScroll: true });
    return () => {
      root.style.overflow = overflow;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  // «Всё верно» opens the next document in the same panel: from its top, and the keyboard stays in the panel though the
  // pressed button is gone.
  useEffect(() => {
    panel.current?.scrollTo({ top: 0 });
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
  }, [title, closeHref, subtitle, place]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        // Before the shipment's panel under this one hears it: one press closes one of them.
        event.preventDefault(); event.stopPropagation();
        if (typing(event.target)) (event.target as HTMLElement).blur(); else close.current?.click();
      }
      if (event.key !== "Tab" || !panel.current) return;
      // What is folded («Заменить файл», «Удалить») keeps its place in the layout but cannot take the focus.
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(item => item.checkVisibility ? item.checkVisibility() : item.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (event.shiftKey && (at === first || at === panel.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return <div className="doc-drawer-layer">
    <div className="doc-drawer-scrim" aria-hidden="true" onClick={() => close.current?.click()}/>
    <section ref={panel} className="doc-drawer" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <header className="doc-drawer-head">
        <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <div className="doc-drawer-tools">{nav}<Link ref={close} className="ghost button-link compact" href={closeHref} prefetch={false} scroll={false}><span aria-hidden="true">×</span> Закрыть</Link></div>
      </header>
      {children}
    </section>
  </div>;
}
