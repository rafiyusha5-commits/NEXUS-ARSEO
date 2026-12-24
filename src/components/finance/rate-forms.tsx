import type { ReactNode } from "react";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";

type Action = (data: FormData) => void | Promise<void>;

/** Entering rates, folded: past months from the National Bank, and a rate by hand — a bank's for a payment. */
export function RateForms({ place, currencies, tenge, foreign, today, period, opened, known, load, add }: {
  /** Where the answer comes back to (at_* fields). */ place: ReactNode; currencies: readonly { id: string; code: string }[]; tenge: string; /** The currency on the screen. */ foreign: string;
  today: string; /** The days offered for loading. */ period: { from: string; to: string }; /** The daily load has stopped: loading is what the employee came for. */ opened: boolean; /** How many rates there are: one more empties the form, a refusal does not. */ known: number; load: Action; add: Action;
}) {
  const options = currencies.map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>);
  return <>
    <details className="docs-collapse" open={opened}><summary>Загрузить курсы Нацбанка</summary><p className="form-help">Новые курсы приходят сами каждое утро, если расписание включено. Здесь можно загрузить любые прошлые дни, до 31 дня за раз. Уже внесённые курсы загрузка не меняет.</p>
      <form action={load} className="doc-form">{place}<label>С даты<input name="from" type="date" required max={today} defaultValue={period.from}/></label><label>По дату<input name="to" type="date" required max={today} defaultValue={period.to}/></label>
        <PendingSubmitButton pendingText="Загружаем…" className="secondary compact">Загрузить курсы</PendingSubmitButton></form></details>
    <details className="docs-collapse"><summary>Внести курс вручную</summary><p className="form-help">Например, курс банка, по которому купили валюту. В расчёте расходов он заменит курс Нацбанка за этот день. Прайс считается только по курсу Нацбанка.</p>
      <EnteredForm key={known} action={add} className="doc-form">{place}<label>Из валюты<select name="base_currency_id" required defaultValue={currencies.find(currency => currency.code === foreign)?.id ?? ""}><option value="" disabled>Выберите</option>{options}</select></label>
        <label>В валюту<select name="quote_currency_id" required defaultValue={tenge}><option value="" disabled>Выберите</option>{options}</select></label>
        <label>Курс за единицу<input name="rate" type="number" min="0.000001" step="0.000001" required/></label><label>Дата<input name="rate_date" type="date" required max={today} defaultValue={today}/></label>
        <label>Чей курс<select name="source" defaultValue="bank"><option value="bank">Банк</option><option value="official">Нацбанк</option></select></label><label>Название банка<input name="source_name"/></label>
        <PendingSubmitButton pendingText="Сохраняем…" className="secondary compact">Сохранить курс</PendingSubmitButton></EnteredForm></details>
  </>;
}
