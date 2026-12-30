// What the receiving form was filled in from (30.12.2026). Rendering only: shared by the page and the phone.
import Link from "next/link";
import { formatDate } from "@/lib/documents/labels";
import type { ReceivingPrefill } from "@/lib/shipments/receiving-prefill";

export function ReceivingPrefillNote({ prefill, today }: { prefill: Pick<ReceivingPrefill, "sources" | "general">; today: string }) {
  const { sources, general } = prefill;
  if (!sources.length && !general.length) return null;
  const sheet = sources.find(source => source.kind === "receipt" && source.date && source.date !== today);
  return <div className="setup-notice receiving-prefill" id="receiving-prefill">
    {sources.length > 0 && <p><strong>Форма заполнена по документам:</strong> {sources.map((source, index) => <span key={source.documentId}>{index ? "; " : ""}
      {source.kind === "receipt" ? "лист приёмки" : "упаковочный лист"} <Link href={`/documents/${source.documentId}`}>«{source.title}»</Link>{source.confirmed ? "" : " (ещё не подтверждён)"}</span>)}.
      {" "}Сверьте строки с коробками, поправьте отличия и нажмите «Завершить приёмку».</p>}
    {sheet && <p>Дата в листе — {formatDate(sheet.date)}, а приёмка запишется сегодняшним днём. После приёмки дату можно исправить в поставке, в блоке «Фактические даты».</p>}
    {general.length > 0 && <ul>{general.map(text => <li key={text}>{text}</li>)}</ul>}
  </div>;
}
