import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DocumentDrawer } from "../../src/components/documents/document-drawer";
import { DocumentMenu } from "../../src/components/documents/document-menu";
import { PriceCard } from "../../src/components/sales/price-card";
import { PriceGroups } from "../../src/components/sales/price-groups";
import { commonStart, groupOf, priceColumns, priceHref, type PriceLine, type PriceType } from "../../src/lib/sales/price-groups";

// «Прайс» by brands (owner decision 23.12.2026): the real list and card, the address decides what is open, as on the
// page. Synthetic products and prices only. ?rights=view — an employee who may only look.
const type = (code: string, name: string, part: Partial<PriceType> = {}): PriceType => ({ id: `t-${code}`, code, name, market: "KZ", currency: "KZT", vat_included: true, payment_terms: null, is_reference: false, from_sheet: true, ...part });
const types = [type("pre", "Казахстан, предоплата"), type("real", "Казахстан, реализация"), type("cons", "Казахстан, консигнация"), type("ru", "Экспорт в Россию", { market: "RU", vat_included: false }),
  type("kg", "Экспорт в Кыргызстан", { market: "KG", currency: "EUR", vat_included: false }), type("rrp", "РРЦ, справочно", { is_reference: true })];
const products: [string, string, string | null, number][] = [["001001", "Печенье овсяное 120 г", "Альфа", 620], ["1002", "Печенье с клюквой и белым шоколадом в подарочной коробке 150 г", "Альфа", 980],
  ["1003", "Печенье с фундуком 200 г", "Альфа", 1540], ["1007", "Вафли сливочные 200 г", "Бета", 740], ["1008", "Вафли ореховые 200 г", "Бета", 790], ["1021", "Шоколад молочный 100 г", "Дельта", 1120]];
const id = (n: number) => `ab400000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const lines: PriceLine[] = products.map(([sku, name, brand, base], n) => {
  const price = (value: number, manual = false) => ({ price: String(value), origin: manual ? "manual" as const : "calculator" as const, valid_from: manual ? "2026-12-05" : "2026-11-20", reason: manual ? "согласовано с сетью" : null });
  return { id: id(n), sku, name, brand, brand_known: brand !== "Дельта", prices: { pre: price(base), real: price(Math.round(base * 1.06), sku === "1008"), ru: price(Math.round(base * .62)), kg: price(Number((base / 560).toFixed(2))), rrp: price(Math.round(base * 1.25)) } };
});
const query = new URLSearchParams(location.search), manage = query.get("rights") !== "view";
const unpriced: PriceLine[] = manage ? [{ id: id(40), sku: "1030", name: "Карамель мягкая 80 г", brand: "Дельта", brand_known: true, prices: {} }] : [];

function Page() {
  const [sent, setSent] = useState("");
  const product = query.get("product"), selected = [...lines, ...unpriced].find(line => line.id === product);
  const save = (data: FormData) => setSent(JSON.stringify(Object.fromEntries([...data].filter(([key]) => key !== "request_id"))));
  return <main className="app-shell"><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Прайс</h1></div><div className="topbar-actions todo-menus"><DocumentMenu label="⋯" name="Другие действия с прайсом" className="ghost todo-more">
      <a href="#import">Загрузить из калькулятора<small>с предпросмотром</small></a><a href="#brands">Бренды</a><a href="#vat">Ставки НДС</a>
      <form className="price-date" action="/sales/prices"><label>Цены на другую дату<input type="date" name="date" required/></label><button type="submit">Показать</button></form></DocumentMenu></div></header>
    <PriceGroups lines={lines} unpriced={unpriced} columns={priceColumns(types, lines)} common={commonStart(lines)} date={query.get("date")} opened={groupOf(lines, product)} shown={product ?? ""}/>
    {selected && <DocumentDrawer title={selected.name} subtitle={`Артикул ${selected.sku} · ${selected.brand}`} closeHref={priceHref(query.get("date"))}>
      <PriceCard productId={selected.id} types={types} prices={selected.prices} today="2026-12-23" action={manage ? save : undefined}
        history={selected === unpriced[0] ? [] : [{ price_type: "Казахстан, реализация", price: "837", valid_from: "2026-12-05", origin: "manual", reason: "согласовано с сетью", created_at: "2026-12-05T09:00:00Z", author: "Сотрудник Примеров", source_row: null },
          { price_type: "Казахстан, предоплата", price: "790", valid_from: "2026-11-20", origin: "calculator", reason: null, created_at: "2026-11-20T09:00:00Z", author: "Сотрудник Примеров", source_row: "14" }]}/>
      <output id="sent">{sent}</output>
    </DocumentDrawer>}
  </section></main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
