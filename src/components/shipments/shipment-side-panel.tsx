"use client";

import { useCallback, useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SHIPMENT_LIST_PATH, panelCookie, panelLinkTarget } from "@/lib/shipments/side-panel";

// The list of shipments as it was last shown, filters included, and the length of the browser's history when a panel
// opened over it. Kept by the list, which stays mounted under the panel: Next mounts the panel anew after an action's
// redirect, so the panel itself cannot keep them.
let listHref = SHIPMENT_LIST_PATH;
let openedAtLength: number | null = null;

// Rendered by the list of shipments. The address bar changes when a panel opens, so only the list's own address counts.
export function RememberShipmentList() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    if (pathname === SHIPMENT_LIST_PATH) {
      listHref = search ? `${pathname}?${search}` : pathname;
      openedAtLength = null;
    } else if (openedAtLength === null) openedAtLength = window.history.length;
  }, [pathname, search]);
  return null;
}

const unmark = () => { document.cookie = panelCookie(null, window.location.protocol === "https:"); };

// Next showed the panel where the full page belongs (src/lib/shipments/side-panel.ts, opensInPanel): load the page.
export function OpenFullPage() {
  useEffect(() => {
    unmark();
    window.location.replace(window.location.href);
  }, []);
  return null;
}

const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// The card of a shipment in a panel on the right over the list (owner decision of 05.12.2026). The address is the
// card's: a reload or a shared link opens the full page, and so does «Открыть полностью». Closing (the button, Esc, a
// click on the list, the browser's Back) returns to the list where it was.
export function ShipmentSidePanel({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${pathname}?${search}` : pathname;
  const panel = useRef<HTMLElement>(null);

  // Tabs and links to the same card replace the panel's entry in history; an action's redirect or an anchor adds one.
  // Closing goes back to the list when the panel is still the one entry after it, and opens the list again otherwise.
  const close = useCallback(() => {
    if (openedAtLength !== null && window.history.length === openedAtLength) router.back();
    else router.push(listHref, { scroll: false });
  }, [router]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const page = document.querySelector(".shipments-page");
    const root = document.documentElement;
    const overflow = root.style.overflow;
    page?.setAttribute("inert", "");
    root.style.overflow = "hidden";
    panel.current?.focus({ preventScroll: true });
    // Leaving the page (a reload, «Открыть полностью») unmounts nothing: the mark is cleared on the way out as well.
    window.addEventListener("pagehide", unmark);
    return () => {
      window.removeEventListener("pagehide", unmark);
      unmark();
      page?.removeAttribute("inert");
      root.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !editable(event.target)) close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  // Links inside the panel go through the router directly, and links to the same card are not prefetched in the panel
  // (ShipmentView, embedded): a link Next prefetched from inside an intercepted route changes the address but not the
  // card, and a move to the address already shown empties the list under the panel (Next 16.4.6). Other sites, files,
  // downloads, new tabs and anchors are left alone.
  const followLink = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    if (!anchor || anchor.hasAttribute("download") || anchor.hasAttribute("data-full-page")) return;
    if (anchor.target && anchor.target !== "_self") return;
    const target = panelLinkTarget(anchor.href, window.location.href);
    if (!target) return;
    event.preventDefault();
    if (target.current) return;
    if (target.sameCard) {
      // The server can tell this move from a tab of the full card only by the cookie (opensInPanel).
      document.cookie = panelCookie(pathname.split("/")[2] ?? null, window.location.protocol === "https:");
      router.replace(target.href, { scroll: false });
    } else router.push(target.href);
  };

  return <div className="side-panel-layer">
    <div className="side-panel-scrim" aria-hidden="true" onClick={close}/>
    <section ref={panel} className="side-panel" role="dialog" aria-modal="true" aria-label="Карточка поставки" tabIndex={-1} onClickCapture={followLink}>
      <div className="side-panel-bar">
        <a className="ghost button-link" href={here} data-full-page onClick={unmark}>Открыть полностью</a>
        <button type="button" className="ghost side-panel-close" onClick={close}><span aria-hidden="true">×</span> Закрыть</button>
      </div>
      {children}
    </section>
  </div>;
}
