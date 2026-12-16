// Which Claude models read a document, for the documents panel. The reading stores them as
// "read:<asked>>…|<kept>" (readerVersion in pipeline.ts); older readings have no such record.

const pretty = (model: string) => {
  const match = /^claude-([a-z]+)-(\d+)-(\d+)$/u.exec(model);
  return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}.${match[3]}` : model;
};

/** "Sonnet 5.5 → Opus 5.5, взят ответ Opus 5.5", "Sonnet 5.5" or null when the record holds no models. */
export function readerModelsLabel(extractorVersion: string | null | undefined): string | null {
  const match = /^read:([^|]+)\|(.+)$/u.exec(extractorVersion ?? "");
  if (!match) return null;
  const asked = match[1].split(">").filter(Boolean).map(pretty);
  const kept = pretty(match[2]);
  if (!asked.length) return null;
  return asked.length === 1 ? asked[0] : `${asked.join(" → ")}, взят ответ ${kept}`;
}
