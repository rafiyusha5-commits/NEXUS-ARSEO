import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DocumentDrawer } from "../../src/components/documents/document-drawer";
import { DocumentMenu } from "../../src/components/documents/document-menu";
import { CostCard, type Calculation } from "../../src/components/finance/cost-card";
import { ExpenseCard, type ExpenseDetail } from "../../src/components/finance/expense-card";
import { ExpenseGroups } from "../../src/components/finance/expense-groups";
import { JobNav } from "../../src/components/finance/job-nav";
import type { Declaration } from "../../src/lib/finance/cost-cards";
import { EXPENSE_TYPE_LABELS, expenseGroups, financeHref, jobKey, jobsOf, mayTake, moneyText, nextJob, sameJob, type CostVersion, type ExpenseLine, type Job } from "../../src/lib/finance/expense-groups";
import type { SpreadItem } from "../../src/lib/finance/spread";

// «Расходы и себестоимость» as a list of things to do (owner decision 23.12.2026): the real list and cards, the address
// decides what is open, as on the page. Synthetic shipments, payees and sums only. ?rights=view — an employee who may
// only look, ?rights=pay — one who only marks payments; ?declaration=none|undated|dated — a calculation by the rate of
// its own day: without a declaration, by one without a date, made before the date was there.
const id = (n: number) => `ac500000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const query = new URLSearchParams(location.search), role = query.get("rights"), only = query.get("shipment"), manage = !role;
const rights = new Set(manage ? ["finance.view", "finance.manage", "finance.confirm", "finance.pay", "costing.calculate", "costing.approve", "prices.purchase.view"] : role === "pay" ? ["finance.view", "finance.pay"] : ["finance.view"]);
const may = { confirm: mayTake("confirm", rights), allocate: mayTake("allocate", rights), pay: mayTake("pay", rights), calculate: mayTake("allocate", rights), approve: rights.has("costing.approve") };
const line = (n: number, shipment: number, type: string, payee: string | null, amount: number, status: string, part: Partial<ExpenseLine> = {}): ExpenseLine => ({ id: id(n), shipmentId: id(shipment), shipment: `SH-2026-01${shipment - 40}`, type, payee, amount,
  currency: "KZT", tenge: amount, document: true, date: `2026-12-${String(20 - n).padStart(2, "0")}`, planned: false, status, createdAt: "2026-12-10T09:00:00Z", cancelledAt: null, reversedAt: null, ...part });
const lines = [
  line(1, 51, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 5200, "confirmed", { currency: "EUR", tenge: 2628080 }), line(2, 51, "broker_fee", "ТОО «Пример-Брокер»", 120000, "confirmed", { document: false }),
  line(3, 51, "customs_duty", "ТОО «Пример-Брокер»", 618400, "allocated"), line(9, 51, "tax", "ТОО «Пример-Брокер»", 1290000, "paid"), line(4, 51, "stickering", null, 60000, "confirmed", { planned: true }), line(5, 51, "other", "ТОО «Пример-Склад»", 5000, "cancelled", { cancelledAt: "2026-12-12T09:00:00Z" }),
  line(6, 52, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 380000, "allocated"), line(7, 53, "transport", "ТОО «Пример-Транс Логистика и Экспедирование»", 410000, "paid"), line(8, 54, "transport", "ИП Примеров", 90000, "allocated"),
].filter(item => !only || item.shipmentId === only);
const version = (n: number, shipment: number, number: number, status: string, total: number): CostVersion => ({ id: id(n), shipmentId: id(shipment), shipment: `SH-2026-01${shipment - 40}`, version: number, status, total, currency: "KZT", calculatedAt: "2026-12-15T09:00:00Z" });
const versions = [version(64, 52, 2, "draft", 9380000), version(61, 52, 1, "superseded", 9370000), version(62, 53, 2, "approved", 8410000)].filter(item => !only || item.shipmentId === only);
const currencies = [{ id: id(90), code: "KZT" }, { id: id(91), code: "EUR" }];
const names = ["Печенье овсяное с клюквой 120 г", "Мармелад фруктовый 200 г", "Шоколад молочный 100 г", "Вафли сливочные 90 г", "Карамель мятная 150 г", "Пастила яблочная 80 г", "Драже ореховое 60 г"];
const items: SpreadItem[] = names.map((name, n) => ({ id: id(20 + n), sku: String(1001 + n), name, quantity: 4000 - n * 500, weight: n === 6 ? null : 0.15 + n * 0.05, volume: 0.001 * (n + 1), price: 1.2 }));
const file = (name: string) => ({ id: id(71), name, mimeType: "image/png" });
const declarations: Declaration[] = query.get("declaration") === "none" ? [] : [{ id: id(72), title: "Декларация (пример)", number: "00000/101226/0000001", date: query.get("declaration") === "undated" ? null : "2026-12-10", file: file("декларация.png") }];

function Page() {
  const [sent, setSent] = useState("");
  const send = (name: string) => (data: FormData) => setSent(JSON.stringify([name, Object.fromEntries(data)]));
  const at = lines.find(item => item.id === query.get("expense")), cost = at ? null : query.get("cost");
  const groups = expenseGroups(lines, manage ? versions : null), jobs = groups.flatMap(group => jobsOf(group, may)), job: Job | null = at ? { kind: "expense", id: at.id } : cost ? { kind: "cost", id: cost } : null;
  const index = job ? jobs.findIndex(item => sameJob(item, job)) : -1, next = job ? jobKey(nextJob(groups, may, job)) : "", href = (item: Job | undefined) => item ? financeHref({ shipment: only, [item.kind]: item.id }) : null;
  const nav = index >= 0 && jobs.length > 1 ? <JobNav at={index + 1} count={jobs.length} previous={href(jobs[index - 1])} next={href(jobs[index + 1])}/> : undefined;
  const spread = at && ["allocated", "paid"].includes(at.status);
  const card: ExpenseDetail | null = at ? { ...at, createdBy: id(99), notes: at.id === id(1) ? "Хельсинки — Актобе" : null, reason: at.status === "cancelled" ? "внесён дважды" : null, allocated: spread ? [moneyText(at.tenge!, "KZT")] : [], method: spread ? "by_weight" : null,
    rate: at.currency === "EUR" ? { rate: 505.4, day: at.date, bank: true } : undefined, document: at.id === id(1) ? { id: id(70), title: "Счёт № 15", file: file("счёт.png") } : at.id === id(3) ? "hidden" : null } : null;
  const unit = (n: number, before: number | null, now: number, basis: string) => ({ id: id(30 + n), sku: String(1001 + n), name: names[n], quantity: 9800, costQuantity: 10000, costQuantityBasis: "shipped", goods: 3000000, expenses: 126000, unit: now, before,
    goods_rate: "505.4", goods_rate_date: "2026-12-10", goods_rate_basis: basis });
  const calculations: Calculation[] = versions.filter(item => item.shipmentId === cost).map(item => ({ id: item.id, version: item.version, status: item.status, currency: "KZT", calculatedAt: item.calculatedAt, goods: item.total - 380000, expenses: 380000, total: item.total,
    planned: 400000, plannedWithoutRate: 0, withdrawn: 0, items: [unit(0, 921.4, 938.12, query.get("declaration") ? "calculation" : "customs_declaration"), unit(1, 540, 612.5, query.get("declaration") ? "calculation" : "customs_declaration"), unit(2, null, 45.1234, query.get("declaration") ? "calculation" : "customs_declaration")] }));
  return <main className="app-shell"><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Финансы</p><h1>Расходы и себестоимость</h1></div><div className="topbar-actions todo-menus">
      {manage && <a className="primary button-link" href={financeHref({ shipment: only, panel: "new" })}>+ Расход</a>}
      <DocumentMenu label="⋯" name="Другие действия с расходами" className="ghost todo-more"><a href="#cost">Рассчитать себестоимость<small>выбрать поставку</small></a></DocumentMenu></div></header>
    <ExpenseGroups lines={lines} versions={manage ? versions : null} only={only} opened={only ?? (at ? at.shipmentId : cost)} shown={`${at?.id ?? ""}|${cost ?? ""}`} rights={may} target={id(90)} calculate={send("calculate")}/>
    {card && <DocumentDrawer title={`${EXPENSE_TYPE_LABELS[card.type]}, ${moneyText(card.amount, card.currency)}`} subtitle={`${card.shipment} · ${card.payee ?? "получатель не указан"}`} closeHref={financeHref({ shipment: only })} nav={nav} place={card.id}>
      <ExpenseCard expense={card} only={only} currencies={currencies} target={id(90)} permissions={rights} userId={id(98)} ratesHref="#rates" items={manage ? items : null} next={next} actions={{ confirm: send("confirm"), allocate: send("allocate"), pay: send("pay"), cancel: send("cancel"), reverse: send("reverse") }}/></DocumentDrawer>}
    {cost && <DocumentDrawer title="Себестоимость" subtitle="Поставка" closeHref={financeHref({ shipment: only })} nav={nav} place={cost}>
      <CostCard shipmentId={cost} shipments={[]} only={only} currencies={currencies} target={id(90)} state={groups.find(group => group.key === cost)?.cost ?? null} versions={calculations} parts={[{ name: "Перевозка", sum: 300000 }, { name: "Брокер", sum: 80000 }]} declarations={declarations} next={next}
        may={may} calculate={send("calculate")} approve={send("approve")}/></DocumentDrawer>}
    <output id="sent" hidden>{sent}</output>
  </section></main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
