"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { pageContext } from "@/lib/agent/page-context";
import { AssistantChat } from "./assistant-chat";

type Status = { available: true; used: number; limit: number; operationsEnabled: boolean; voice?: boolean } | { available: false };

// Pages without the assistant on every page: signing in, the customer portal, the warehouse on the phone, and the
// assistant's own page, which has the full chat.
const WITHOUT_DOCK = /^\/(login|forgot-password|update-password|auth|portal|m|assistant)(\/|$)/;

export const DOCK_SHORTCUT = "Ctrl + /";
const isShortcut = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "Slash";

// The assistant on every page (owner decision of 05.12.2026, docs/ai-assistant.md): a button and Ctrl + / open it in a
// panel on the right over the page, which stays as it is. Mounted once in the root layout, so a conversation goes on
// from page to page. Questions carry the page they are asked from; the server tells the model only what
// src/lib/agent/page-context.ts recognizes and re-checks access to the open record. Shown only when the assistant's
// page would accept questions from this employee (/api/assistant/status).
export function AssistantDock() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const address = search ? `${pathname}?${search}` : pathname;
  const hidden = WITHOUT_DOCK.test(pathname);
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLElement>(null);
  const context = pageContext(address);

  useEffect(() => {
    if (hidden || status) return;
    let cancelled = false;
    fetch("/api/assistant/status", { cache: "no-store" })
      .then(response => response.ok ? response.json() as Promise<Status> : { available: false as const })
      .then(result => { if (!cancelled) setStatus(result.available ? result : { available: false }); })
      .catch(() => { if (!cancelled) setStatus({ available: false }); });
    return () => { cancelled = true; };
  }, [hidden, status]);

  const returnFocus = useRef(false);
  const close = useCallback(() => {
    returnFocus.current = true;
    setOpen(false);
  }, []);

  // Ctrl + Shift + / (voice-input.tsx) opens the panel and starts a recording in it.
  const openForVoice = useCallback(() => setOpen(true), []);

  useEffect(() => {
    if (hidden || !status?.available) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isShortcut(event)) return;
      event.preventDefault();
      setOpen(current => !current);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hidden, status]);

  // Opened, the question field takes the focus; closed, the button that opens the panel again gets it back.
  useEffect(() => {
    if (open) dock.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      returnFocus.current = false;
      launcher.current?.focus({ preventScroll: true });
    }
  }, [open]);

  if (hidden || !status?.available) return null;
  return <>
    {!open && <button ref={launcher} type="button" className="assistant-launcher" aria-expanded={false} aria-controls="assistant-dock"
      onClick={() => setOpen(true)} title={`Ассистент (${DOCK_SHORTCUT})`}>
      <span aria-hidden="true" className="assistant-launcher-mark">✦</span><span>Ассистент</span><kbd>{DOCK_SHORTCUT}</kbd>
    </button>}
    {/* Kept mounted while closed: the conversation and an unsent question stay. */}
    <aside ref={dock} id="assistant-dock" className="assistant-dock" aria-label="Ассистент" hidden={!open}
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); } }}>
      <header className="assistant-dock-bar">
        <div><strong>Ассистент</strong><small>{context ? `Сейчас: ${context.label}` : "Вопрос без привязки к странице"}</small></div>
        <button type="button" className="ghost assistant-dock-close" onClick={close}><span aria-hidden="true">×</span> Закрыть</button>
      </header>
      <AssistantChat variant="dock" page={address} initialUsed={status.used} limit={status.limit} operationsEnabled={status.operationsEnabled}
        voice={status.voice === true} active={open} onVoiceShortcut={openForVoice} />
    </aside>
  </>;
}
