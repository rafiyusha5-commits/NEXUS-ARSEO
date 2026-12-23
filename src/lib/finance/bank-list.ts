import { searchText, type ListItem } from "../ui/list-search.ts";
import { money } from "./receivables.ts";
import { OUTGOING_CATEGORIES, OUTGOING_STATUS, type OutgoingLine } from "./bank-outgoing.ts";

// «Банк: выписки» as one list of payments with a card beside it (owner decision of 23.12.2026, docs/bank-screen.md).
// Pure functions: what a row is, which payment opens after a decision, which customer to propose, the address.

type Named = { short_name?: string | null; legal_name?: string | null };
export type BankCustomer = { id: string; name: string; bin: string | null };
/** A payment that came in, as the page reads it. */
export type IncomingLine = {
  id: string; day: string; amount: number; currency: string; number: string | null; purpose: string | null; name: string | null; bin: string | null;
  status: string; how: string | null; note: string | null; customer: { id: string; name: string } | null; sale: { id: string; number: string } | null;
};
/** A payment out that has been decided on. */
export type DecidedOutgoing = {
  id: string; day: string; amount: number; currency: string; number: string; name: string | null; status: string; category: string | null; note: string | null; linked: boolean;
};
export type BankPayment = ListItem & { day: string; name: string; sum: string } & (
  { kind: "in"; line: IncomingLine } | { kind: "out"; line: OutgoingLine } | { kind: "in-done"; line: IncomingLine } | { kind: "out-done"; line: DecidedOutgoing });

/** What the list shows: everything that waits, only one direction, or what has been decided on. */
export const BANK_VIEWS = [{ code: "in", label: "Поступления" }, { code: "out", label: "Списания" }, { code: "done", label: "Разобрано" }] as const;
export type BankView = (typeof BANK_VIEWS)[number]["code"];
export type BankPanel = "load" | "history";
export const bankView = (value: unknown): BankView | null => BANK_VIEWS.find(view => view.code === value)?.code ?? null;

export const partyName = (value: Named | null | undefined): string => value?.short_name || value?.legal_name || "—";
const dayText = (value: string) => value.slice(0, 10).split("-").reverse().join(".");
const sum = (amount: number | string, currency: string, incoming: boolean) => `${incoming ? "+" : "−"}${money(amount, currency)}`;
/** «1250000», «1250000.5» and «1 250 000,50» are all found. */
const sums = (amount: number | string) => [String(Number(amount)), Number(amount).toFixed(2), money(amount)];

export const incomingPayment = (line: IncomingLine): BankPayment => ({
  id: line.id, kind: line.status === "unmatched" ? "in" : "in-done", line, day: line.day, name: line.name ?? "плательщик не указан", sum: sum(line.amount, line.currency, true),
  keys: [line.status === "unmatched" ? "in" : "done"],
  text: searchText(dayText(line.day), line.name, line.bin, line.number, line.purpose, line.customer?.name, line.sale?.number, line.note, line.currency, ...sums(line.amount)),
});
export const outgoingPayment = (line: OutgoingLine): BankPayment => ({
  id: line.id, kind: "out", line, day: line.posting_date, name: line.recipient_name ?? "получатель не указан", sum: sum(line.amount, line.currency, false), keys: ["out"],
  text: searchText(dayText(line.posting_date), line.recipient_name, line.recipient_bin, line.doc_number, line.purpose, line.payee?.name, line.currency, ...sums(line.amount)),
});
export const decidedOutgoing = (line: DecidedOutgoing): BankPayment => ({
  id: line.id, kind: "out-done", line, day: line.day, name: line.name ?? "получатель не указан", sum: sum(line.amount, line.currency, false), keys: ["done"],
  text: searchText(dayText(line.day), line.name, line.number, line.note, OUTGOING_CATEGORIES[line.category ?? ""], line.currency, ...sums(line.amount)),
});

/** Newest first; payments of one day stay in the order they came, incoming before outgoing. */
export const byDay = (rows: readonly BankPayment[]): BankPayment[] => [...rows].sort((a, b) => b.day.slice(0, 10).localeCompare(a.day.slice(0, 10)));

/** The payment that opens after this one is decided on: the next row, after the last one the row before it. */
export function nextPayment(rows: readonly { id: string }[], id: string): string | null {
  const at = rows.findIndex(row => row.id === id);
  return at < 0 ? null : (rows[at + 1] ?? rows[at - 1])?.id ?? null;
}

/** What was decided, in one line of the list. */
export function decision(payment: BankPayment): string | null {
  if (payment.kind === "in-done") return payment.line.status === "matched" ? `→ ${payment.line.customer?.name ?? "—"}` : `Не покупатель${payment.line.note ? `: ${payment.line.note}` : ""}`;
  if (payment.kind !== "out-done") return null;
  const { line } = payment;
  if (line.status === "paid") return line.linked ? "Связано с внесённой оплатой" : OUTGOING_STATUS.paid;
  return `${OUTGOING_CATEGORIES[line.category ?? ""] ?? OUTGOING_STATUS[line.status] ?? line.status}${line.note ? `: ${line.note}` : ""}`;
}

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
const LEGAL_FORMS = new Set(["тоо", "ип", "ао", "оао", "зао", "ооо", "чп", "жшс", "жк", "ақ", "llp", "ltd", "llc"]);
/** A company's name without its legal form, quotes and case: «ТОО "Пример"» and «Пример» are one. */
export const companyKey = (value: string | null | undefined): string =>
  (value ?? "").toLowerCase().replace(/ё/g, "е").split(/[^\p{L}\p{N}]+/u).filter(word => word && !LEGAL_FORMS.has(word)).join(" ");

export type CustomerHint = { id: string; name: string; why: string };
/** Whose payment this may be. Loading a statement has already matched a single BIN and a single order number, so these are
 *  the cases it leaves: the payer decided on before, a BIN added to the card later, the very same name. More than one
 *  answer is no answer: the employee chooses. Nothing is matched without a press. */
export function customerHint(line: Pick<IncomingLine, "bin" | "name">, customers: readonly (BankCustomer & { names: readonly (string | null | undefined)[] })[], decided: readonly IncomingLine[]): CustomerHint | null {
  const only = (ids: readonly string[], why: string): CustomerHint | null => {
    const found = [...new Set(ids)], customer = found.length === 1 ? customers.find(item => item.id === found[0]) : undefined;
    return customer ? { id: customer.id, name: customer.name, why } : null;
  };
  const bin = digits(line.bin), name = companyKey(line.name);
  if (bin) {
    const same = customers.filter(item => digits(item.bin) === bin).map(item => item.id);
    if (same.length) return only(same, "БИН совпадает с карточкой покупателя");
    const before = decided.flatMap(item => item.status === "matched" && item.customer && digits(item.bin) === bin ? [item.customer.id] : []);
    if (before.length) return only(before, "прошлые платежи этого плательщика разнесены на него");
  }
  return name ? only(customers.filter(item => item.names.some(value => companyKey(value) === name)).map(item => item.id), "название совпадает, БИН проверьте") : null;
}

/** The address of the screen: what the list shows, the open payment, the panel over the list. */
export function bankHref(at: { view?: BankView | null; line?: string | null; panel?: BankPanel | null; success?: string; error?: string }): string {
  const query = new URLSearchParams([["view", at.view], ["line", at.line], ["panel", at.panel], ["success", at.success], ["error", at.error]].flatMap(([key, value]) => value ? [[key as string, value]] : [])).toString();
  return `/finance/bank${query ? `?${query}` : ""}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Where the answer of a decision comes (the forms of the card send at_*): done — the next payment, refused — the same
 *  one. Only known values get into the address. */
export function bankAnswer(data: FormData, kind: "success" | "error", message: string, stay = false): string {
  const field = (key: string) => { const value = data.get(key); return typeof value === "string" && UUID.test(value) ? value : null; };
  if (kind === "error" || stay) return bankHref({ view: stay && kind === "success" ? null : bankView(data.get("at_view")), line: field("line_id"), [kind]: message });
  const next = field("at_next");
  return bankHref({ view: bankView(data.get("at_view")), line: next, success: next ? `${message}. Открыт следующий платёж` : message });
}
