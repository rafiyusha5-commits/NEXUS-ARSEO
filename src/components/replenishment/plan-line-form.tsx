"use client";

import { useState } from "react";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { ownComment, PACK_UNITS, piecesText, unitName, unitsName, type PackUnit, type PlanLine } from "@/lib/replenishment/purchase-plans";

export type PlanProduct = { id: string; label: string; /** Pieces in a pack, by its kind. */ packs: Partial<Record<PackUnit, number>> };
const FACTS: readonly [name: string, label: string, key: keyof Pick<PlanLine, "stock" | "transit" | "reserved" | "safety" | "expiring">][] = [
  ["p_stock_on_hand", "На складах, шт.", "stock"], ["p_stock_in_transit", "В пути, шт.", "transit"], ["p_stock_reserved", "В резерве, шт.", "reserved"],
  ["p_safety_stock", "Страховой запас, шт.", "safety"], ["p_expiring_before_sale", "Не успеет продаться, шт.", "expiring"]];

/** The quantity of one product, in its packs: boxes are ordered, not pieces. Stock and the recommendation are under a fold;
 *  a product added by hand has none of them yet, so there the fold is open. */
export function PlanLineForm({ planId, line, products, action }: { planId: string; /** Absent — a product is being added. */ line?: PlanLine; products: readonly PlanProduct[]; action: (data: FormData) => void | Promise<void> }) {
  const [productId, setProductId] = useState(line?.productId ?? "");
  const [unit, setUnit] = useState(line?.unit ?? "box"), [pack, setPack] = useState(String(line?.pack ?? ""));
  const [count, setCount] = useState(line ? String(Math.round(line.ordered / line.pack * 1000) / 1000) : "");
  const [suggested, setSuggested] = useState<string | null>(line ? String(line.suggested) : null);
  const packs = products.find(product => product.id === productId)?.packs ?? {};
  const pieces = Math.round(Number(count) * Number(pack) * 1000) / 1000, ready = pieces > 0;
  const setKind = (next: string, of = packs) => { setUnit(next); const size = next === "piece" ? 1 : of[next as PackUnit]; if (size) setPack(String(size)); };
  const choose = (id: string) => {
    setProductId(id);
    const next = products.find(product => product.id === id)?.packs ?? {};
    setKind(next.box ? "box" : PACK_UNITS.find(kind => next[kind]) ?? "piece", next);
  };
  // Its selects have a state: a reset would show and send their first option (components/entered-form.tsx).
  return <EnteredForm action={action} className="doc-form">
    <input type="hidden" name="p_plan_id" value={planId}/><input type="hidden" name="p_approved_quantity" value={ready ? pieces : ""}/>
    {line ? <input type="hidden" name="p_product_id" value={line.productId}/>
      : <label className="doc-form-full">Товар<select name="p_product_id" required value={productId} onChange={event => choose(event.target.value)}><option value="" disabled>Выберите товар поставщика</option>{products.map(product => <option key={product.id} value={product.id}>{product.label}</option>)}</select></label>}
    <label>Заказываем, {unitsName(unit)}<input type="number" min="1" step="1" inputMode="numeric" required value={count} onChange={event => setCount(event.target.value)}/>
      <small className="plan-pieces" role="status">{ready ? `= ${piecesText(pieces)}` : "\u00a0"}</small></label>
    <label>Когда заказать<input name="p_planned_order_date" type="date" defaultValue={line?.orderDate ?? ""}/><small className="plan-pieces">необязательно</small></label>
    <label className="doc-form-full">Комментарий<input name="p_comment" defaultValue={ownComment(line?.comment ?? null) ?? ""} placeholder="Например: к акции в марте"/></label>
    <details className="docs-collapse doc-form-full" open={!line} onInvalidCapture={event => { event.currentTarget.open = true; }}><summary>Упаковка, остатки и расчёт</summary><div className="doc-form">
      <label>Заказываем чем<select name="p_rounding_uom" value={unit} onChange={event => setKind(event.target.value)}>{PACK_UNITS.map(kind => <option key={kind} value={kind}>{unitName(kind)}</option>)}</select></label>
      <label>Штук в упаковке<input name="p_pack_multiple" type="number" min="0.001" step="0.001" required value={pack} onChange={event => setPack(event.target.value)}/></label>
      {FACTS.map(([name, label, key]) => <label key={name}>{label}<input name={name} type="number" min="0" step="0.001" required defaultValue={line?.[key] ?? 0}/></label>)}
      <label>Рекомендация, шт.<input name="p_suggested_quantity" type="number" min="0" step="0.001" required value={suggested ?? (ready ? pieces : "")} onChange={event => setSuggested(event.target.value)}/></label>
    </div></details>
    <PendingSubmitButton className="primary compact" pendingText="Сохраняем…">{line ? "Сохранить" : "Добавить в план"}</PendingSubmitButton>
  </EnteredForm>;
}
