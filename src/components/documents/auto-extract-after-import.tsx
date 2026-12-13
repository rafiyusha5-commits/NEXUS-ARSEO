"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { describeExtractionSummary, type ExtractionSummaryCounts } from "@/lib/document-extraction/summary";

// After files are taken from Google Drive (owner request 13.12.2026, «сразу»): the page comes back with ?extract=1 and
// the shipment's documents are recognised at once, as after an upload from the computer. The card fields are filled
// by the recognition (autofill_document_card), the result replaces the flag with the usual recognition notice.
export function AutoExtractAfterImport({ shipmentId }: { shipmentId: string }) {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const back = (kind: "source_success" | "source_error", message: string) => {
      const url = new URL(window.location.href);
      for (const key of ["extract", "source_success", "source_error"]) url.searchParams.delete(key);
      url.searchParams.set(kind, message);
      url.hash = "source-documents";
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    };
    void (async () => {
      try {
        const response = await fetch(`/api/shipments/${shipmentId}/sources/extract`, { method: "POST" });
        const result = await response.json() as { ok?: boolean; error?: string; summary?: ExtractionSummaryCounts };
        if (!response.ok || !result.ok || !result.summary) throw new Error(result.error || "Не удалось распознать комплект");
        back("source_success", `Файлы из Google Drive загружены и распознаны. ${describeExtractionSummary(result.summary)}`);
      } catch (error) {
        back("source_error", `Файлы из Google Drive загружены, но распознавание не завершено: ${error instanceof Error ? error.message : "ошибка"}. Его можно повторить кнопкой «Распознать».`);
      }
    })();
  }, [router, shipmentId]);
  return <div className="setup-notice" role="status" aria-live="polite">Файлы из Google Drive загружены. Nexus распознаёт документы и заполняет их карточки…</div>;
}
