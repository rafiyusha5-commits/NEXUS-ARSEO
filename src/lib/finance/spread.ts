// How an expense will be divided between the products of a shipment, before it is: the same rule as in the database
// (public.allocate_expense, 202609278000), so that the employee sees the result of each way. The database divides again.

export type SpreadMethod = "by_quantity" | "by_weight" | "by_volume" | "by_value";
export const SPREAD_METHODS: readonly { code: SpreadMethod; label: string; /** What a product lacks for it. */ lack: string }[] = [
  { code: "by_quantity", label: "По количеству", lack: "количества" }, { code: "by_weight", label: "По весу", lack: "веса" },
  { code: "by_volume", label: "По объёму", lack: "объёма" }, { code: "by_value", label: "По стоимости", lack: "цены" },
];

/** A line of the shipment that has goods; weight and volume are of one unit of it, null — not filled in. */
export type SpreadItem = { id: string; sku: string; name: string; quantity: number; weight: number | null; volume: number | null; price: number | null };
export type SpreadPart = { sku: string; name: string; sum: number };
export type Spread = { parts: SpreadPart[]; missing: string[] };

export function spreadExpense(total: number, items: readonly SpreadItem[], method: SpreadMethod): Spread {
  // The order of ids decides who takes the last kopeck, as in the database.
  const lines = [...items].filter(item => item.quantity > 0).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(item => {
    const unit = method === "by_quantity" ? 1 : method === "by_weight" ? item.weight : method === "by_volume" ? item.volume : item.price;
    return { item, basis: unit === null ? null : item.quantity * unit };
  });
  const missing = [...new Set(lines.filter(line => line.basis === null || line.basis <= 0).map(line => line.item.sku))].sort();
  if (missing.length || !lines.length) return { parts: [], missing };
  const whole = lines.reduce((sum, line) => sum + line.basis!, 0), cents = Math.round(total * 100);
  let left = cents;
  // A product may come in several lines (vehicles, orders): one row for the employee.
  const parts = new Map<string, SpreadPart>();
  lines.forEach((line, index) => {
    const share = index === lines.length - 1 ? left : Math.round(cents * line.basis! / whole);
    left -= share;
    const part = parts.get(line.item.sku) ?? { sku: line.item.sku, name: line.item.name, sum: 0 };
    part.sum += share; parts.set(line.item.sku, part);
  });
  return { parts: [...parts.values()].map(part => ({ ...part, sum: part.sum / 100 })).sort((a, b) => b.sum - a.sum || a.sku.localeCompare(b.sku)), missing };
}

/** A change of the cost of a unit that is worth a second look, in percent. */
export const BIG_CHANGE = 10;

/** The cost of a unit against the last approved one of the same product, in percent; null — there was none. */
export function unitChange(now: number, before: number | null | undefined): { percent: number; big: boolean } | null {
  if (!before || before <= 0) return null;
  const percent = Math.round((now / before - 1) * 1000) / 10;
  return { percent, big: Math.abs(percent) >= BIG_CHANGE };
}
