import { randomUUID } from "node:crypto";
import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { BatchMargins, type BatchMarginsData } from "@/components/sales/batch-margins";
import { PriceCard, type PriceHistory } from "@/components/sales/price-card";
import { PriceGroups } from "@/components/sales/price-groups";
import { requirePageUser } from "@/lib/auth/access";
import { businessToday } from "@/lib/dates/business-day";
import { commonStart, groupOf, priceColumns, priceHref, type PriceLine, type PriceType } from "@/lib/sales/price-groups";
import { productsWithoutPrices, selectedPriceProduct, type CatalogProduct } from "@/lib/sales/price-list-products";
import { dayText } from "@/lib/ui/format";
import { selectAll } from "@/lib/supabase/select-all";
import { confirmPriceListImport, saveBrand, setPriceListPrice, setVatRate } from "./actions";

type PriceList = { date: string; types: PriceType[]; products: PriceLine[] };
type ImportRow = { price_type: string; price_type_name: string; product_id: string; sku: string; product: string; status: string; sheet_value: string | null; current_price: string | null; current_origin: string | null; last_import_price: string | null; source_row: number | null };
type ImportPreview = { ok: boolean; reason?: string; problems?: Array<{ price_type: string; expected_key: string; expected_position: number; expected_field: string; found: { position?: number; field_ru?: string; visibility?: string } | null }>; valid_from?: string; counts?: Record<string, number>; rows?: ImportRow[]; stamp?: string };
type Brands = { brands: Array<{ id: string; name: string; products: number }>; unmatched: Array<{ text: string; products: number }> };
type VatHistory = Array<{ country: string; rate: string; valid_from: string; reason: string; created_at: string; author: string | null }>;

const statusNames: Record<string, string> = {
  new: "Новая цена", changed: "Цена изменилась", conflict: "Нужно решение", kept_manual: "Остаётся ручная цена",
  missing: "В листе пусто, цена остаётся", invalid: "В листе не число", unchanged: "Без изменений",
};
const markets: Record<string, string> = { KZ: "Казахстан", RU: "Россия", KG: "Кыргызстан" };
const money = (value: string | null | undefined) => value == null ? "—" : Number(value).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const day = (value: string) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty" }).format(new Date(value));
const dateTime = (value: string) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

// Sales price list by brand (owner decision 23.12.2026): a search, a brand opens by a press, a product opens its card
// on the right. The import from the calculator with explicit conflict decisions, the brands and VAT are behind «⋯» and
// open in the same panel (?tab=import|brands|vat, as before). Calculated prices, margins and costs of the calculator
// never appear here.
export default async function PriceListPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; success?: string; product?: string; date?: string; import_from?: string }> }) {
  const notices = await searchParams;
  const { profile, roles, supabase, permissions } = await requirePageUser(["pricing.list.manage", "prices.purchase.view", "inventory.view"] as const);
  // Cost and margin are requested only with purchase-price access; the database refuses everybody else anyway.
  const canSeeMargin = permissions["prices.purchase.view"] && permissions["inventory.view"];
  const canManage = permissions["pricing.list.manage"];
  const onDate = notices.date && /^\d{4}-\d{2}-\d{2}$/.test(notices.date) ? notices.date : null;
  const importFrom = notices.import_from && /^\d{4}-\d{2}-\d{2}$/.test(notices.import_from) ? notices.import_from : null;
  const product = notices.product && /^[0-9a-f-]{36}$/i.test(notices.product) ? notices.product : null;
  const panel = notices.tab === "brands" || notices.tab === "vat" || (notices.tab === "import" && canManage) ? notices.tab : null;

  const [{ data: list, error }, { data: brands }, { data: vat }, preview, history, catalog] = await Promise.all([
    supabase.rpc("price_list", { p_date: onDate }),
    supabase.rpc("brand_overview"),
    panel === "vat" ? supabase.rpc("vat_rate_history") : Promise.resolve({ data: null }),
    panel === "import" ? supabase.rpc("price_list_import_preview", { p_valid_from: importFrom }) : Promise.resolve({ data: null }),
    product ? supabase.rpc("price_list_history", { p_product_id: product }) : Promise.resolve({ data: null }),
    // Active products for a manual price of a product that has no price yet (the price list shows only priced ones).
    canManage ? selectAll((from, to) => supabase.from("products").select("id, internal_sku, name, brand").eq("status", "active").order("internal_sku").order("id").range(from, to)) : Promise.resolve({ data: [] }),
  ]);
  const { data: margins } = product && canSeeMargin ? await supabase.rpc("price_list_batch_margins", { p_product_id: product, p_date: onDate }) : { data: null };
  const priceList = list as PriceList | null;
  const brandData = brands as Brands | null;
  const importPreview = preview.data as ImportPreview | null;
  const types = priceList?.types ?? [];
  const rows = priceList?.products ?? [];
  const withoutPrices = productsWithoutPrices((catalog.data ?? []) as CatalogProduct[], rows);
  const selected = panel ? null : selectedPriceProduct(product, rows, withoutPrices);
  const conflicts = (importPreview?.rows ?? []).filter(row => row.status === "conflict");
  const unmatched = brandData?.unmatched.length ?? 0;
  const here = priceHref(onDate);
  const messages = <>{notices.error && <div className="login-error admin-message">{notices.error}</div>}{notices.success && <div className="login-success admin-message" role="status">{notices.success}</div>}</>;

  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="price-list"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Прайс</h1></div>
      {!error && <div className="topbar-actions todo-menus"><DocumentMenu label="⋯" name="Другие действия с прайсом" className="ghost todo-more">
        {canManage && <Link href="/sales/prices?tab=import" prefetch={false} scroll={false}>Загрузить из калькулятора<small>с предпросмотром</small></Link>}
        <Link href="/sales/prices?tab=brands" prefetch={false} scroll={false}>Бренды{unmatched > 0 && <small>не найдены в справочнике: {unmatched}</small>}</Link>
        <Link href="/sales/prices?tab=vat" prefetch={false} scroll={false}>Ставки НДС</Link>
        <form className="price-date" action="/sales/prices"><label>Цены на другую дату<input type="date" name="date" required defaultValue={onDate ?? ""}/></label><button type="submit">Показать</button></form>
      </DocumentMenu></div>}
    </header>
    {!selected && !panel && messages}
    {error && <div className="setup-notice">Прайс недоступен: нужны права «Клиентские заказы: просмотр» и «Товары: просмотр» или миграция <strong>202611170100_sales_price_list.sql</strong>.</div>}
    {!error && onDate && <p className="journal-found price-on-date"><span>Показаны цены на {dayText(onDate)}</span><Link className="text-button" href="/sales/prices" prefetch={false}>Вернуться к сегодняшним</Link></p>}
    {!error && product && !selected && !panel && <div className="setup-notice">У этого товара нет цен в прайсе. Проверьте, что товар действующий.</div>}
    {!error && <PriceGroups lines={rows} columns={priceColumns(types, rows)} common={commonStart(rows)} date={onDate}
      unpriced={withoutPrices.map(item => ({ id: item.id, sku: item.sku, name: item.name, brand: item.brand, brand_known: true, prices: {} }))}
      opened={groupOf(rows, product)} shown={`${panel ?? ""}|${selected?.id ?? ""}`}/>}
    {!error && !rows.length && <p className="todo-done">Цен пока нет. Администратор загружает их из калькулятора: «⋯», затем «Загрузить из калькулятора».</p>}

    {selected && <DocumentDrawer title={selected.name} subtitle={[`Артикул ${selected.sku}`, selected.brand].filter(Boolean).join(" · ")} closeHref={here}>
      {messages}
      <PriceCard productId={selected.id} types={types} prices={rows.find(row => row.id === selected.id)?.prices ?? {}} history={(history.data ?? []) as PriceHistory} today={businessToday()} action={canManage ? setPriceListPrice : undefined}/>
      {margins && <BatchMargins data={margins as BatchMarginsData} types={types}/>}
    </DocumentDrawer>}

    {panel === "import" && <DocumentDrawer title="Загрузить из калькулятора" subtitle="Google-таблица только читается" closeHref={here}>
      {messages}
      <section className="admin-section">
        <form className="inline-action" action="/sales/prices"><input type="hidden" name="tab" value="import"/><label>Цены действуют с<input type="date" name="import_from" defaultValue={importFrom ?? importPreview?.valid_from ?? ""}/></label><button className="ghost" type="submit">Обновить предпросмотр</button></form>
        <p className="form-help">Источник — последний снимок калькулятора, уже загруженный в Nexus. Google-таблица не меняется. Новые и изменившиеся цены добавляются с датой начала, прежние остаются в истории. Если цену поправили вручную, а в листе она снова изменилась, выберите, что оставить.</p>
        {importPreview && !importPreview.ok && <div className="login-error admin-message">
          <strong>Структура листа изменилась, загрузка остановлена.</strong>
          <ul>{(importPreview.problems ?? []).map(problem => <li key={problem.price_type}>«{problem.expected_field}» ожидалась в колонке {problem.expected_position}{problem.found ? `, сейчас: колонка ${problem.found.position ?? "?"} «${problem.found.field_ru ?? "?"}»${problem.found.visibility && problem.found.visibility !== "sales" ? `, видимость ${problem.found.visibility}` : ""}` : ", сейчас не найдена"}</li>)}</ul>
          <p>Проверьте лист и обновите загрузку калькулятора. Цены не менялись.</p>
        </div>}
        {importPreview?.ok && <form action={confirmPriceListImport}>
          <input type="hidden" name="request_id" value={randomUUID()}/><input type="hidden" name="stamp" value={importPreview.stamp}/><input type="hidden" name="valid_from" value={importPreview.valid_from}/>
          <div className="load-summary-grid">{Object.entries(importPreview.counts ?? {}).map(([status, count]) => <article className="summary-card" key={status}><p>{statusNames[status] ?? status}</p><strong>{count}</strong></article>)}</div>
          <div className="import-table-wrap"><table className="import-table">
            <thead><tr><th>Товар</th><th>Вид цены</th><th>Что произошло</th><th>В листе</th><th>Сейчас в Nexus</th><th>Решение</th></tr></thead>
            <tbody>{(importPreview.rows ?? []).map(row => { const key = `${row.price_type}:${row.product_id}`; return <tr key={key} className={row.status === "invalid" || row.status === "conflict" ? "has-error" : ""}>
              <td>{row.sku}<br/><small>{row.product}{row.source_row ? ` · строка ${row.source_row}` : ""}</small></td>
              <td>{row.price_type_name}</td><td>{statusNames[row.status] ?? row.status}</td>
              <td>{row.status === "invalid" ? "не число" : money(row.sheet_value)}</td>
              <td>{money(row.current_price)}{row.current_origin === "manual" && " (исправлено вручную)"}</td>
              <td>{row.status === "conflict"
                ? <><label className="check-label"><input type="radio" name={`decision:${key}`} value="keep_manual" required/> оставить ручную</label><label className="check-label"><input type="radio" name={`decision:${key}`} value="take_sheet"/> взять из листа</label></>
                : row.status === "new" || row.status === "changed" ? "будет загружена" : "не меняется"}</td>
            </tr>; })}</tbody>
          </table></div>
          {!(importPreview.rows ?? []).length && <p className="empty-state">Все цены совпадают с листом. Загружать нечего.</p>}
          <div className="import-confirm"><PendingSubmitButton pendingText="Загружаем…" className="primary" type="submit" disabled={!(importPreview.counts?.new || importPreview.counts?.changed || conflicts.length)}>Загрузить цены</PendingSubmitButton><span>{conflicts.length ? `Решений нужно: ${conflicts.length}` : "Конфликтов нет"}</span></div>
        </form>}
      </section>
    </DocumentDrawer>}
    {panel === "brands" && <DocumentDrawer title="Бренды" closeHref={here}>
      {messages}
      <section className="admin-section">
        <p className="form-help">Процент клиента задаётся по бренду из справочника. Бренд товара сравнивается с ним без учёта регистра и лишних пробелов. Карточки товаров не переписываются: расхождения показаны ниже, исправляются в карточке товара или добавлением бренда.</p>
        {canManage && <form action={saveBrand} className="inline-action"><label>Название бренда<input name="name" required maxLength={120}/></label><PendingSubmitButton pendingText="Добавляем…" className="secondary" type="submit">Добавить бренд</PendingSubmitButton></form>}
        <div className="reference-list">{(brandData?.brands ?? []).map(brand => <article className="reference-row" key={brand.id}><div><strong>{brand.name}</strong></div><span className="reference-meta">товаров: {brand.products}</span></article>)}</div>
        {!!brandData?.unmatched.length && <><h3>Не найдены в справочнике</h3><div className="reference-list">{brandData.unmatched.map(item => <article className="reference-row" key={item.text}><div><strong>{item.text || "Бренд не указан"}</strong><small>Цена клиенту — по прайсу, без процента клиента по бренду</small></div><span className="reference-meta">товаров: {item.products}</span>{canManage && item.text && <form action={saveBrand}><input type="hidden" name="name" value={item.text}/><PendingSubmitButton pendingText="…" className="ghost compact" type="submit">Добавить</PendingSubmitButton></form>}</article>)}</div></>}
      </section>
    </DocumentDrawer>}
    {panel === "vat" && <DocumentDrawer title="Ставки НДС" closeHref={here}>
      {messages}
      <section className="admin-section">
        <p className="form-help">Ставка хранится с датой начала действия и используется в расчётах выручки без НДС. Значение вводит администратор по действующему законодательству; Nexus его не подставляет.</p>
        {canManage && <form action={setVatRate} className="reference-form">
          <label>Страна<select name="country" defaultValue="KZ">{Object.entries(markets).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
          <label>Ставка, %<input name="rate_percent" inputMode="decimal" required/></label>
          <label>Действует с<input type="date" name="valid_from" required/></label>
          <label className="wide-field">Основание<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: Налоговый кодекс РК"/></label>
          <PendingSubmitButton pendingText="Сохраняем…" className="primary" type="submit">Сохранить ставку</PendingSubmitButton>
        </form>}
        <table className="import-table"><thead><tr><th>Страна</th><th>Ставка</th><th>Действует с</th><th>Основание</th><th>Кто и когда</th></tr></thead>
          <tbody>{((vat as VatHistory | null) ?? []).map((row, index) => <tr key={index}><td>{markets[row.country] ?? row.country}</td><td>{(Number(row.rate) * 100).toLocaleString("ru-RU")} %</td><td>{day(row.valid_from)}</td><td>{row.reason}</td><td>{row.author ?? "—"}<br/><small>{dateTime(row.created_at)}</small></td></tr>)}</tbody></table>
        {!(vat as VatHistory | null)?.length && <p className="empty-state">Ставка НДС ещё не задана.</p>}
      </section>
    </DocumentDrawer>}
  </section></main>;
}
