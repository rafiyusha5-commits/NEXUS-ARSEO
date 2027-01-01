// One wording for the result of a recognition run, shared by the server action, the API route
// consumer and the bulk upload. Pure: safe to import from client components.

export type ExtractionSummaryCounts = {
  ready: number;
  review: number;
  failed: number;
  processing?: number;
  deferred?: number;
  reused?: number;
  autofilled?: number;
  vehicles?: { created: number; filled: number; bound: number };
  payees?: number;
};

export function describeExtractionSummary(summary: ExtractionSummaryCounts) {
  const parts = [
    `Готово к проверке: ${summary.ready}`,
    `нужна проверка: ${summary.review}`,
    `не прочитано: ${summary.failed}`,
  ];
  if (summary.processing) parts.push(`обрабатывается: ${summary.processing}`);
  if (summary.deferred) parts.push(`ожидает следующего запуска: ${summary.deferred}`);
  if (summary.reused) parts.push(`уже распознано ранее: ${summary.reused}`);
  const v = summary.vehicles;
  const vehicles = v && (v.created || v.filled || v.bound)
    ? ` Автомобили по госномерам и папкам: ${[v.created && `добавлено ${v.created}`, v.filled && `госномер вписан ${v.filled}`, v.bound && `документов привязано ${v.bound}`].filter(Boolean).join(", ")} — проверьте во вкладке «Доставка».`
    : "";
  const payees = summary.payees ? ` «Кому платим» за перевозку вписано из договор-заявок: ${summary.payees} — проверьте во вкладке «Доставка».` : "";
  const cards = summary.autofilled ? ` В пустые поля карточек документов вписано: ${summary.autofilled} — они отмечены «проверьте».` : "";
  return `${parts.join("; ")}. Данные попадут в поставку только после вашего подтверждения.${vehicles}${payees}${cards}`;
}
