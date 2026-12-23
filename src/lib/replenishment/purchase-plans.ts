// «План закупок» by suppliers (owner decision 23.12.2026, docs/purchase-plans.md): how the plans the database returned are
// laid out, which step is next and what a line tells the person who decides. The database checks every step again.
import { matchesSearch } from "../documents/search.ts";
import { plural } from "../documents/todo-list.ts";
import { dayText } from "../ui/format.ts";

export type PlanStep = "submit" | "review" | "approve" | "order";
export type Plan = {
  id: string; name: string; version: number; status: string; /** «Заказ поставщику», without a forecast; otherwise from a forecast. */ fromOrder: boolean; forecast: string | null;
  supplierId: string; supplier: string; start: string; end: string; createdAt: string; reviewedAt: string | null; approvedAt: string | null; comment: string | null; createdBy: string | null;
};
/** What a plan orders in all; absent for those who see only the register. */
export type PlanGoods = { products: number; pieces: number; /** Articles and names, for the search. */ text: string };
export type PlanGroup = { key: string; name: string; /** With a step ahead. */ current: Plan[]; past: Plan[] };
export type PackUnit = "piece" | "box" | "layer" | "pallet" | "truck";
export type PlanLine = {
  id: string; productId: string; sku: string; name: string; demand: number; stock: number; transit: number; reserved: number; safety: number; expiring: number;
  suggested: number; /** The recommendation rounded up to whole packs. */ rounded: number; unit: string; pack: number; ordered: number; orderDate: string | null; shipmentId: string | null; comment: string | null;
};

export const PLAN_STEPS: Readonly<Record<PlanStep, { filter: string; button: string; waits: string; right: string }>> = {
  submit: { filter: "Черновики", button: "Проверить и отправить", waits: "Черновик", right: "purchase_plans.update" },
  review: { filter: "Ждут логистику", button: "Проверить", waits: "Ждёт проверки логистики", right: "purchase_plans.review" },
  approve: { filter: "Ждут директора", button: "Проверить и утвердить", waits: "Ждёт утверждения директора", right: "purchase_plans.approve" },
  order: { filter: "Ждут поставку", button: "Создать поставку", waits: "Утверждён, поставки ещё нет", right: "purchase_plans.order" },
};
const STEP_ORDER = Object.keys(PLAN_STEPS) as PlanStep[];

export function planStep(plan: Pick<Plan, "status" | "reviewedAt">): PlanStep | null {
  if (plan.status === "draft") return "submit";
  if (plan.status === "in_review") return plan.reviewedAt ? "approve" : "review";
  return plan.status === "approved" ? "order" : null;
}

export function planState(plan: Pick<Plan, "status" | "reviewedAt">): string {
  const step = planStep(plan);
  if (step) return PLAN_STEPS[step].waits;
  return { ordered: "✓ Поставка создана", superseded: "Заменён новой версией", archived: "В архиве" }[plan.status] ?? plan.status;
}

/** By supplier in the order of the plans given; a supplier with something to do comes first. */
export function planGroups(plans: readonly Plan[]): PlanGroup[] {
  const groups = new Map<string, PlanGroup>();
  for (const plan of plans) {
    const group = groups.get(plan.supplierId) ?? { key: plan.supplierId, name: plan.supplier, current: [], past: [] };
    groups.set(plan.supplierId, group);
    (planStep(plan) ? group.current : group.past).push(plan);
  }
  return [...groups.values()].sort((a, b) => Number(!a.current.length) - Number(!b.current.length));
}

export function findPlans(plans: readonly Plan[], goods: Readonly<Record<string, PlanGoods>>, step: PlanStep | null, query: string): Plan[] {
  return plans.filter(plan => (step === null || planStep(plan) === step)
    && matchesSearch(`${plan.name} ${plan.supplier} v${plan.version} ${plan.forecast ?? ""} ${dayText(plan.createdAt)} ${goods[plan.id]?.text ?? ""}`, query));
}

/** Filters with something behind them, in the order of the work. */
export const planFilters = (plans: readonly Plan[]) => STEP_ORDER.map(step => ({ step, label: PLAN_STEPS[step].filter, count: plans.filter(plan => planStep(plan) === step).length })).filter(item => item.count > 0);

export type PlanStage = { label: string; day: string | null; at: "done" | "now" | "next" };
/** The way of a plan with its days; null for a replaced or archived one: it goes nowhere. */
export function planStages(plan: Plan): PlanStage[] | null {
  if (!planStep(plan) && plan.status !== "ordered") return null;
  const now = plan.status === "ordered" ? STEP_ORDER.length : STEP_ORDER.indexOf(planStep(plan)!);
  const days = [plan.createdAt, plan.reviewedAt, plan.approvedAt, null];
  return ["Черновик", "Проверка логистики", "Утверждение директора", "Поставка"].map((label, index) => ({ label, at: index < now ? "done" : index === now ? "now" : "next", day: index <= now ? days[index] : null }));
}

export const piecesText = (value: number) => `${value.toLocaleString("ru-RU", { maximumFractionDigits: 3 })}\u00a0шт.`;
export const productsText = (count: number) => `${count} ${plural(count, "товар", "товара", "товаров")}`;
export const plansText = (count: number) => `${count} ${plural(count, "план", "плана", "планов")}`;

const UNITS: Readonly<Record<PackUnit, [string, string, string]>> = {
  piece: ["штука", "штуки", "штук"], box: ["короб", "короба", "коробов"], layer: ["слой", "слоя", "слоёв"], pallet: ["паллета", "паллеты", "паллет"], truck: ["фура", "фуры", "фур"],
};
export const PACK_UNITS = Object.keys(UNITS) as PackUnit[];
const words = (unit: string) => UNITS[unit as PackUnit] ?? UNITS.piece;
export const unitName = (unit: string) => words(unit)[0];
export const unitsName = (unit: string) => words(unit)[2];

type Packed = Pick<PlanLine, "unit" | "pack">;
/** Pieces in the packs of a line: «2 короба»; in pieces when a pack is one piece. */
export function inPacks(pieces: number, line: Packed): string {
  if (line.pack === 1 && line.unit === "piece") return piecesText(pieces);
  const count = Math.round(pieces / line.pack * 1000) / 1000;
  return `${count.toLocaleString("ru-RU")} ${plural(count, ...words(line.unit))}`;
}
/** «65 коробов по 60 шт.»; null when a pack is one piece. */
export const packsText = (line: Packed & Pick<PlanLine, "ordered">) => line.pack === 1 && line.unit === "piece" ? null : `${inPacks(line.ordered, line)} по ${piecesText(line.pack)}`;

/** A comment of a person. The one the order writes about its difference (202612110300) goes stale with the first change of
 *  the quantity, and the card counts the difference itself. */
export const ownComment = (comment: string | null) => comment && !/^Рекомендовано [\d.,\s]+, заказано [\d.,\s]+ \((паллет|коробов)\)$/.test(comment) ? comment : null;

/** What the person who decides compares: what there is and will come, what the period needs, what is ordered. */
export function planLineFacts(line: PlanLine, fromOrder: boolean) {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  // The need of an order already holds the safety stock (supplier-order.ts); a forecast is sales alone.
  const have = round(line.stock + line.transit - line.expiring), need = round(fromOrder ? line.demand : line.demand + line.safety);
  const uncounted = need === 0;
  return {
    have, need, /** Added by hand: neither the order nor the forecast asked for it. */ uncounted,
    /** No stock was entered for such a product: zero would read as «there is none». */ unknownStock: uncounted && !line.stock && !line.transit,
    /** Counted by the order itself; for a forecast the reserve makes it ambiguous. */ short: fromOrder && !uncounted ? Math.max(0, round(need - have)) : null,
    difference: round(line.ordered - line.rounded),
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const planId = (value: string | undefined) => value && UUID.test(value) ? value.toLowerCase() : null;

/** The address of the screen: a plan or «+ План» over the list on the right. */
export function planHref(at: { plan?: string | null; panel?: "new" | null; success?: string; error?: string } = {}): string {
  const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => value ? [[key, value]] : [])).toString();
  return `/purchase-plans${query ? `?${query}` : ""}`;
}
