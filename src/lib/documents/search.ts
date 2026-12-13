// Search of the «Документы» tab of a shipment (owner request 13.12.2026): one query filters both the files of the Drive
// folder and the documents already in Nexus, by the name of the file or document and by the document type.

/** Lower case, «ё» as «е», separators as spaces: «Инвойс_№12.pdf» and «инвойс 12» meet. */
export function normalizeSearch(value: string): string {
  return value.toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/[\s_\-./\\()[\]{},;:№#"'«»]+/gu, " ").trim();
}

/** Every word of the query is somewhere in the text; an empty query matches everything. */
export function matchesSearch(text: string, query: string): boolean {
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeSearch(text);
  return words.every(word => haystack.includes(word));
}
