// «Расходы и себестоимость» by shipments (owner decision 23.12.2026, docs/superpowers/specs/2026-12-23-grouped-screens-design.md):
// how the expenses the database returned are laid out, and which step is next. The database checks every step again.
import { matchesSearch } from "../documents/search.ts";
import { currencySign } from "../ui/format.ts";
import { EXPENSE_STATUS_LABELS, expensesWithdrawnAfter } from "./expenses.ts";

export const EXPENSE_TYPE_LABELS: Readonly<Record<string, string>> = {
  goods_cost: "Стоимость товара", transport: "Перевозка", logistics: "Логистика", broker_fee: "Брокер", customs_duty: "Пошлина", tax: "НДС",
  stickering: "Стикеровка", marking: "Маркировка", bank_fee: "Банк", promo: "Промо", return: "Возврат", other: "Прочее",
};

export type ExpenseStep = "confirm" | "allocate" | "pay";
export type ExpenseFilter = ExpenseStep | "paid";
export type ExpenseLine = {
  id: string; /** An expense of a customer has no shipment. */ shipmentId: string | null; shipment: string; type: string; payee: string | null;
  amount: number; currency: string; date: string; planned: boolean; status: string; createdAt: string; cancelledAt: string | null; reversedAt: string | null;
};
export type CostVersion = { id: string; shipmentId: string; shipment: string; version: number; status: string; total: number; currency: string; calculatedAt: string };
/** What the landed cost of a shipment waits for: expenses, a calculation, a new one after a change, an approval, nothing. */
export type CostState = { kind: "wait"; count: number } | { kind: "ready" } | { kind: "stale" | "draft" | "approved"; version: CostVersion };
export type ExpenseGroup = {
  key: string; name: string; lines: ExpenseLine[]; /** Without the plan and the cancelled. */ count: number; totals: string[];
  /** Expenses with a step ahead. */ left: number; /** null — the viewer does not work with the landed cost. */ cost: CostState | null; done: boolean;
};

export const EXPENSE_FILTERS: readonly { code: ExpenseFilter; label: string }[] = [
  { code: "confirm", label: "Подтвердить" }, { code: "allocate", label: "Распределить" }, { code: "pay", label: "Оплатить" }, { code: "paid", label: "Оплачено" },
];

type Stage = Pick<ExpenseLine, "status" | "planned" | "shipmentId">;
const withdrawn = (line: Stage) => line.status === "cancelled" || line.status === "reversed";

/** The next step of an expense; a planned one is only compared with the actual ones. */
export function expenseStep({ status, planned, shipmentId }: Stage): ExpenseStep | null {
  if (status === "draft") return "confirm";
  if (planned) return null;
  // There are goods to spread it over only in a shipment.
  if (status === "confirmed") return shipmentId ? "allocate" : null;
  return status === "allocated" ? "pay" : null;
}

/** Whose button it is: the rights the database asks for the step. */
export function mayTake(step: ExpenseStep, permissions: ReadonlySet<string>): boolean {
  if (step === "confirm") return permissions.has("finance.confirm");
  if (step === "pay") return permissions.has("finance.pay");
  return permissions.has("costing.calculate") && permissions.has("prices.purchase.view");
}

/** The state of an expense in a word: instead of the button of the step. */
export function expenseState(line: Stage): string {
  if (line.planned && !withdrawn(line)) return line.status === "draft" ? "План, черновик" : "План";
  if (line.status === "allocated") return "Ждёт оплаты";
  return line.status === "paid" ? "✓ Оплачен" : EXPENSE_STATUS_LABELS[line.status] ?? line.status;
}

export function moneyText(amount: number, currency: string): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `${amount.toLocaleString("ru-RU", { minimumFractionDigits: digits, maximumFractionDigits: 2 })}\u00a0${currencySign(currency)}`;
}

/** By shipment, type, payee and amount, with or without spaces; every word of the query in any order. */
export function findExpenses(lines: readonly ExpenseLine[], filter: ExpenseFilter | null, query: string): ExpenseLine[] {
  return lines.filter(line => (filter === null || filterOf(line) === filter)
    && matchesSearch(`${line.shipment} ${EXPENSE_TYPE_LABELS[line.type] ?? line.type} ${line.payee ?? ""} ${line.amount} ${line.amount.toFixed(2)} ${moneyText(line.amount, line.currency)}`, query));
}

export const filterOf = (line: ExpenseLine): ExpenseFilter | null => expenseStep(line) ?? (line.status === "paid" && !line.planned ? "paid" : null);

function costState(lines: readonly ExpenseLine[], versions: readonly CostVersion[]): CostState {
  const waiting = lines.filter(line => !line.planned && (line.status === "draft" || line.status === "confirmed")).length;
  if (waiting) return { kind: "wait", count: waiting };
  const last = versions.filter(item => item.status !== "superseded").sort((a, b) => b.version - a.version)[0];
  if (!last) return { kind: "ready" };
  const later = lines.some(line => !line.planned && !withdrawn(line) && Date.parse(line.createdAt) > Date.parse(last.calculatedAt))
    || expensesWithdrawnAfter({ shipment_id: last.shipmentId, calculated_at: last.calculatedAt },
      lines.map(line => ({ shipment_id: line.shipmentId, cancelled_at: line.cancelledAt, reversed_at: line.reversedAt }))) > 0;
  return { kind: later ? "stale" : last.status === "approved" ? "approved" : "draft", version: last };
}

/** By shipment, the latest expenses first, those without a shipment last; cancelled expenses close their group.
 *  `versions` is null for those who do not work with the landed cost. */
export function expenseGroups(lines: readonly ExpenseLine[], versions: readonly CostVersion[] | null): ExpenseGroup[] {
  const byShipment = new Map<string, { name: string; lines: ExpenseLine[]; versions: CostVersion[] }>();
  const of = (key: string, name: string) => {
    const group = byShipment.get(key) ?? { name, lines: [], versions: [] };
    byShipment.set(key, group);
    return group;
  };
  for (const line of lines) of(line.shipmentId ?? "", line.shipmentId ? line.shipment : "Без поставки").lines.push(line);
  for (const version of versions ?? []) of(version.shipmentId, version.shipment).versions.push(version);
  return [...byShipment].map(([key, group]) => {
    const active = group.lines.filter(line => !withdrawn(line)), actual = active.filter(line => !line.planned);
    const sums = new Map<string, number>();
    for (const line of actual) sums.set(line.currency, (sums.get(line.currency) ?? 0) + Math.round(line.amount * 100));
    const left = active.filter(line => expenseStep(line) !== null).length;
    const cost = versions && key ? costState(group.lines, group.versions) : null;
    return { key, name: group.name, lines: [...active, ...group.lines.filter(withdrawn)], count: actual.length,
      totals: [...sums].sort((a, b) => b[1] - a[1]).map(([currency, cents]) => moneyText(cents / 100, currency)),
      left, cost, done: left === 0 && (cost === null || cost.kind === "approved") };
  }).sort((a, b) => Number(!a.key) - Number(!b.key));
}

/** The address of the screen: one shipment only, and what is open over the list on the right. The rates open on a
 *  currency and a day; `back` is the expense they were opened from, and closing them returns to it. */
export function financeHref(at: { shipment?: string | null; expense?: string | null; cost?: string | null; panel?: "new" | "rates" | "cost" | null; currency?: string | null; day?: string | null; back?: string | null }): string {
  const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => value ? [[key, value]] : [])).toString();
  return `/finance${query ? `?${query}` : ""}`;
}
