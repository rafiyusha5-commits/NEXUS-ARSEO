import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DocumentDrawer } from "../../src/components/documents/document-drawer";
import { DocumentMenu } from "../../src/components/documents/document-menu";
import { CostCard, type Calculation } from "../../src/components/finance/cost-card";
import { ExpenseCard, type ExpenseDetail } from "../../src/components/finance/expense-card";
import { ExpenseGroups } from "../../src/components/finance/expense-groups";
import { EXPENSE_TYPE_LABELS, financeHref, mayTake, moneyText, type CostVersion, type ExpenseLine } from "../../src/lib/finance/expense-groups";

// «Расходы и себестоимость» by shipment (owner decision 23.12.2026): the real list and cards, the address decides what
// is open, as on the page. Synthetic shipments, payees and sums only. ?rights=view — an employee who may only look.
const id = (n: number) => `ac500000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const query = new URLSearchParams(location.search), manage = query.get("rights") !== "view", only = query.get("shipment");
const rights = new Set(manage ? ["finance.view", "finance.manage", "finance.confirm", "finance.pay", "costing.calculate", "costing.approve", "prices.purchase.view"] : ["finance.view"]);
const line = (n: number, shipment: number, type: string, payee: string | null, amount: number, status: string, part: Partial<ExpenseLine> = {}): ExpenseLine => ({ id: id(n), shipmentId: id(shipment), shipment: `SH-2026-01${shipment - 40}`, type, payee, amount,
  currency: "KZT", date: `2026-12-${String(20 - n).padStart(2, "0")}`, planned: false, status, createdAt: "2026-12-10T09:00:00Z", cancelledAt: null, reversedAt: null, ...part });
const lines = [
  line(1, 51, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 450000, "confirmed"), line(2, 51, "broker_fee", "ТОО «Пример-Брокер»", 120000, "allocated"), line(3, 51, "goods_cost", "Example Sweets Oy", 18250.5, "paid", { currency: "EUR" }),
  line(4, 51, "stickering", null, 60000, "confirmed", { planned: true }), line(5, 51, "other", "ТОО «Пример-Склад»", 5000, "cancelled", { cancelledAt: "2026-12-12T09:00:00Z" }),
  line(6, 52, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 380000, "paid"), line(7, 53, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 410000, "paid"), line(8, 54, "transport", "ИП Примеров", 90000, "draft"),
].filter(item => (manage || item.type !== "goods_cost") && (!only || item.shipmentId === only));
const version = (n: number, shipment: number, number: number, status: string, total: number): CostVersion => ({ id: id(n), shipmentId: id(shipment), shipment: `SH-2026-01${shipment - 40}`, version: number, status, total, currency: "KZT", calculatedAt: "2026-12-15T09:00:00Z" });
const versions = [version(61, 52, 1, "draft", 9380000), version(62, 53, 2, "approved", 8410000), version(63, 53, 1, "superseded", 8400000)].filter(item => !only || item.shipmentId === only);
const currencies = [{ id: id(90), code: "KZT" }, { id: id(91), code: "EUR" }];

function Page() {
  const [sent, setSent] = useState("");
  const send = (name: string) => (data: FormData) => setSent(JSON.stringify([name, Object.fromEntries(data)]));
  const at = lines.find(item => item.id === query.get("expense")), cost = query.get("cost");
  const card: ExpenseDetail | null = at ? { ...at, createdBy: id(99), notes: at.id === id(1) ? "Актобе — Алматы" : null, reason: at.status === "cancelled" ? "внесён дважды" : null, allocated: ["allocated", "paid"].includes(at.status) ? [moneyText(at.amount, "KZT")] : [],
    document: at.id === id(1) ? { id: id(70), title: "Счёт № 15", file: { id: id(71), name: "счёт.png", mimeType: "image/png" } } : at.id === id(2) ? "hidden" : null } : null;
  const calculations: Calculation[] = versions.filter(item => item.shipmentId === cost).map(item => ({ id: item.id, version: item.version, status: item.status, currency: "KZT", calculatedAt: item.calculatedAt, goods: item.total - 380000, expenses: 380000, total: item.total,
    planned: 400000, plannedWithoutRate: 0, withdrawn: 0, items: [{ id: item.id + "i", sku: "1001", name: "Печенье овсяное 120 г", quantity: 9800, costQuantity: 10000, costQuantityBasis: "shipped", goods: item.total - 380000, expenses: 380000, unit: 938.1234,
      goods_rate: "560.5", goods_rate_date: "2026-12-10", goods_rate_basis: "customs_declaration" }] }));
  return <main className="app-shell"><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Финансы</p><h1>Расходы и себестоимость</h1></div><div className="topbar-actions todo-menus">
      {manage && <a className="primary button-link" href={financeHref({ shipment: only, panel: "new" })}>+ Расход</a>}
      <DocumentMenu label="⋯" name="Другие действия с расходами" className="ghost todo-more"><a href="#rates">Курсы валют<small>последний официальный за 22.12.2026</small></a><a href="#cost">Рассчитать себестоимость<small>выбрать поставку</small></a></DocumentMenu></div></header>
    <ExpenseGroups lines={lines} versions={manage ? versions : null} only={only} opened={only ?? (at ? at.shipmentId : cost)} shown={`${at?.id ?? ""}|${cost ?? ""}`} confirm={send("confirm")} pay={send("pay")}
      rights={{ confirm: mayTake("confirm", rights), allocate: mayTake("allocate", rights), pay: mayTake("pay", rights), calculate: mayTake("allocate", rights), approve: rights.has("costing.approve") }}/>
    {card && <DocumentDrawer title={`${EXPENSE_TYPE_LABELS[card.type]}, ${moneyText(card.amount, card.currency)}`} subtitle={`${card.shipment} · ${card.payee ?? "получатель не указан"}`} closeHref={financeHref({ shipment: only })}>
      <ExpenseCard expense={card} only={only} currencies={currencies} target={id(90)} permissions={rights} userId={id(98)} actions={{ confirm: send("confirm"), allocate: send("allocate"), pay: send("pay"), cancel: send("cancel"), reverse: send("reverse") }}/></DocumentDrawer>}
    {cost && <DocumentDrawer title="Себестоимость" subtitle="Поставка" closeHref={financeHref({ shipment: only })}>
      <CostCard shipmentId={cost} shipments={[]} only={only} currencies={currencies} target={id(90)} versions={calculations} may={{ calculate: true, approve: true }} calculate={send("calculate")} approve={send("approve")}/></DocumentDrawer>}
    <output id="sent" hidden>{sent}</output>
  </section></main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
