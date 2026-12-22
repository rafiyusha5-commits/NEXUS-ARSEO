// Addresses of the «Документы» tab before 22.12.2026 named a block of the page. They are already in Telegram, in
// notifications and in tasks, so each still opens what it named. Pure.
export function legacyDocumentQuery(hash: string, readings: Readonly<Record<string, string>>): string | null {
  const id = decodeURIComponent(hash.replace(/^#/, ""));
  if (id === "document-check") return "panel=check";
  if (id === "drive-folder") return "panel=drive";
  const document = id.startsWith("source-result-") ? readings[id.slice("source-result-".length)] : undefined;
  return document ? `doc=${document}` : null;
}
