// Regrade by expiry (202611280800): what batch_expiry_regrades returns. Rendering only.
export type Regrade = {
  id: string; number: string; status: "posted" | "cancelled"; quantity: string; uom: string; from_batch_id: string; from_expiry: string;
  to_batch_id: string; to_expiry: string; new_batch: boolean; warehouse: string; location: string | null; reason: string;
  created_by: string | null; created_at: string; cancelled_at: string | null; cancel_reason: string | null; direction: "out" | "in";
};
export type BatchRegrades = { can_regrade: boolean; regrades: Regrade[] };
export type RegradeBalance = { id: string; warehouse: string; location: string | null; uom: string; on_hand: number; reserved: number };

const units: Record<string, string> = { piece: "шт.", box: "кор.", layer: "слой", pallet: "пал.", truck: "фура" };
const day = (value: string | null) => value ? value.slice(0, 10).split("-").reverse().join(".") : "—";
const amount = (value: number | string) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(Number(value));
const operations = (count: number) => {
  const tens = count % 100, ones = count % 10;
  return `${count} ${tens >= 11 && tens <= 14 ? "операций" : ones === 1 ? "операция" : ones >= 2 && ones <= 4 ? "операции" : "операций"}`;
};

/** The line a folded «Пересорт по сроку» shows (design step 2): how many, the last one, how many cancelled. */
export function regradeSummary(data: BatchRegrades): string {
  if (!data.regrades.length) return data.can_regrade ? "операций не было · часть с другим сроком можно перенести здесь" : "операций не было";
  const last = data.regrades[0];
  const cancelled = data.regrades.filter(item => item.status === "cancelled").length;
  const where = last.direction === "out" ? `в партию до ${day(last.to_expiry)}` : `из партии до ${day(last.from_expiry)}`;
  return [operations(data.regrades.length), `последняя ${day(last.created_at).slice(0, 5)} — ${amount(last.quantity)} ${units[last.uom] ?? last.uom} ${where}`,
    cancelled ? `отменено ${cancelled}` : null].filter(Boolean).join(" · ");
}

/** The other expiries the same batch number carries after regrades that stand: said on the card, never folded. */
export function otherExpiries(data: BatchRegrades | null): string[] {
  const expiries = new Set<string>();
  for (const item of data?.regrades ?? []) if (item.status === "posted") expiries.add(item.direction === "out" ? item.to_expiry : item.from_expiry);
  return [...expiries].sort().map(day);
}
