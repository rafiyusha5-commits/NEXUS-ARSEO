/**
 * The text of the shipments search: letters, digits, spaces and «-_./» only, at most 40 characters. Anything else is
 * dropped, so the value can stand inside a PostgREST «or» filter (no commas, brackets or wildcards of its own).
 */
export function shipmentSearch(value: string | null | undefined): string {
  return String(value ?? "").normalize("NFKC").replace(/[^\p{L}\p{N} _./-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
}
