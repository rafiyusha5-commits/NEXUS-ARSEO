import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BulkDocumentUpload } from "../../src/components/documents/bulk-document-upload";
import { DocumentDelete } from "../../src/components/documents/document-delete";
import { DocumentDrawer } from "../../src/components/documents/document-drawer";
import { DocumentMenu } from "../../src/components/documents/document-menu";
import { DocumentScope } from "../../src/components/documents/document-scope";
import { DocumentSheet } from "../../src/components/documents/document-sheet";
import { DocumentTodoListView } from "../../src/components/documents/document-todo-list";
import { ReviewFields } from "../../src/components/documents/review-fields";
import type { DocumentItem, DocumentTodoList } from "../../src/lib/documents/todo-list";

// «Документы» as a list of things to do (owner decision 22.12.2026): the real list, menus and panel over the markup of
// a shipment card. The address decides what is open, as on the page. Synthetic documents only.
const shipment = "eb300000-0000-4000-8000-000000000001", tab = `/shipments/${shipment}?tab=documents`;
const id = (n: number) => `eb300000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const item = (n: number, part: Partial<DocumentItem> & { title: string }): DocumentItem => ({ key: String(n), mark: "ok", line: "", why: [], action: null,
  href: `${tab}&doc=${id(n)}`, search: `${part.title} ${part.line ?? ""}`, documentId: id(n), waits: false, ...part });
const list: DocumentTodoList = {
  documents: 9, warnings: 1, later: ["Декларация на товары"],
  todo: [
    item(1, { mark: "need", title: "CMR · машина №2", line: "не загружен", action: "Загрузить", documentId: null, href: `${tab}&panel=upload&type=cmr` }),
    item(2, { mark: "check", title: "Инвойс", line: "№ PI-2041 · 09.12.2026", why: ["Вес брутто не совпадает с карточкой поставки"], action: "Проверить", waits: true }),
    item(3, { mark: "check", title: "Упаковочный лист", line: "№ PL-2041", action: "Проверить", waits: true }),
    item(4, { mark: "reading", title: "Сертификат", line: "scan-0004-ОченьДлинноеНазваниеФайлаБезПробеловОтСканераПоставщика.pdf" }),
  ],
  ready: [
    { name: "Инвойсы и договоры", items: [item(5, { title: "Договор", line: "№ 17-26 · 01.02.2026" }), item(6, { title: "Инвойс", line: "№ PI-2039" })] },
    { name: "Перевозка", items: [item(7, { title: "CMR", line: "Машина №1 · № 000117" }), item(8, { title: "Договор-заявка", line: "№ 5" })] },
  ],
};
const uploadTypes = [{ id: "t-invoice", code: "invoice", name: "Инвойс", category: "commercial" }, { id: "t-cert", code: "certificate_of_conformity", name: "Сертификат соответствия на каждую партию товара", category: "quality" }];
const sheet = "data:application/pdf,";

function Opened({ doc }: { doc: string }) {
  const [sent, setSent] = useState("");
  return <DocumentScope shipmentId={shipment} documentId={doc}>
    <div className="doc-finding doc-finding-error"><div><strong>Вес брутто не совпадает с карточкой поставки</strong><small>Вес брутто · документ 12 480, карточка 11 900</small></div></div>
    <div className="doc-two"><DocumentSheet documentId={doc} title="Инвойс" file={{ id: "v1", name: "invoice.png", mimeType: "image/png" }}/>
      <div className="doc-side"><form className="review-form" onSubmit={event => { event.preventDefault(); setSent(JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))); }}>
        <ReviewFields editable fields={[{ key: "invoice_number", label: "Номер инвойса", type: "text", value: "PI-2041", unsure: false }, { key: "invoice_date", label: "Дата инвойса", type: "date", value: "2026-12-09", unsure: false },
          { key: "gross_weight_kg", label: "Вес брутто, кг", type: "number", value: "12480", unsure: true }, { key: "seals", label: "Пломбы", type: "text", value: "", unsure: false }]}/>
        <div className="review-submit"><label className="check-label"><input type="checkbox" name="apply_to_shipment"/> Записать эти данные в карточку поставки</label><button className="primary" type="submit">Всё верно</button></div>
      </form><output id="sent" style={{ overflowWrap: "anywhere" }}>{sent}</output>
        <div className="doc-actions"><a className="ghost button-link compact" href={sheet}>Скачать</a><a className="ghost button-link compact" href={sheet}>Карточка документа</a>
          <DocumentDelete documentId={doc} elsewhere={["IMP-2026-0042 · AB-50"]} action={form => { document.getElementById("deleted")!.textContent = JSON.stringify(Object.fromEntries(form)); }}/></div>
        <output id="deleted" style={{ overflowWrap: "anywhere" }}/></div></div>
  </DocumentScope>;
}

function Page() {
  const [query, setQuery] = useState(location.search);
  useEffect(() => {
    const go = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || event.defaultPrevented || !link.pathname.startsWith("/shipments/")) return;
      event.preventDefault(); history.pushState(null, "", link.href); setQuery(link.search);
    };
    const back = () => setQuery(location.search);
    document.addEventListener("click", go); window.addEventListener("popstate", back);
    return () => { document.removeEventListener("click", go); window.removeEventListener("popstate", back); };
  }, []);
  const params = new URLSearchParams(query), doc = params.get("doc"), panel = params.get("panel");
  return <main className="app-shell"><aside className="sidebar"><p className="eyebrow">Nexus</p></aside><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Поставка · import</p><h1>IMP-2026-0041</h1></div></header>
    <DocumentTodoListView list={list} scope="в поставке" shown={query} remove={new URLSearchParams(query).has("nodelete") ? undefined : { shipmentId: shipment, elsewhere: { [id(3)]: ["другая поставка"] },
      action: form => { document.getElementById("listed")!.textContent = JSON.stringify(Object.fromEntries(form)); } }} menus={<>
      <DocumentMenu label="+ Добавить" className="primary"><a href={`${tab}&panel=upload`}>Файлы с компьютера</a><a href={`${tab}&panel=drive`}>Из папки Google Drive<small>3 новых файла</small></a></DocumentMenu>
      <DocumentMenu label="⋯" name="Другие действия с документами" className="ghost todo-more"><a href={`${tab}&panel=check`}>Замечания Nexus: 2<small>ошибок 1, предупреждений 1</small></a>
        <form onSubmit={event => event.preventDefault()}><button type="submit">Распознать и сверить</button></form></DocumentMenu></>}/>
    {(doc || panel) && <DocumentDrawer title={doc ? "Инвойс" : "Загрузить файлы"} subtitle={doc ? "№ PI-2041" : undefined} closeHref={tab}>{doc ? <Opened doc={doc}/> : <BulkDocumentUpload primaryLink={`shipment:${shipment}`} types={uploadTypes}/>}</DocumentDrawer>}
    <div id="listed" style={{ overflowWrap: "anywhere" }}/>
  </section></main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
