import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { RememberShipmentList, ShipmentSidePanel } from "../../src/components/shipments/shipment-side-panel";
import { KeyFigures } from "../../src/components/fold";

// The shipment card opened from the list in a panel on the right (owner decision of 05.12.2026): the real panel over
// the markup of the list (src/app/shipments/page.tsx) with a card that has the links a shipment card has. Synthetic data.
const id = "eb300000-0000-4000-8000-000000000001";
const rows = Array.from({ length: 14 }, (_, index) => ({ number: `IMP-2026-00${41 - index}`, supplier: index % 2 ? "Поставщик Б, Италия" : "Поставщик А, Турция" }));

function Card() {
  return <section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Поставка · import</p><h1>IMP-2026-0041</h1></div><div className="topbar-actions"><span className="status shipment-in_transit">В пути</span></div></header>
    <KeyFigures label="Ключевые цифры поставки" items={[{ label: "Товаров", value: "12 позиций" }, { label: "Машин", value: "2" }, { label: "Прибытие", value: "09.12.2026" }]}/>
    <nav className="operation-tab-list" aria-label="Разделы поставки"><a className="operation-tab-button" href="?tab=main">Основное</a><a className="operation-tab-button" href="?tab=items">Товары</a><a className="operation-tab-button" href="?tab=documents">Документы</a></nav>
    <section className="panel admin-section"><h2>Ссылки карточки</h2>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the markup a card's links render to; the panel routes them itself. */}
      <p><a href={`/shipments/${id}/reconcile`}>Сверка поставки</a> · <a href="/documents/1">Инвойс</a> · <a href="#stages">К этапам</a></p>
      <label>Комментарий<input name="comment" defaultValue="Esc здесь не закрывает панель"/></label></section>
    {Array.from({ length: 8 }, (_, index) => <section className="panel admin-section" key={index}><h2>Блок {index + 1}</h2><p className="form-help">Содержимое карточки для прокрутки панели.</p></section>)}
    <section className="panel admin-section" id="stages"><h2>Этапы</h2></section>
  </section>;
}

function Page() {
  const [open, setOpen] = useState(location.pathname !== "/shipments");
  return <>
    <div className="shipments-page"><main className="app-shell"><aside className="sidebar"><p className="eyebrow">Nexus</p></aside><section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Закупки и логистика</p><h1>Поступления и поставки</h1></div></header><RememberShipmentList/>
      <section className="panel admin-section"><div className="shipment-list">{rows.map(row =>
        <button type="button" className="shipment-row" key={row.number} onClick={() => { window.go(`/shipments/${id}`); setOpen(true); }}>
          <div><strong>{row.number}</strong><small>AB-12</small></div><div><strong>{row.supplier}</strong><small>Мерсин → Алматы</small></div>
          <div><span className="status shipment-in_transit">В пути</span><small>Иванова</small></div><div className="shipment-date"><strong>09.12.2026</strong><small>плановое прибытие</small></div>
        </button>)}</div></section>
      <pre id="calls"></pre>
    </section></main></div>
    {open && <ShipmentSidePanel><Card/></ShipmentSidePanel>}
  </>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
