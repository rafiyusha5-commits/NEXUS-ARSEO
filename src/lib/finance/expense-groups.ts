// «Расходы и себестоимость» by shipments (owner decision 23.12.2026, docs/superpowers/specs/2026-12-23-grouped-screens-design.md):
// how the expenses the database returned are laid out, and which step is next. The database checks every step again.
import { matchesSearch } from "../documents/search.ts";
import { plural } from "../documents/todo-list.ts";
import { currencySign } from "../ui/format.ts";
import { EXPENSE_STATUS_LABELS, expensesWithdrawnAfter } from "./expenses.ts";

export const EXPENSE_TYPE_LABELS: Readonly<Record<string, string>> = {
  goods_cost: "Стоимость товара", transport: "Перевозка", logistics: "Логистика", broker_fee: "Брокер", customs_duty: "Пошлина", tax: "НДС",
  stickering: "Стикеровка", marking: "Маркировка", bank_fee: "Банк", promo: "Промо", return: "Возврат", other: "Прочее",
};

export type ExpenseStep = "confirm" | "allocate" | "pay";
export type ExpenseLine = {
  id: string; /** An expense of a customer has no shipment. */ shipmentId: string | null; shipment: string; type: string; payee: string | null;
  amount: number; currency: string; /** In tenge by the rate of its date; null — there is no rate. */ tenge: number | null; /** Has a document. */ document: boolean; date: string; planned: boolean; status: string; createdAt: string; cancelledAt: string | null; reversedAt: string | null;
};
export type CostVersion = { id: string; shipmentId: string; shipment: string; version: number; status: string; total: number; currency: string; calculatedAt: string };
/** What the landed cost of a shipment waits for: expenses, a calculation, a new one after a change, an approval, nothing. */
export type CostState = { kind: "wait"; count: number } | { kind: "ready" } | { kind: "stale" | "draft" | "approved"; version: CostVersion };
export type ExpenseGroup = {
  key: string; name: string; lines: ExpenseLine[]; /** Without the plan and the cancelled. */ count: number; /** In tenge when every sum has a rate, otherwise by currency. */ totals: string[];
  /** Expenses with a step ahead. */ left: number; /** null — the viewer does not work with the landed cost. */ cost: CostState | null; done: boolean;
};

export const STEP_LABELS: Readonly<Record<ExpenseStep, string>> = { confirm: "Подтвердить", allocate: "Распределить", pay: "Отметить оплату" };
export const expensesCount = (n: number) => `${n} ${plural(n, "расход", "расхода", "расходов")}`;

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

/** By shipment, type, payee, amount (with or without spaces, and in tenge) and by what is next («распределить»,
 *  «оплату»); every word of the query in any order. */
export function findExpenses(lines: readonly ExpenseLine[], query: string): ExpenseLine[] {
  return lines.filter(line => { const step = expenseStep(line); return matchesSearch([line.shipment, EXPENSE_TYPE_LABELS[line.type] ?? line.type, line.payee ?? "", line.amount, line.amount.toFixed(2), moneyText(line.amount, line.currency),
    line.tenge === null || line.currency === "KZT" ? "" : moneyText(line.tenge, "KZT"), step ? STEP_LABELS[step] : "", expenseState(line)].join(" "), query); });
}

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
    const tenge = actual.reduce<number | null>((sum, line) => sum === null || line.tenge === null ? null : sum + Math.round(line.tenge * 100), 0);
    return { key, name: group.name, lines: [...active, ...group.lines.filter(withdrawn)], count: actual.length,
      totals: actual.length && tenge !== null ? [moneyText(tenge / 100, "KZT")] : [...sums].sort((a, b) => b[1] - a[1]).map(([currency, cents]) => moneyText(cents / 100, currency)),
      left, cost, done: left === 0 && (cost === null || cost.kind === "approved") };
  }).sort((a, b) => Number(!a.key) - Number(!b.key));
}

/** Steps the viewer has the right to take. */
export type ExpenseRights = Record<ExpenseStep, boolean> & { calculate: boolean; approve: boolean };
/** One thing to do: the next step of an expense, or the landed cost of a shipment (`id` — the shipment). */
export type Job = { kind: "expense" | "cost"; id: string };
export const sameJob = (a: Job, b: Job) => a.kind === b.kind && a.id === b.id;

/** What the viewer has to do in a shipment, in the order of the work: confirm and spread the expenses, the landed cost,
 *  the payments. Steps of other employees are not here. */
export function jobsOf(group: ExpenseGroup, rights: ExpenseRights): Job[] {
  const steps = (...of: ExpenseStep[]): Job[] => group.lines.flatMap(line => { const step = expenseStep(line); return step && of.includes(step) && rights[step] ? [{ kind: "expense", id: line.id }] : []; });
  const kind = group.cost?.kind, cost = kind === "draft" ? rights.approve : (kind === "ready" || kind === "stale") && rights.calculate;
  return [...steps("confirm", "allocate"), ...(cost ? [{ kind: "cost" as const, id: group.key }] : []), ...steps("pay")];
}

/** How far a shipment is: the stage of the landed cost out of four (its expenses, the calculation, the approval, done;
 *  null — the viewer does not see it or it has none) and what is next in words. */
export function groupStage(group: ExpenseGroup): { stage: 1 | 2 | 3 | 4 | null; text: string; done: boolean } {
  const { cost, left } = group, pays = left ? `осталось оплатить: ${left}` : "✓ готово";
  if (!cost) return { stage: null, text: left ? `осталось ${left} ${plural(left, "дело", "дела", "дел")}` : pays, done: !left };
  if (cost.kind === "wait") return { stage: 1, text: `распределить ${expensesCount(cost.count)}`, done: false };
  if (cost.kind === "ready" || cost.kind === "stale") return { stage: 2, text: cost.kind === "ready" ? "посчитать себестоимость" : "пересчитать себестоимость", done: false };
  return cost.kind === "draft" ? { stage: 3, text: "утвердить себестоимость", done: false } : { stage: 4, text: pays, done: !left };
}

/** What opens after a thing is done: the same card when its next step is the viewer's too, the landed cost when that was
 *  the last expense it waited for, otherwise the next thing of the list. «list» — that was the last one; null — it is not
 *  in the list, so the card stays. What was passed over stays in the list, the run does not go back to it. */
export function nextJob(groups: readonly ExpenseGroup[], rights: ExpenseRights, job: Job): Job | "list" | null {
  const queue = groups.flatMap(group => jobsOf(group, rights)), at = queue.findIndex(item => sameJob(item, job));
  if (at < 0) return null;
  const after = queue[at + 1] ?? "list";
  const group = groups.find(item => job.kind === "cost" ? item.key === job.id : item.lines.some(line => line.id === job.id))!;
  if (job.kind === "cost") return group.cost?.kind === "draft" ? after : job;
  const line = group.lines.find(item => item.id === job.id)!, step = expenseStep(line);
  if (step === "confirm" && rights.allocate && expenseStep({ ...line, status: "confirmed" }) === "allocate") return job;
  if (step === "allocate" && rights.calculate && group.cost?.kind === "wait" && group.cost.count === 1) return { kind: "cost", id: group.key };
  return after;
}

/** The next thing in a field of a form, and back: only known kinds and ids get into the address. */
export const jobKey = (job: Job | "list" | null) => job === null ? "" : job === "list" ? job : `${job.kind}:${job.id}`;
export function parseJob(value: string): Job | "list" | null {
  if (value === "list") return value;
  const [, kind, id] = /^(expense|cost):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(value) ?? [];
  return kind ? { kind: kind as Job["kind"], id } : null;
}

/** The address of the screen: one shipment only, and what is open over the list on the right. The rates open on a
 *  currency and a day; `back` is the expense they were opened from, and closing them returns to it. */
export function financeHref(at: { shipment?: string | null; expense?: string | null; cost?: string | null; panel?: "new" | "rates" | "cost" | null; currency?: string | null; day?: string | null; back?: string | null }): string {
  const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => value ? [[key, value]] : [])).toString();
  return `/finance${query ? `?${query}` : ""}`;
}
