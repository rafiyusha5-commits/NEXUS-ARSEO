import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DocumentDrawer } from "../../src/components/documents/document-drawer";
import { ExpenseCard, type ExpenseDetail } from "../../src/components/finance/expense-card";
import { RateForms } from "../../src/components/finance/rate-forms";
import { RatesBar } from "../../src/components/finance/rates-bar";
import { RatesPanel } from "../../src/components/finance/rates-panel";
import { financeHref } from "../../src/lib/finance/expense-groups";
import { daysToLoad, rateOn, shiftDay, type Rate } from "../../src/lib/finance/rates";

// Exchange rates of «Расходы и себестоимость» (owner decision 23.12.2026): the real row, panel, forms and card; what is
// open is in the address, as on the page. Synthetic rates and expenses only. ?state=old — the daily load has stopped,
// ?state=none — no rates yet, ?rights=view — may only look.
const today = "2026-12-23", query = new URLSearchParams(location.search), manage = query.get("rights") !== "view", state = query.get("state");
const id = (n: number) => `ad500000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const last = state === "old" ? 18 : 0;
const rates: Rate[] = state === "none" ? [] : Array.from({ length: 70 - last }, (_, index) => index + last).flatMap(back => { const day = shiftDay(today, -back);
  return [{ code: "EUR", day, rate: Math.round((500 + 9 * Math.sin(back / 6) + back / 20) * 100) / 100, bank: false }, { code: "RUB", day, rate: Math.round((5.5 + 0.12 * Math.cos(back / 7)) * 100) / 100, bank: false }]; });
if (rates.length && !last) rates.push({ code: "EUR", day: "2026-12-17", rate: 505.4, bank: true });
const currencies = [{ id: id(91), code: "EUR" }, { id: id(90), code: "KZT" }, { id: id(92), code: "RUB" }], codes = ["EUR", "RUB"];
const expense = (n: number, date: string): ExpenseDetail => ({ id: id(n), shipmentId: id(51), shipment: "SH-2026-0111", type: "transport", payee: "ТОО «Пример-Транс»", amount: 5200, currency: "EUR", date, planned: false, status: "confirmed", createdBy: null, notes: null, reason: null, allocated: [], method: null, document: null });
const expenses = [expense(1, "2026-12-19"), expense(2, "2026-12-17"), expense(3, "2026-09-01")];

function Page() {
  const [sent, setSent] = useState("");
  const send = (name: string) => (data: FormData) => setSent(JSON.stringify([name, Object.fromEntries(data)]));
  const card = expenses.find(item => item.id === query.get("expense")), day = query.get("day") ?? today, code = codes.find(item => item === query.get("currency")) ?? "EUR", back = query.get("back");
  const taken = card && rateOn(rates, card.currency, card.date), loading = daysToLoad(rates, code, day, today);
  return <main className="app-shell"><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Финансы</p><h1>Расходы и себестоимость</h1></div></header>
    <RatesBar rates={rates} codes={codes} today={today} href={financeHref({ panel: "rates" })} manage={manage}/>
    {card && <DocumentDrawer title="Перевозка, 5 200 €" subtitle="SH-2026-0111" closeHref="/finance"><ExpenseCard expense={{ ...card, rate: taken || null }} only={null} currencies={currencies} target={id(90)} userId={id(98)}
      permissions={new Set(["finance.view", "costing.calculate", "prices.purchase.view"])} ratesHref={financeHref({ panel: "rates", currency: card.currency, day: card.date, back: card.id })} actions={{ confirm: send("confirm"), allocate: send("allocate"), pay: send("pay"), cancel: send("cancel"), reverse: send("reverse") }}/></DocumentDrawer>}
    {query.get("panel") === "rates" && <DocumentDrawer title="Курсы валют" subtitle="К тенге, официальные курсы Нацбанка" closeHref={back ? financeHref({ expense: back }) : "/finance"}>
      <RatesPanel rates={rates} codes={codes} today={today} start={code} day={day} since="2025-11-18">
        {manage && <RateForms place={<>{back && <input type="hidden" name="at_back" value={back}/>}</>} currencies={currencies} tenge={id(90)} foreign={code} today={today} period={loading} opened={loading.needed} known={rates.length} load={send("load")} add={send("add")}/>}
      </RatesPanel></DocumentDrawer>}
    <output id="sent" hidden>{sent}</output>
  </section></main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
