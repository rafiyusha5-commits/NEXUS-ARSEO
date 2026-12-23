import React from "react";
import { createRoot } from "react-dom/client";
import BankPaymentsPage from "../../src/app/finance/bank/page";
import { bankAnswer } from "../../src/lib/finance/bank-list";
import type { OutgoingLine } from "../../src/lib/finance/bank-outgoing";

// «Банк: выписки» (docs/bank-screen.md): the real page over synthetic payments. A decision changes the rows as the
// database does and answers as the server action does: the address and the page come together.
const uuid = (group: string, n: number) => `${group}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const kzt = { code: "KZT" };
const customers = [["Пример-Маркет", "990000000021"], ["Ёлочка Трейд", "990000000022"], ["Образец Ритейл", null], ["Двойник Север", "990000000024"], ["Двойник Юг", "990000000024"],
  ...Array.from({ length: 12 }, (_, i) => [`Магазин образец ${i + 1}`, `9900000001${String(i).padStart(2, "0")}`])].map(([name, tax_id], i) => ({ id: uuid("c1", i), short_name: name, legal_name: `ТОО «${name}»`, tax_id, roles: ["customer"], status: "active" }));
const income = (n: number, doc_date: string, amount: number, payer_name: string | null, payer_bin: string | null, purpose: string, more: object = {}) => ({ id: uuid("a1", n), doc_number: String(100 + n), doc_date, amount, payer_name, payer_bin, purpose,
  status: "unmatched", matched_how: null, note: null, customer_id: null, currency: kzt, customer: null, sale: null, ...more });
const base = { bank: "Alatau City Bank", account: "KZ00999SYNTTB00000001", currency: "KZT", date: "2026-12-06", time: "13:20", knp: "819", payee_ambiguous: false, existing: [], candidates: [] };
const expense = { type: "transport", status: "allocated", incurred_at: "2026-12-04", due_date: null, document_date: "2026-12-04", number_found: false, exact: false, fits: true };
const outgoing: OutgoingLine[] = [
  { ...base, id: uuid("b1", 1), posting_date: "2026-12-06", doc_number: "2041", amount: "275000.00", recipient_name: "ИП Образцовый перевозчик", recipient_bin: "880000000035",
    purpose: "Оплата за грузоперевозки согл счета №41 <b>без НДС</b>", payee: { id: uuid("e1", 1), name: "Образцовый перевозчик" },
    existing: [{ id: uuid("d1", 1), paid_on: "2026-12-05", amount: "275000.00", kind: "payment", note: "Оплачено вручную" }],
    candidates: [{ ...expense, expense_id: uuid("e2", 41), amount: "275000.00", remaining: "275000.00", document_number: "41", shipment: "SH-2026-0001", notes: "Перевозка", number_found: true, exact: true },
      { ...expense, expense_id: uuid("e2", 40), amount: "120000.00", remaining: "120000.00", document_number: "40", shipment: null, notes: null, fits: false }] },
  { ...base, id: uuid("b1", 2), posting_date: "2026-12-05", doc_number: "2046", amount: "18450.00", recipient_name: "ИП ВЫМЫШЛЕННАЯ ФАМИЛИЯ ИМЯ ОТЧЕСТВО С ОЧЕНЬ ДЛИННЫМ НАЗВАНИЕМ", recipient_bin: "770000000258", purpose: "Оплата за услуги согл АВР №73", payee: null },
  { ...base, id: uuid("b1", 3), posting_date: "2026-12-04", doc_number: "2050", amount: "64000.00", recipient_name: "ТОО «Примерный склад»", recipient_bin: "880000000036", purpose: "Хранение за ноябрь", payee: { id: uuid("e1", 3), name: "Примерный склад" } },
];
const empty = location.search.includes("nothing");
window.fixture = {
  tables: {
    bank_statement_lines: empty ? [] : [
      income(1, "2026-12-07", 1250000, "ТОО «Образец Ритейл»", "990000000023", "Оплата за товар по счету 118"),
      income(2, "2026-12-06", 480000.5, "ТОО «Двойник»", "990000000024", "Оплата за кондитерские изделия"),
      income(3, "2026-12-05", 90000, "ИП Неизвестный плательщик", null, "Без номера заказа"),
      income(4, "2026-12-04", 310000, "Ёлочка", "990000000099", "Оплата за товар"),
      income(5, "2026-12-01", 200000, "Ёлочка", "990000000099", "Оплата за товар", { status: "matched", matched_how: "manual", customer_id: customers[1].id, customer: customers[1], sale: { id: uuid("f1", 7), sale_number: "SO-2026-000007" } }),
      income(6, "2026-11-30", 5000000, "ТОО «Синтетика»", "990000000090", "Перевод собственных средств", { status: "ignored", note: "свои счета" }),
    ],
    bank_outgoing_lines: empty ? [] : [
      { id: uuid("b2", 1), posting_date: "2026-12-02", amount: 1000000, recipient_name: "ТОО «Синтетика»", doc_number: "2044", status: "ignored", category: "own", note: null, linked_existing: false, currency: kzt },
      { id: uuid("b2", 2), posting_date: "2026-12-01", amount: 70000, recipient_name: "ИП Образцовый перевозчик", doc_number: "2030", status: "paid", category: null, note: null, linked_existing: true, currency: kzt }],
    bank_statement_imports: [{ id: uuid("aa", 1), file_name: "vypiska.pdf", account_number: "KZ00999SYNTTB00000001", period_from: "2026-12-01", period_to: "2026-12-07", lines_total: 6, lines_new: 6, lines_matched: 1 }],
    counterparties: customers, currencies: [{ code: "KZT" }],
  },
  functions: { bank_outgoing_review: empty ? [] : outgoing },
};
// ?viewer: an employee who only looks.
const rights = location.search.includes("viewer") ? ["finance.view"] : null;
if (rights) Object.assign(window.fixture, { rights });

const root = createRoot(document.getElementById("root")!);
const page = () => BankPaymentsPage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(location.search))) });
window.decide = async (name, data) => {
  const field = (key: string) => data.get(key) as string | null, id = field("line_id")!;
  (document.getElementById("sent") as HTMLElement).textContent = [...data.entries()].filter(([key]) => !key.startsWith("at_")).map(([key, value]) => `${key}=${value}`).concat(`action:${name}`).join("|");
  const { tables, functions } = window.fixture, out = functions.bank_outgoing_review as OutgoingLine[];
  let answer: string;
  if (data.get("note") === "отказ") answer = bankAnswer(data, "error", "База не приняла решение");
  else if (name === "resolve") {
    const customer = customers.find(item => item.id === field("customer_id")), action = field("action");
    tables.bank_statement_lines = tables.bank_statement_lines.map(row => row.id !== id ? row : { ...row, status: action === "match" ? "matched" : action === "ignore" ? "ignored" : "unmatched",
      matched_how: action === "match" ? "manual" : null, customer_id: customer?.id ?? null, customer: customer ?? null, note: field("note") });
    answer = bankAnswer(data, "success", action === "match" ? "Платёж разнесён" : action === "ignore" ? "Платёж отмечен" : "Платёж снова ждёт решения", action === "reset");
  } else {
    functions.bank_outgoing_review = out.filter(line => line.id !== id);
    answer = bankAnswer(data, "success", "Решение записано", name === "reset-out");
  }
  window.history.pushState(null, "", answer);
  root.render(<Shell>{await page()}</Shell>);
};
const Shell = ({ children }: { children: React.ReactNode }) => <>{children}<p id="sent"/></>;
void page().then(element => root.render(<Shell>{element}</Shell>));
