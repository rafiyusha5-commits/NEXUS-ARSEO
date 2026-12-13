"use client";

import { useEffect, useRef } from "react";
import { extractShipmentSourcesAction } from "@/app/shipments/source-document-actions";

// After «Загрузить папку» / «Загрузить отмеченные» from Google Drive (owner request 13.12.2026, «сразу»): the page comes
// back with ?extract=1 and submits «Распознать и сверить» by itself — the same server action, rights and notices as the
// button. The recognition fills the empty card fields (autofill_document_card); its result replaces the flag.
export function AutoExtractAfterImport({ shipmentId }: { shipmentId: string }) {
  const form = useRef<HTMLFormElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !form.current) return;
    started.current = true;
    form.current.requestSubmit();
  }, []);
  return <form ref={form} action={extractShipmentSourcesAction} className="setup-notice" role="status" aria-live="polite">
    <input type="hidden" name="shipment_id" value={shipmentId}/>
    Файлы из Google Drive загружены. Nexus распознаёт документы и заполняет их карточки…
  </form>;
}
