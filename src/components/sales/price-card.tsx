import { PendingSubmitButton } from "@/components/pending-submit-button";
import { BUSINESS_TIME_ZONE } from "@/lib/dates/business-day";
import { priceText, priceTypeTitle, type Price, type PriceType } from "@/lib/sales/price-groups";
import { currencySign, dayText } from "@/lib/ui/format";

export type PriceHistory = Array<{ price_type: string; price: string; valid_from: string; origin: string; reason: string | null; created_at: string; author: string | null; source_row: string | null }>;
const dateTime = (value: string) => new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short", timeZone: BUSINESS_TIME_ZONE }).format(new Date(value));

/** A product over the price list: every type of price with its own ✎, and the history beside them. */
export function PriceCard({ productId, types, prices, history, today, action }: {
  productId: string; types: readonly PriceType[]; prices: Readonly<Record<string, Price>>; history: PriceHistory; /** First day offered for a new price. */ today: string;
  /** setPriceListPrice; absent without the right to manage the price list. */ action?: (data: FormData) => Promise<void> | void;
}) {
  const names = new Map(types.map(type => [type.name, type]));
  return <div className="doc-two price-card">
    <section aria-label="Цена за штуку"><h3>Цена за штуку</h3>
      {types.map(type => {
        const price = prices[type.code], { label, note } = priceTypeTitle(type), sign = currencySign(type.currency);
        const value = <span><small>{label} · {note}</small><b>{price ? `${priceText(price.price)} ${sign}` : "нет цены"}</b>
          {price && <small>с {dayText(price.valid_from)}{price.origin === "manual" ? `, вручную: ${price.reason ?? "без причины"}` : ""}</small>}</span>;
        if (!action) return <div className="price-line" key={type.id}>{value}</div>;
        // A saved price remounts its line: the form closes and the next one starts from the new price.
        return <details className="price-line" name="price-line" key={`${type.id}|${price?.price}|${price?.valid_from}|${history.length}`}>
          <summary>{value}<span className="review-pen" title="Изменить цену"><span aria-hidden="true">✎</span><span className="sr-only">{price ? "Изменить" : "Поставить"} цену: {label}</span></span></summary>
          <form action={action} className="doc-form">
            <input type="hidden" name="request_id" value={crypto.randomUUID()}/><input type="hidden" name="product_id" value={productId}/><input type="hidden" name="price_type_id" value={type.id}/>
            <label>Новая цена, {sign}<input name="price" inputMode="decimal" required autoComplete="off"/></label>
            <label>Действует с<input name="valid_from" type="date" required defaultValue={today}/></label>
            <label className="doc-form-full">Почему меняем<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: согласовано с сетью"/></label>
            <PendingSubmitButton className="primary compact" pendingText="Сохраняем…">Сохранить цену</PendingSubmitButton>
          </form>
        </details>;
      })}
    </section>
    <section aria-label="История цен"><h3>История</h3>
      {history.length ? <ul className="price-history">{history.map((entry, index) => { const type = names.get(entry.price_type); return <li key={index}>
        <b>{type ? priceTypeTitle(type).label : entry.price_type}: {priceText(entry.price)}{type ? ` ${currencySign(type.currency)}` : ""}</b>
        <small>с {dayText(entry.valid_from)} · {entry.origin === "manual" ? `вручную: ${entry.reason ?? "без причины"}` : `калькулятор${entry.source_row ? `, строка ${entry.source_row}` : ""}`}</small>
        <small>{entry.author ?? "—"}, {dateTime(entry.created_at)}</small></li>; })}</ul>
        : <p className="form-help">Цен ещё не было. Первая появится в прайсе после сохранения.</p>}
    </section>
  </div>;
}
