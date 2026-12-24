"use client";

import { useState, type ReactNode } from "react";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { plural } from "@/lib/documents/todo-list";
import { moneyText } from "@/lib/finance/expense-groups";
import { SPREAD_METHODS, spreadExpense, type SpreadItem, type SpreadMethod } from "@/lib/finance/spread";

const SHOWN = 6;

/** How to divide an expense between the products, with what each of them will get before the button is pressed. */
export function SpreadForm({ action, place, currencies, target, total, items, method: before, button, pendingText, quiet = false }: {
  action: (data: FormData) => void | Promise<void>; /** Where the answer comes back. */ place: ReactNode; currencies: readonly { id: string; code: string }[]; /** The usual currency of the landed cost. */ target: string;
  /** The expense in the usual currency; null — there is no rate. */ total: number | null; /** null — the viewer may not see the products. */ items: readonly SpreadItem[] | null;
  /** How it is spread now. */ method: SpreadMethod | null; button: string; pendingText: string; quiet?: boolean;
}) {
  const [method, setMethod] = useState<SpreadMethod>(before ?? "by_quantity"), [currency, setCurrency] = useState(target), [whole, setWhole] = useState(false);
  const chosen = SPREAD_METHODS.find(item => item.code === method)!, spread = items && total !== null ? spreadExpense(total, items, method) : null;
  const missing = items ? spreadExpense(total ?? 0, items, method).missing : [], largest = spread?.parts[0]?.sum ?? 0;
  const parts = spread ? whole ? spread.parts : spread.parts.slice(0, SHOWN) : [], hidden = (spread?.parts.length ?? 0) - parts.length;
  return <EnteredForm action={action} className="spread-form">{place}
    <fieldset><legend>Как разделить между товарами</legend><div className="spread-ways">{SPREAD_METHODS.map(item => <label key={item.code}><input type="radio" name="method" value={item.code} checked={method === item.code} onChange={() => setMethod(item.code)}/><span>{item.label}</span></label>)}</div></fieldset>
    {missing.length > 0 ? <p className="warning-text" role="status">Не хватает {chosen.lack}: {missing.slice(0, 5).join(", ")}{missing.length > 5 && ` и ещё ${missing.length - 5}`}. Заполните карточку товара или выберите другой способ.</p>
      : currency !== target ? <p className="form-help">Что получит каждый товар, видно только для обычной валюты себестоимости.</p>
      : parts.length > 0 && <><ul className="spread-parts" aria-label="Что получит каждый товар">{parts.map(part => <li key={part.sku}><span>{part.name}</span><b>{moneyText(part.sum, "KZT")}</b><i aria-hidden="true" style={{ width: `${largest > 0 ? part.sum / largest * 100 : 0}%` }}/></li>)}</ul>
        {hidden > 0 && <button type="button" className="text-button" onClick={() => setWhole(true)}>Показать ещё {hidden} {plural(hidden, "товар", "товара", "товаров")}</button>}</>}
    <div className="cost-act"><PendingSubmitButton className={quiet ? "secondary" : "primary"} pendingText={pendingText} disabled={missing.length > 0}>{button}</PendingSubmitButton></div>
    <details className="docs-collapse"><summary>Другая валюта себестоимости</summary><label className="spread-currency">Валюта<select name="target_currency_id" value={currency} onChange={event => setCurrency(event.target.value)}>{currencies.map(item => <option key={item.id} value={item.id}>{item.code}</option>)}</select></label></details>
  </EnteredForm>;
}
