// documents.autofill (202612130100): the card fields Nexus filled from the text of the document, kept until an employee
// changes the field or presses «Проверено». Pure: safe for client and server components.

export const AUTOFILL_FIELD_LABELS: Record<string, string> = {
  document_number: "номер",
  document_date: "дата",
  valid_until: "срок действия",
  amount: "сумма",
  language: "язык",
};

/** The Russian names of the fields that still carry a «проверьте» mark, in the order of the card. */
export function autofillFieldNames(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(AUTOFILL_FIELD_LABELS).filter(field => field in value).map(field => AUTOFILL_FIELD_LABELS[field]);
}
