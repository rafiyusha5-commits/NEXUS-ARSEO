"use client";
import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import type { PlanState } from "@/app/replenishment/order/actions";
import { orderTotals, planLines, trucksText, unitLabel, type OrderLine } from "@/lib/replenishment/supplier-order";

// The order of one supplier (202612110200): the recommendation of every product and the quantity the employee orders,
// in the product's boxes or pallets; the totals in pieces, pallets and trucks follow the edits. «В план закупок»
// (202612110300) sends the quantities as they are now; an error stays here with them, the plan opens once created.
const n = (value: number, digits = 1) => value.toLocaleString("ru-RU", { maximumFractionDigits: digits });
const recommended = (lines: OrderLine[]) => Object.fromEntries(lines.map(l => [l.product.product_id, l.recommendedUnits ? String(l.recommendedUnits) : ""]));

export type PlanForm = {
  action: (state: PlanState, data: FormData) => Promise<PlanState>; requestId: string; supplierId: string; defaultName: string; horizonDays: number;
};
const noAction = async (state: PlanState) => state;

export function SupplierOrderTable({ lines, warehouses, plan }: { lines: OrderLine[]; warehouses: { id: string; name: string }[]; plan?: PlanForm }) {
  const [values, setValues] = useState<Record<string, string>>(() => recommended(lines));
  const [onlyOrder, setOnlyOrder] = useState(true);
  const quantities = useMemo(() => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.max(0, Math.floor(Number(v) || 0))])), [values]);
  const totals = orderTotals(lines, quantities);
  const names = new Map(warehouses.map(w => [w.id, w.name]));
  const shown = lines
    .filter(l => !onlyOrder || (l.recommendedUnits ?? 0) > 0 || (quantities[l.product.product_id] ?? 0) > 0 || l.blockers.length > 0)
    .sort((a, b) => Number(b.blockers.length === 0) - Number(a.blockers.length === 0) || b.shortage - a.shortage || a.product.sku.localeCompare(b.product.sku, "ru"));
  const edited = lines.some(l => (quantities[l.product.product_id] ?? 0) !== (l.recommendedUnits ?? 0));
  const [state, formAction, pending] = useActionState(plan?.action ?? noAction, {});
  const planned = planLines(lines, quantities);
  return <>
    <div className="summary-card" aria-label="Итог заказа">
      <p>В заказе</p>
      <strong>{totals.products ? `${n(totals.pieces, 0)} шт.` : "пусто"}</strong>
      <small>товаров {totals.products} · паллет {n(totals.pallets)} · {trucksText(totals.trucks)}
        {totals.withoutPallet ? ` · без данных о паллете: ${totals.withoutPallet}` : ""}{totals.withoutTruck ? ` · без данных о машине: ${totals.withoutTruck}` : ""}</small>
    </div>
    <div className="operation-tab-list" role="group" aria-label="Что показать">
      <button type="button" className="operation-tab-button" aria-pressed={onlyOrder} onClick={() => setOnlyOrder(true)}>Что заказать</button>
      <button type="button" className="operation-tab-button" aria-pressed={!onlyOrder} onClick={() => setOnlyOrder(false)}>Все товары поставщика</button>
      {edited && <button type="button" className="ghost" onClick={() => setValues(recommended(lines))}>Вернуть рекомендации</button>}
    </div>
    <div className="import-table-wrap"><table className="import-table stock-cover-table">
      <thead><tr><th>Товар и заказ</th><th>Продажи</th><th>Нужно на период</th><th>Есть и придёт</th><th>Не хватает по складам</th></tr></thead>
      <tbody>{shown.map(line => {
        const id = line.product.product_id, units = quantities[id] ?? 0;
        return <tr key={id}>
          <td><Link href={`/replenishment/stock/${id}`}>{line.product.sku}</Link> {line.product.name}<br/>
            <small>кратность: {line.unit === "pallet" ? "паллета" : "короб"}{line.unitPieces ? ` по ${n(line.unitPieces, 0)} шт.` : ""}</small><br/>
            {line.blockers.length
              ? <small className="danger-text">{line.blockers.join("; ")}</small>
              : <>Рекомендуем: <strong>{line.recommendedUnits ? `${line.recommendedUnits} ${unitLabel(line.unit, line.recommendedUnits)} (${n(line.recommendedUnits * line.unitPieces!, 0)} шт.)` : "не заказывать"}</strong><br/>
                <label className="order-quantity">Заказать, {line.unit === "pallet" ? "паллет" : "коробов"}
                  <input type="number" min={0} step={1} inputMode="numeric" value={values[id] ?? ""} placeholder="0"
                    onChange={event => setValues(v => ({ ...v, [id]: event.target.value }))}/></label>
                {units > 0 && line.unitPieces ? <><br/><small>= {n(units * line.unitPieces, 0)} шт.{line.truckPieces ? `, ${n(units * line.unitPieces / line.truckPieces * 100)} % машины` : ""}</small></> : null}</>}
            {line.notes.map(note => <span key={note}><br/><small>{note}</small></span>)}</td>
          <td>{line.daily === null ? "—" : `${n(line.daily)} в день`}<br/><small>{line.warehouses.filter(w => (w.daily ?? 0) > 0).map(w => `${names.get(w.warehouseId) ?? "—"} ${n(w.daily ?? 0)}`).join(" · ") || "продаж нет"}</small></td>
          <td>{n(line.need, 0)} шт.<br/><small>в т. ч. страховой {n(line.safety, 0)} шт.</small></td>
          <td>{n(line.available, 0)} шт.<br/><small>на складах {n(line.stock, 0)}, придёт {n(line.inbound, 0)}{line.spoiled ? `, не успеет продаться ${n(line.spoiled, 0)}` : ""}</small></td>
          <td>{line.warehouses.filter(w => w.shortage > 0).map(w => <span key={w.warehouseId}>{names.get(w.warehouseId) ?? "—"}: {n(w.shortage, 0)} шт.<br/></span>)}
            {!line.warehouses.some(w => w.shortage > 0) && "—"}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {!shown.length && <p className="empty-state">{onlyOrder ? "Заказывать сейчас нечего: запаса и приходов хватает на выбранный период." : "У поставщика нет активных товаров."}</p>}
    {plan && <form action={formAction} className="catalog-filters order-plan-form" aria-label="В план закупок">
      <input type="hidden" name="request" value={plan.requestId}/>
      <input type="hidden" name="supplier" value={plan.supplierId}/>
      <input type="hidden" name="horizon" value={plan.horizonDays}/>
      <input type="hidden" name="lines" value={JSON.stringify(planned)}/>
      <label>Название плана<input name="name" required minLength={2} maxLength={160} defaultValue={plan.defaultName}/></label>
      <label>Основание<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: заказ на январь по расчёту"/></label>
      <button className="primary" type="submit" disabled={pending || !planned.length}>{pending ? "Создаём план…" : `В план закупок${planned.length ? ` (${planned.length})` : ""}`}</button>
      {state.error && <p className="login-error" role="alert">{state.error}</p>}
      <p className="form-help">Создаётся черновик плана закупок с этими количествами, без прогноза. Дальше — как обычно: логистическая проверка, утверждение директором, поставка из утверждённого плана.</p>
    </form>}
  </>;
}
