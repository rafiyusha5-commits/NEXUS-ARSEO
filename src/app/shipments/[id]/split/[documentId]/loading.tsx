// Reading a scan sends each page to the OCR service: say so while the page is prepared.
export default function SplitDocumentLoading() {
  return <main className="app-shell"><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Поставка · Документы</p><h1>Разделить файл по страницам</h1></div></header>
    <div className="setup-notice" role="status">Nexus читает каждую страницу файла. Для скана это может занять до минуты…</div>
  </section></main>;
}
