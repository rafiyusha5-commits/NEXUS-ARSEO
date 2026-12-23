import assert from "node:assert/strict";
import { test } from "node:test";
import { bankAnswer, bankHref, bankView, byDay, companyKey, customerHint, decidedOutgoing, decision, incomingPayment, nextPayment, outgoingPayment, type IncomingLine } from "../../src/lib/finance/bank-list.ts";
import type { OutgoingLine } from "../../src/lib/finance/bank-outgoing.ts";
import { findInList } from "../../src/lib/ui/list-search.ts";

const line = (more: Partial<IncomingLine> = {}): IncomingLine => ({ id: "in", day: "2026-12-06", amount: 1250000.5, currency: "KZT", number: "118", purpose: "Оплата за товар", name: "ТОО «Пример»", bin: "990000000021",
  status: "unmatched", how: null, note: null, customer: null, sale: null, ...more });
const out: OutgoingLine = { id: "out", bank: "Банк", account: "KZ00", currency: "KZT", date: "2026-12-06", time: null, posting_date: "2026-12-07", doc_number: "2041", amount: "275000.00", knp: null, purpose: "Счёт 41",
  recipient_name: "ИП Образец", recipient_bin: null, payee: null, payee_ambiguous: false, existing: [], candidates: [] };
const customer = (id: string, name: string, bin: string | null, legal = `ТОО «${name}»`) => ({ id, name, bin, names: [name, legal] });
const matched = (id: string, name: string, bin: string) => line({ id: `m-${id}`, status: "matched", bin, customer: { id, name } });

test("a payment is found by its sum however it is typed, by a day, a name and a purpose", () => {
  const rows = [incomingPayment(line()), outgoingPayment(out)];
  const ids = (query: string) => findInList(rows, { query, filter: null }).map(row => row.id);
  assert.deepEqual(ids("1250000"), ["in"]);
  assert.deepEqual(ids("1 250 000,50"), ["in"]);
  assert.deepEqual(ids("275000"), ["out"]);
  assert.deepEqual(ids("07.12.2026"), ["out"]);
  assert.deepEqual(ids("пример товар"), ["in"]);
  assert.deepEqual(ids("990000000021"), ["in"]);
  assert.match(rows[0].sum, /^\+1\s250\s000,50 KZT$/); assert.match(rows[1].sum, /^−275\s000,00 KZT$/);
});

test("the newest payments are first, a decided one leaves the waiting", () => {
  assert.deepEqual(byDay([incomingPayment(line()), outgoingPayment(out)]).map(row => row.id), ["out", "in"]);
  assert.deepEqual(incomingPayment(line()).keys, ["in"]);
  assert.deepEqual(incomingPayment(line({ status: "matched" })).keys, ["done"]);
});

test("after a decision the next row opens, after the last one the row before it", () => {
  const rows = [{ id: "1" }, { id: "2" }, { id: "3" }];
  assert.equal(nextPayment(rows, "1"), "2");
  assert.equal(nextPayment(rows, "3"), "2");
  assert.equal(nextPayment([{ id: "1" }], "1"), null);
  assert.equal(nextPayment(rows, "gone"), null);
});

test("a customer is proposed by one BIN, by former payments, by the same name", () => {
  const customers = [customer("a", "Пример", "990 000 000 021"), customer("b", "Ёлочка Трейд", null)];
  assert.deepEqual(customerHint(line(), customers, []), { id: "a", name: "Пример", why: "БИН совпадает с карточкой покупателя" });
  assert.equal(customerHint(line({ bin: "1", name: "Другой" }), customers, [matched("b", "Ёлочка Трейд", "1"), matched("b", "Ёлочка Трейд", "1")])?.id, "b");
  assert.equal(customerHint(line({ bin: null, name: "ЕЛОЧКА ТРЕЙД, ТОО" }), customers, [])?.id, "b");
});

test("more than one answer, or none, is no proposal", () => {
  const twins = [customer("a", "Север", "5"), customer("b", "Юг", "5")];
  assert.equal(customerHint(line({ bin: "5", name: "Север" }), twins, []), null, "two cards with one BIN");
  assert.equal(customerHint(line({ bin: "7", name: "Кто-то" }), twins, [matched("a", "Север", "7"), matched("b", "Юг", "7")]), null, "former payments went to different customers");
  assert.equal(customerHint(line({ bin: null, name: "Север Плюс" }), twins, []), null, "a part of a name is not enough");
  assert.equal(customerHint(line({ bin: null, name: "ТОО" }), [customer("a", "ТОО", null)], []), null, "a legal form is not a name");
  assert.equal(customerHint(line({ bin: null, name: null }), twins, []), null);
  assert.equal(customerHint(line({ bin: "7", name: "Кто-то" }), twins, [line({ status: "ignored", bin: "7" })]), null, "a marked payment teaches nothing");
});

test("legal forms, quotes and case do not make another company", () => {
  assert.equal(companyKey("ТОО \"Пример-Маркет\""), companyKey("пример маркет"));
  assert.equal(companyKey("ИП Ёлкин"), "елкин");
  assert.notEqual(companyKey("Пример 1"), companyKey("Пример 2"));
});

test("a decision in words", () => {
  assert.equal(decision(incomingPayment(line())), null);
  assert.equal(decision(incomingPayment(line({ status: "matched", customer: { id: "a", name: "Пример" } }))), "→ Пример");
  assert.equal(decision(incomingPayment(line({ status: "ignored", note: "свои счета" }))), "Не покупатель: свои счета");
  const decided = { id: "o", day: "2026-12-01", amount: 1, currency: "KZT", number: "1", name: null, note: null, linked: false };
  assert.equal(decision(decidedOutgoing({ ...decided, status: "ignored", category: "tax" })), "Налоги и платежи в бюджет");
  assert.equal(decision(decidedOutgoing({ ...decided, status: "paid", category: null, linked: true })), "Связано с внесённой оплатой");
});

const A = "a1000000-0000-4000-8000-000000000001", B = "a1000000-0000-4000-8000-000000000002";
const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.set(key, value); return data; };
const params = (href: string) => Object.fromEntries(new URL(href, "http://nexus").searchParams);

test("the answer opens the next payment, a refusal the same one, taking back — the payment itself", () => {
  const data = form({ line_id: A, at_next: B, at_view: "in" });
  assert.deepEqual(params(bankAnswer(data, "success", "Платёж разнесён")), { view: "in", line: B, success: "Платёж разнесён. Открыт следующий платёж" });
  assert.deepEqual(params(bankAnswer(data, "error", "Нельзя")), { view: "in", line: A, error: "Нельзя" });
  assert.deepEqual(params(bankAnswer(form({ line_id: A, at_view: "done" }), "success", "Ждёт решения", true)), { line: A, success: "Ждёт решения" });
  assert.deepEqual(params(bankAnswer(form({ line_id: A }), "success", "Готово")), { success: "Готово" }, "the last one");
});

test("only known values get into the address", () => {
  const href = bankAnswer(form({ line_id: "//evil", at_next: "javascript:1", at_view: "https://evil" }), "success", "Готово & всё");
  assert.deepEqual(params(href), { success: "Готово & всё" }); assert.ok(href.startsWith("/finance/bank?"));
  assert.equal(bankView("drop"), null); assert.equal(bankView("out"), "out");
  assert.equal(bankHref({}), "/finance/bank"); assert.equal(bankHref({ view: "in", panel: "load" }), "/finance/bank?view=in&panel=load");
});
