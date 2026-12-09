// Splitting one scan into its documents (owner decision 09.12.2026, variant 3Б). Pure rules: which pages make one
// document, from the kind Nexus read on each page and the employee's corrections.

/** Kinds a part of a scan may be. "skip" leaves the page out (a blank page, a cover sheet). */
export const SPLIT_KINDS = ["cmr", "invoice", "packing_list", "specification", "transport_order", "ttn", "snt", "customs_declaration", "certificate", "vehicle_document", "driver_document", "other", "skip"] as const;
export type SplitKind = typeof SPLIT_KINDS[number];
export type SplitPart = { kind: Exclude<SplitKind, "skip">; first: number; last: number };

const isKind = (value: string): value is SplitKind => (SPLIT_KINDS as readonly string[]).includes(value);

/**
 * Nexus's proposal: pages of the same kind in a row make one document. A page whose kind was not recognised (the
 * second page of an invoice usually has no title) belongs to the document before it; leading pages without a kind to
 * the first recognised one.
 */
export function proposeSplit(pages: readonly (string | null)[]): SplitKind[] {
  const kinds = pages.map(code => code && isKind(code) && code !== "skip" ? code : null);
  const first = kinds.find(Boolean) ?? "other";
  let previous: SplitKind = first;
  return kinds.map(kind => (previous = kind ?? previous));
}

/** Where a new document starts in the proposal: the first page and every change of kind. */
export function proposedStarts(kinds: readonly SplitKind[]) {
  return kinds.map((kind, index) => index === 0 || kind !== kinds[index - 1]);
}

/**
 * The parts from the form: the kind of each page and the pages that start a new document (two invoices in a row are
 * two documents only if the employee says so). Skipped pages end the part before them.
 */
export function splitParts(kinds: readonly string[], starts: readonly boolean[]): SplitPart[] | { error: string } {
  if (!kinds.length) return { error: "В файле нет страниц" };
  const parts: SplitPart[] = [];
  let open: SplitPart | null = null;
  for (let index = 0; index < kinds.length; index++) {
    const kind = kinds[index];
    if (!isKind(kind)) return { error: `Выберите вид страницы ${index + 1}` };
    if (kind === "skip") { open = null; continue; }
    if (!open || starts[index] || open.kind !== kind) {
      open = { kind, first: index + 1, last: index + 1 };
      parts.push(open);
    } else open.last = index + 1;
  }
  if (parts.length < 2) return { error: "Получается один документ: разделять нечего. Укажите, где начинается следующий документ" };
  if (parts.length > 20) return { error: "Не больше 20 документов из одного файла" };
  return parts;
}

export const pagesText = (part: Pick<SplitPart, "first" | "last">) => part.first === part.last ? `стр. ${part.first}` : `стр. ${part.first}–${part.last}`;
