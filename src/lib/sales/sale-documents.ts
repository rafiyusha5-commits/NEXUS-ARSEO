// Files of a customer order (owner decision 09.12.2026, «Связанные документы», part Б).

/** Kinds offered when a file is attached to an order, in this order (document_types.code). */
export const SALE_DOCUMENT_TYPE_CODES = ["waybill", "esf", "snt", "cmr", "ttn", "packing_list", "payment_invoice", "act", "other"] as const;

export type SaleDocumentType = { id: string; code: string; name_ru: string };

/** The active kinds of the reference list that an order offers, in the agreed order. */
export function saleDocumentTypes(types: readonly SaleDocumentType[]): SaleDocumentType[] {
  return SALE_DOCUMENT_TYPE_CODES.flatMap(code => types.filter(type => type.code === code));
}

function fileStem(fileName: string) {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).replace(/\s+/g, " ").trim();
}

/**
 * The name of an attached file in the document registry: the kind and the number («Накладная 947»); without a number,
 * the kind and the name of the file («ЭСФ · scan_0001»). The order number is added so the registry finds it.
 */
export function saleDocumentTitle(kind: string, number: string | null, fileName: string, saleNumber: string) {
  const own = number?.trim() ? `${kind.trim()} ${number.trim()}` : [kind.trim(), fileStem(fileName)].filter(Boolean).join(" · ");
  return `${own} · заказ ${saleNumber}`.slice(0, 300);
}
