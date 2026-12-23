"use client";
import { useState } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { choiceLabels, quantityText, unitLabels, type ShortageChoice } from "@/lib/sales/order-shortage";

// «Отгрузить не весь заказ» (202612230100): what leaves now and what happens to the rest. Only the lines that fall short
// are shown at first; the choice and the date appear when there is something left over.
export type PartialLine = { itemId: string; sku: string; name: string; uom: string; quantity: number; available: number };

export function PartialShipmentForm({ saleId, lines, today, action }: {
  saleId: string; lines: PartialLine[]; today: string; action: (data: FormData) => Promise<void>;
}) {
  const [left, setLeft] = useState<Record<string, string>>(() => Object.fromEntries(lines.map(line => [line.itemId, String(line.available)])));
  const [choice, setChoice] = useState<Record<string, ShortageChoice>>({});
  const falling = lines.filter(line => line.available < line.quantity);
  const [all, setAll] = useState(!falling.length);
  const shown = all ? lines : falling;
  const state = lines.map(line => {
    const raw = (left[line.itemId] ?? "").trim().replace(",", ".");
    const value = raw === "" ? NaN : Number(raw);
    const valid = Number.isFinite(value) && value >= 0 && value <= line.quantity;
    return { line, valid, value, rest: valid ? Math.round((line.quantity - value) * 1000) / 1000 : 0, choice: choice[line.itemId] ?? "later" as ShortageChoice };
  });
  const byId = new Map(state.map(row => [row.line.itemId, row]));
  const short = state.filter(row => row.valid && row.rest > 0);
  const later = short.some(row => row.choice === "later");
  const nothing = state.every(row => row.valid && row.value === 0);
  const invalid = state.some(row => !row.valid);
  const needsNote = short.some(row => row.choice === "other");
  // React resets a form after its action: after a refusal of the database the selects would show «довезём позже» while the
  // decision that is sent stays as chosen. What was entered stays as it is.
  return <form action={action} className="partial-shipment" onReset={event => event.preventDefault()}>
    <input type="hidden" name="sale_id" value={saleId}/>
    <input type="hidden" name="lines" value={JSON.stringify(short.map(row => ({ item_id: row.line.itemId, quantity: row.line.quantity, left: row.value, choice: row.choice })))}/>
    <p className="form-help">Укажите, сколько уходит сейчас. Это останется в заказе, а остаток станет отдельным заказом с теми же ценами или закроется с причиной.</p>
    <div className="partial-lines">{shown.map(line => {
      const row = byId.get(line.itemId)!;
      return <div className="partial-line" key={line.itemId}>
        <div><strong>{line.sku} · {line.name}</strong><small>заказано {quantityText(line.quantity, line.uom)} · можно отгрузить {quantityText(line.available, line.uom)}</small></div>
        <label>Уходит сейчас, {unitLabels[line.uom] ?? line.uom}
          <input type="number" min={0} max={line.quantity} step="0.001" inputMode="decimal" required value={left[line.itemId] ?? ""}
            onChange={event => setLeft(values => ({ ...values, [line.itemId]: event.target.value }))}/></label>
        {row.rest > 0
          ? <label>Остаток {quantityText(row.rest, line.uom)}
              <select value={row.choice} onChange={event => setChoice(values => ({ ...values, [line.itemId]: event.target.value as ShortageChoice }))}>
                {(Object.keys(choiceLabels) as ShortageChoice[]).map(key => <option key={key} value={key}>{choiceLabels[key]}</option>)}
              </select></label>
          : <small className="partial-full">{row.valid ? "уходит всё" : `от 0 до ${quantityText(line.quantity, line.uom)}`}</small>}
      </div>;
    })}</div>
    {falling.length > 0 && falling.length < lines.length && <button type="button" className="ghost" onClick={() => setAll(value => !value)}>
      {all ? "Только то, чего не хватает" : `Показать остальные товары: ${lines.length - falling.length}`}</button>}
    {short.length > 0 && <div className="partial-rest">
      {later && <label>Когда довезём остаток<input type="date" name="remainder_date" required min={today}/></label>}
      <label>Комментарий<input name="note" maxLength={500} required={needsNote} placeholder={needsNote ? "Напишите причину" : "Необязательно"}/></label>
    </div>}
    {nothing && <p className="form-help">Если не уходит ничего, перенесите дату отгрузки или отмените заказ.</p>}
    <PendingSubmitButton pendingText="Разделяем…" className="primary" type="submit" disabled={!short.length || nothing || invalid}>Разделить заказ</PendingSubmitButton>
  </form>;
}
