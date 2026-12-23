import { PendingSubmitButton } from "@/components/pending-submit-button";
import { moneyText } from "@/lib/finance/expense-groups";
import { EXPENSE_STATUS_LABELS, describeGoodsRate, describePlanComparison, isPreliminaryCalculation, planComparison } from "@/lib/finance/expenses";
import { currencySign, dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
export type CostItem = { id: string; sku: string; name: string; quantity: number; costQuantity: number | null; costQuantityBasis: string | null; goods: number; expenses: number; unit: number;
  goods_rate: number | string | null; goods_rate_date: string | null; goods_rate_basis: string | null };
export type Calculation = { id: string; version: number; status: string; currency: string; calculatedAt: string; goods: number; expenses: number; total: number;
  planned: number | string | null; plannedWithoutRate: number | null; /** Expenses cancelled or reversed after it. */ withdrawn: number; items: CostItem[] };

const STATUS: Record<string, string> = { ...EXPENSE_STATUS_LABELS, approved: "Утверждён", superseded: "Заменён" };
const BASIS: Record<string, string> = { shipped: " по отгрузке поставщика", confirmed: " по подтверждённой закупке", ordered: " по заказу" };

/** The landed cost of a shipment: a new version in one press, the versions with their products below, the latest open. */
export function CostCard({ shipmentId, shipments, only, currencies, target, versions, may, calculate, approve }: {
  /** null — the shipment is chosen in the form. */ shipmentId: string | null; shipments: readonly { id: string; label: string }[]; only: string | null;
  currencies: readonly { id: string; code: string }[]; target: string; versions: readonly Calculation[]; may: { calculate: boolean; approve: boolean }; calculate: Action; approve: Action;
}) {
  const place = <>{shipmentId ? <input type="hidden" name="at_cost" value={shipmentId}/> : <input type="hidden" name="at_panel" value="cost"/>}{only && <input type="hidden" name="at_shipment" value={only}/>}</>;
  return <div className="doc-side cost-card">
    <p className="form-help">В себестоимость входят только фактические расходы. Товар, который не пришёл, в расчёт не входит. Утвердить можно версию, после которой не менялись расходы и количества поставки.</p>
    {may.calculate && <form action={calculate} className="doc-form">{place}
      {shipmentId ? <input type="hidden" name="shipment_id" value={shipmentId}/> : <label>Поставка<select name="shipment_id" required defaultValue=""><option value="" disabled>Выберите поставку</option>
        {shipments.map(shipment => <option key={shipment.id} value={shipment.id}>{shipment.label}</option>)}</select></label>}
      <label>Валюта результата<select name="target_currency_id" required defaultValue={target}>{currencies.map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>)}</select></label>
      <PendingSubmitButton className={versions.some(version => version.status === "draft") ? "secondary" : "primary"} pendingText="Считаем…">Рассчитать новую версию</PendingSubmitButton></form>}
    {shipmentId && !versions.length && <p className="form-help">Расчётов по этой поставке ещё нет.</p>}
    {versions.map((version, index) => {
      const plan = planComparison({ expenses_total: version.expenses, planned_expenses_total: version.planned, planned_expenses_without_rate: version.plannedWithoutRate });
      return <details className="cost-version" key={version.id} open={index === 0}>
        <summary><span><b>Версия {version.version}: {moneyText(version.total, version.currency)}</b><small>{STATUS[version.status] ?? version.status} · {dayText(version.calculatedAt)} · товар {moneyText(version.goods, version.currency)}, расходы {moneyText(version.expenses, version.currency)}</small></span></summary>
        {plan && <p className="form-help">{describePlanComparison(plan, currencySign(version.currency))}</p>}
        {version.withdrawn > 0 && <p className="form-help warning-text">После расчёта отменено или сторнировано расходов: {version.withdrawn}. Рассчитайте новую версию.</p>}
        {isPreliminaryCalculation(version.items) && <p className="form-help warning-text">Предварительный расчёт: часть товара ещё не загружена, её закупка пересчитана по курсу на дату расчёта.</p>}
        <ul>{version.items.map(item => { const rate = describeGoodsRate(item); return <li key={item.id}>
          <span><b>{item.name}</b><small>{item.sku} · {item.quantity.toLocaleString("ru-RU")} ед. по приёмке или карточке, расчёт на {(item.costQuantity ?? item.quantity).toLocaleString("ru-RU")} ед.{BASIS[item.costQuantityBasis ?? ""] ?? ""}</small>
            <small>закупка {moneyText(item.goods, version.currency)}{rate ? ` (${rate})` : ""} · расходы {moneyText(item.expenses, version.currency)}</small></span>
          <span className="cost-unit"><b>{item.unit.toLocaleString("ru-RU", { maximumFractionDigits: 4 })}{"\u00a0"}{currencySign(version.currency)}</b><small>за единицу</small></span></li>; })}</ul>
        {version.status === "draft" && may.approve && <form action={approve}><input type="hidden" name="p_calculation_id" value={version.id}/>{place}
          <PendingSubmitButton className="primary" pendingText="Утверждаем…">Утвердить себестоимость</PendingSubmitButton></form>}
      </details>; })}
  </div>;
}
