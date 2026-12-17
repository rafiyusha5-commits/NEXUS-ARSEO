"use client";

import { useEffect, useRef, useState } from "react";
import { CHOOSE, formNumber } from "@/lib/shipments/invoice-goods-form";

// The order and quantity of an invoice line to be added in a shipment of several orders, or its parts when the line is
// split between orders (owner decision 16.12.2026). Parts come from «Распределение заказов» when the folder has it,
// and can be changed, added («+ заказ») and removed. A part whose column names two orders lists only those two and
// must be chosen. The fields repeat «order:<key>» and «qty:<key>»; «total:<key>» is what the parts must add up to.
// React resets a form after its action: the lists are drawn again from the state, so the choices stay as they were.

export type LinePart = { order: string; quantity: number; hint?: string; choices?: string[] };

const format = (value: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(value);

export function InvoiceLineParts({ rowKey, unit, total, orderCodes, initial }: {
  rowKey: string; unit: string; total: number; orderCodes: string[]; initial: LinePart[];
}) {
  const [parts, setParts] = useState(() => initial.map((part, id) => ({ id, order: part.order || (part.choices?.length ? CHOOSE : ""),
    quantity: String(part.quantity), hint: part.hint ?? "", choices: part.choices ?? [] })));
  const [next, setNext] = useState(initial.length);
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    const reset = () => setTimeout(() => redraw(count => count + 1));
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, []);
  const sum = parts.reduce((all, part) => all + (formNumber(part.quantity) ?? 0), 0);
  const change = (id: number, patch: Partial<{ order: string; quantity: string }>) => setParts(list => list.map(part => part.id === id ? { ...part, ...patch } : part));
  const add = () => {
    const rest = Math.round((total - sum) * 1000) / 1000;
    setParts(list => [...list, { id: next, order: "", quantity: rest > 0 ? String(rest) : "", hint: "", choices: [] }]);
    setNext(next + 1);
  };
  // The last part left takes the whole line.
  const remove = (id: number) => setParts(list => { const left = list.filter(item => item.id !== id); return left.length === 1 ? [{ ...left[0], quantity: String(total), hint: "" }] : left; });
  const split = parts.length > 1;
  return <div className="invoice-goods-parts" ref={box}>
    {parts.map((part, index) => <div className="invoice-goods-part" key={part.id}>
      <select name={`order:${rowKey}`} value={part.order} onChange={event => change(part.id, { order: event.target.value })} aria-label={split ? `Заказ части ${index + 1}` : "Заказ строки"}>
        {part.choices.length > 1
          ? <><option value={CHOOSE}>выберите</option>{part.choices.map(code => <option key={code} value={code}>{code}</option>)}</>
          : <><option value="">по умолчанию</option>{orderCodes.map(code => <option key={code} value={code}>{code}</option>)}</>}
      </select>
      <label className="document-quantity-input"><input name={`qty:${rowKey}`} value={part.quantity} onChange={event => change(part.id, { quantity: event.target.value })}
        inputMode="decimal" aria-label={split ? `Количество части ${index + 1}` : "Количество"}/>{unit}</label>
      {split && <button type="button" className="ghost compact" onClick={() => remove(part.id)} aria-label={`Убрать часть ${index + 1}`}>×</button>}
      {part.hint && <small>{part.hint}</small>}
    </div>)}
    <div className="invoice-goods-parts-foot">
      <button type="button" className="ghost compact" onClick={add}>+ заказ</button>
      {split && <small className={Math.abs(sum - total) > 0.0005 ? "invoice-goods-parts-off" : undefined}>по заказам {format(sum)} из {format(total)} {unit}</small>}
    </div>
    <input type="hidden" name={`total:${rowKey}`} value={total}/>
  </div>;
}
