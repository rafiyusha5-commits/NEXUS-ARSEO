import { saveSupplierOrderSettings } from "@/app/replenishment/order/actions";
import type { OrderProduct, OrderSettings } from "@/lib/replenishment/supplier-order";

// The settings of a supplier's order: open while they are not saved, folded once they are. Only an employee with
// «Планы закупок: создание» sees the form.
export function SupplierOrderSettingsForm({ supplierId, settings, saved, products }: { supplierId: string; settings: OrderSettings; saved: boolean; products: OrderProduct[] }) {
  const numberField = (name: keyof OrderSettings, label: string, min: number, max: number, step = 1) =>
    <label>{label}<input name={name} type="number" required min={min} max={max} step={step} inputMode="decimal" defaultValue={String(settings[name])}/></label>;
  const form = <form className="catalog-filters" action={saveSupplierOrderSettings}>
    <input type="hidden" name="supplier" value={supplierId}/>
    {numberField("productionDays", "Подготовка у производителя, дней", 0, 365)}
    {numberField("transitDays", "Доставка и таможня до Актобе, дней", 0, 365)}
    {numberField("distributionDays", "Из Актобе на склады, дней", 0, 365)}
    {numberField("coverDays", "Заказ обычно на, дней продаж", 1, 365)}
    {numberField("serviceZ", "Страховой запас, коэффициент", 0, 3, 0.05)}
    {numberField("minShelfPct", "Не продаётся при ОСГ ниже, %", 0, 100)}
    <label>Кратность по умолчанию<select name="defaultUnit" defaultValue={settings.defaultUnit}><option value="box">Короб</option><option value="pallet">Паллета</option></select></label>
    <details className="catalog-search"><summary>Кратность по товарам ({products.length})</summary>
      {products.map(p => <label key={p.product_id}>{p.sku} {p.name}
        <select name={`unit:${p.product_id}`} defaultValue={settings.units[p.product_id] ?? settings.defaultUnit}>
          <option value="box">Короб{p.box_pieces ? ` · ${Number(p.box_pieces).toLocaleString("ru-RU")} шт.` : " · не задан"}</option>
          <option value="pallet">Паллета{p.pallet_pieces ? ` · ${Number(p.pallet_pieces).toLocaleString("ru-RU")} шт.` : " · не задана"}</option>
        </select></label>)}
    </details>
    <label className="catalog-search">Основание<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: сроки по договору 2027 года"/></label>
    <button className="primary" type="submit">Сохранить настройки</button>
    <p className="form-help">Страховой запас: 0 — без запаса; 1,65 — нехватки примерно в 1 периоде из 20. ОСГ — остаточный срок годности: партия, у которой он опустится ниже, считается непродаваемой.</p>
  </form>;
  return saved ? <details><summary>Изменить настройки поставщика</summary>{form}</details> : form;
}
