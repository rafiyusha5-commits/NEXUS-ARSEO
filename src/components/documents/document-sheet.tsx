/** The document itself beside its data: a PDF or a picture; other files are opened by their own program. */
export function DocumentSheet({ documentId, file, title }: { documentId: string; file: { id: string; name: string; mimeType: string } | null; title: string }) {
  if (!file) return <div className="doc-sheet doc-sheet-none"><p>Файла нет.</p></div>;
  const view = `/documents/${documentId}/view?version=${file.id}`;
  const picture = file.mimeType.startsWith("image/"), pdf = file.mimeType === "application/pdf";
  return <div className={`doc-sheet${picture || pdf ? "" : " doc-sheet-none"}`}>
    {/* A signed link of a private file: next/image would keep a copy of it. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {picture && <img src={view} alt={title} loading="lazy"/>}
    {pdf && <iframe key={file.id} src={view} title={title} loading="lazy"/>}
    {picture || pdf
      ? <a className="ghost button-link compact" href={view} target="_blank" rel="noreferrer">Открыть файл целиком</a>
      : <p>Этот файл открывается в своей программе (Word, Excel). <a href={`/documents/${documentId}/download?version=${file.id}`}>Скачать «{file.name}»</a></p>}
  </div>;
}
