/** Kinds whose card lists goods and quantities. */
const GOODS_KINDS = new Set(["invoice", "specification", "waybill"]);

/**
 * The kind of a stored reading, by the type its document is filed under. A transport order names the invoice of its
 * cargo, so a reading made before the document was filed could take it for an invoice; once confirmed, that reading keeps
 * its kind. An order has no goods to check: such a reading is shown and compared as an order (owner request 01.01.2027).
 */
export function filedKind(readKind: string, typeCode: string | null | undefined): string {
  return typeCode === "transport_order" && GOODS_KINDS.has(readKind) ? "transport_order" : readKind;
}

type Typed = { type?: { code?: string | null } | Array<{ code?: string | null }> | null };
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/** The same for a row of shipment_source_extractions read together with its document and the type of that document. */
export function withFiledKind<T extends { source_kind: string; document?: unknown }>(row: T): T {
  const document = one(row.document as Typed | Typed[] | null | undefined);
  const kind = filedKind(row.source_kind, one(document?.type)?.code);
  return kind === row.source_kind ? row : { ...row, source_kind: kind };
}
