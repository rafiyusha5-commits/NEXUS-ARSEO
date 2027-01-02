// Read-only reports of Nexus for the assistant (2026-11-21): the same database functions the screens use — price
// list, customer conditions and margins, payables, payment calendar, receivables, profitability, trade spend and promotion
// results (07.12.2026), document check, daily summary, shelf life risks. Each function checks the employee's permissions itself; the report list, function names and argument
// names are fixed here and never come from the model. The result is flattened into rows of label–value text.
import { COVER_WEEKS, parseAssortmentParams } from "../analytics/assortment.ts";
import { businessToday } from "../dates/business-day.ts";
import { parseShortageParams } from "../sales/order-shortage.ts";
import { maskOutgoing, maskReportText } from "./masking.ts";
import { HISTORY_WEEKS, abcReport, idleReport, rhythmReport, shortagesReport, stockCoverProductReport, stockCoverReport, supplierOrderReport } from "./report-shapes.ts";
import { shipmentGoodsReport } from "./shipment-goods.ts";
import { recordDateText } from "./time.ts";
import type { AgentDataSource, AgentTool, ParamSchema, ShipmentRow, ToolField, ToolRow } from "./types.ts";

type Params = Record<string, string | number>;
export type ReportDefinition = {
  key: string;
  title: string;
  rpc: string;
  permissions: string[];
  anyPermissions: string[];
  /** Function arguments from the tool parameters; null when a required parameter is missing. */
  args: (params: Params) => Record<string, string | number | null> | null;
  needs: string;
  /** Rows nested in rows (the products of a promotion, the lines of a chain's report) are shown as rows too. */
  nested?: boolean;
  /** What the screen makes of the function's answer: the same calculation, in the words of the screen. */
  shape?: (value: unknown, params: Params) => unknown;
  /** A report made of several reads: it takes the place of the function call, and the query has chosen its rows already. */
  read?: (data: AgentDataSource, params: Params, signal: AbortSignal) => Promise<unknown>;
};

const id = (params: Params, name: string) => typeof params[name] === "string" ? String(params[name]) : null;
const date = (params: Params, name: string) => typeof params[name] === "string" ? String(params[name]) : null;
// The screens «Ассортимент» and «Недопоставки» show the last 90 days when no period is chosen; the assistant too.
const abcPeriod = (params: Params) => { const { from, to } = parseAssortmentParams({ from: date(params, "date") ?? undefined, to: date(params, "date_to") ?? undefined }, businessToday()); return { p_from: from, p_to: to }; };
const shortagePeriod = (params: Params) => { const { from, to } = parseShortageParams({ from: date(params, "date") ?? undefined, to: date(params, "date_to") ?? undefined }, businessToday()); return { p_from: from, p_to: to }; };
/** Days without sales as the weeks the database takes (2 to 104); 8 weeks on the screen. */
const idleWeeks = (params: Params) => typeof params.days === "number" ? Math.min(104, Math.max(2, Math.ceil(params.days / 7))) : 8;
const shipmentQuery = (params: Params) => typeof params.query === "string" && params.query.trim() ? params.query.trim() : null;
const COVER_RIGHTS = ["purchase_plans.detail", "products.view", "inventory.view", "sales.view", "shipments.view"];
const required = (values: Record<string, string | number | null>, keys: string[]) => keys.every(key => values[key] !== null) ? values : null;

export const REPORTS: readonly ReportDefinition[] = [
  { key: "price_list", title: "Прайс: действующие цены по видам цен", rpc: "price_list", permissions: ["sales.view", "products.view"], anyPermissions: [],
    args: p => ({ p_date: date(p, "date") }), needs: "date — на дату (по умолчанию сегодня); query — артикул, название или бренд" },
  { key: "price_history", title: "История цен товара в прайсе", rpc: "price_list_history", permissions: ["sales.view", "products.view"], anyPermissions: [],
    args: p => required({ p_product_id: id(p, "product_id") }, ["p_product_id"]), needs: "product_id" },
  { key: "brands", title: "Бренды прайса и товары с брендом вне справочника", rpc: "brand_overview", permissions: ["sales.view", "products.view"], anyPermissions: [],
    args: () => ({}), needs: "—" },
  { key: "vat_rates", title: "Ставки НДС по странам", rpc: "vat_rate_history", permissions: ["sales.view", "products.view"], anyPermissions: [],
    args: () => ({}), needs: "—" },
  { key: "batch_margins", title: "Маржа партий товара по видам цен", rpc: "price_list_batch_margins", permissions: ["prices.purchase.view", "inventory.view"], anyPermissions: [],
    args: p => required({ p_product_id: id(p, "product_id"), p_date: date(p, "date") }, ["p_product_id"]), needs: "product_id; date" },
  { key: "customer_prices", title: "Условия цен клиента: вид цены, проценты по брендам, фиксированные цены", rpc: "customer_price_conditions", permissions: ["customers.view", "pricing.customer_terms.manage"], anyPermissions: [],
    args: p => required({ p_customer_id: id(p, "customer_id") }, ["p_customer_id"]), needs: "customer_id" },
  { key: "customer_margins", title: "Маржа клиента по товарам и партиям и его порог", rpc: "customer_margin_overview", permissions: ["customers.view", "pricing.customer_terms.manage", "prices.purchase.view", "inventory.view"], anyPermissions: [],
    args: p => required({ p_customer_id: id(p, "customer_id"), p_date: date(p, "date") }, ["p_customer_id"]), needs: "customer_id; date" },
  { key: "payables", title: "Кредиторская задолженность по получателям", rpc: "payables_summary", permissions: ["finance.view"], anyPermissions: [],
    args: () => ({}), needs: "query — получатель" },
  { key: "payables_payee", title: "Кредиторка получателя: расходы, оплаты, авансы, переплаты", rpc: "payables_payee", permissions: ["finance.view"], anyPermissions: [],
    args: p => required({ p_payee_id: id(p, "counterparty_id") }, ["p_payee_id"]), needs: "counterparty_id — получатель" },
  { key: "cash_calendar", title: "Платёжный календарь: остаток, поступления и выплаты по неделям, кассовый разрыв", rpc: "cash_calendar", permissions: ["finance.view"], anyPermissions: [],
    args: () => ({ p_step: "week", p_periods: 13 }), needs: "query — валюта" },
  { key: "receivables", title: "Дебиторская задолженность клиентов", rpc: "customer_receivables", permissions: ["receivables.view"], anyPermissions: [],
    args: () => ({}), needs: "query — клиент" },
  { key: "customer_statement", title: "Выписка клиента: отгрузки, оплаты, сальдо", rpc: "customer_statement", permissions: ["receivables.view"], anyPermissions: [],
    args: p => required({ p_customer_id: id(p, "customer_id") }, ["p_customer_id"]), needs: "customer_id" },
  { key: "credit_check", title: "Кредитная проверка заказа: лимит, просрочка, отсрочка", rpc: "customer_credit_check", permissions: ["sales.view"], anyPermissions: [],
    args: p => required({ p_sale_id: id(p, "sale_id") }, ["p_sale_id"]), needs: "sale_id" },
  { key: "profitability", title: "Прибыльность по поставкам, товарам или клиентам", rpc: "profitability_report", permissions: ["prices.purchase.view", "reports.view"], anyPermissions: [],
    args: p => required({ p_group: typeof p.group === "string" ? p.group : null, p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_group", "p_from", "p_to"]), needs: "group (shipment, product, customer); date и date_to — период" },
  { key: "profitability_lines", title: "Прибыльность: строки отгрузок за период", rpc: "profitability_lines", permissions: ["prices.purchase.view", "reports.view"], anyPermissions: [],
    args: p => required({ p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_from", "p_to"]), needs: "date и date_to — период; query — товар, клиент или поставка" },
  { key: "trade_profit", title: "Прибыль клиентов после торговых затрат: ретро-бонус, плата за данные, маркетинг, акционные бонусы, маржа до и после",
    rpc: "customer_trade_profitability", permissions: ["trade_spend.view", "reports.view", "prices.purchase.view"], anyPermissions: [],
    args: p => required({ p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_from", "p_to"]), needs: "date и date_to — период; query — клиент" },
  { key: "trade_accruals", title: "Начисления ретро-бонусов и платы за данные по месяцам и кварталам: оборот, начислено, выставлено сетью, оплачено, разница",
    rpc: "trade_accruals", permissions: ["trade_spend.view"], anyPermissions: [],
    args: p => required({ p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_from", "p_to"]), needs: "date и date_to — период; query — клиент" },
  { key: "promo_results", title: "Итоги промо: обычные отгрузки за 8 недель до акции, прирост, затраты акции, окупаемость, расшифровки",
    rpc: "promo_results", permissions: ["trade_spend.view"], anyPermissions: [],
    args: p => required({ p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_from", "p_to"]), needs: "date и date_to — период, в который шла акция; query — промо или клиент",
    nested: true },
  { key: "promo_claims", title: "Расшифровки сети по промо: заявлено, должно быть по скидке, отгружено сети, расхождения",
    rpc: "promo_claims_of", permissions: ["trade_spend.view"], anyPermissions: [],
    args: p => required({ p_program_id: id(p, "program_id") }, ["p_program_id"]), needs: "program_id — промо (из promo_results или search_system programs)",
    nested: true },
  { key: "trade_acts", title: "Акты сетей (АВР), загруженные из PDF: строки, найденные сети и промо, что ещё не разнесено в выплаты",
    rpc: "trade_acts_open", permissions: ["trade_spend.view"], anyPermissions: [],
    args: () => ({}), needs: "query — сеть или номер акта", nested: true },
  { key: "document_check", title: "Сверка документов поставки: замечания по машинам и документам", rpc: "shipment_document_check", permissions: ["documents.view", "shipments.view"], anyPermissions: [],
    args: p => required({ p_shipment_id: id(p, "shipment_id") }, ["p_shipment_id"]), needs: "shipment_id" },
  { key: "daily_summary", title: "Сводка дня: поставки, заказы, склад, задачи", rpc: "operational_summary", permissions: [], anyPermissions: ["shipments.view", "sales.view", "inventory.view", "tasks.view", "reports.view"],
    args: () => ({}), needs: "—" },
  { key: "losses", title: "Потери товара за период: списания, недостачи, списанные возвраты", rpc: "loss_report", permissions: ["reports.view", "inventory.view"], anyPermissions: [],
    args: p => required({ p_group: typeof p.group === "string" ? p.group : null, p_from: date(p, "date"), p_to: date(p, "date_to") }, ["p_group", "p_from", "p_to"]),
    needs: "group (reason, product, brand, warehouse, shipment, month); date и date_to — период" },
  { key: "loss_risk", title: "Товар под риском по сроку годности в деньгах", rpc: "loss_risk", permissions: ["reports.view", "inventory.view"], anyPermissions: [],
    args: p => ({ p_group: typeof p.group === "string" ? p.group : "bucket" }), needs: "group (bucket, warehouse, brand, supplier), по умолчанию bucket" },
  { key: "inventory_counts", title: "Инвентаризации: журнал пересчётов и их статусы", rpc: "inventory_count_list", permissions: [],
    anyPermissions: ["inventory.view", "inventory.count.manage", "inventory.count.record", "inventory.count.approve"],
    args: () => ({ p_limit: 100 }), needs: "query — номер или склад" },
  { key: "executive_dashboard", title: "Дашборд руководителя: что требует внимания (выручка, долги, оплаты, разрыв, сроки, поставки, решения)",
    rpc: "executive_dashboard", permissions: ["dashboard.executive.view"], anyPermissions: [],
    args: p => ({ p_month: date(p, "date") }), needs: "date — любой день месяца (по умолчанию текущий)" },
  { key: "shelf_life_risks", title: "Сроки годности под риском", rpc: "shelf_life_risks", permissions: ["inventory.view", "products.view"], anyPermissions: [],
    args: p => ({ p_horizon_days: typeof p.days === "number" ? p.days : 30 }), needs: "days — горизонт в днях (по умолчанию 30)" },
  // The newer screens (01.01.2027): the answer goes through the calculation of the screen (report-shapes.ts).
  { key: "stock_cover", title: "Хватит ли товара: что закончилось и закончится, на сколько дней хватит, по складам", rpc: "stock_cover", permissions: COVER_RIGHTS, anyPermissions: [],
    args: () => ({ p_weeks: HISTORY_WEEKS }), needs: "без query — только то, что требует внимания; query — артикул, товар, бренд, поставщик или склад, тогда все состояния; days — что считать «скоро» (по умолчанию 56)",
    shape: stockCoverReport },
  { key: "stock_cover_product", title: "Хватит ли одного товара: склады, что едет, открытые заказы, партии, продажи по неделям", rpc: "stock_cover_product", permissions: COVER_RIGHTS, anyPermissions: [],
    args: p => required({ p_product_id: id(p, "product_id"), p_weeks: HISTORY_WEEKS }, ["p_product_id"]), needs: "product_id; days — что считать «скоро» (по умолчанию 56)", shape: stockCoverProductReport },
  { key: "supplier_order", title: "Заказ поставщику: сколько коробов или паллет заказать каждого товара и почему", rpc: "supplier_order", permissions: COVER_RIGHTS, anyPermissions: [],
    args: p => ({ p_supplier_id: id(p, "counterparty_id"), p_weeks: HISTORY_WEEKS }), needs: "counterparty_id — поставщик (без него — список поставщиков); days — на сколько дней продаж заказать; query — товар", shape: supplierOrderReport },
  { key: "lapsed_customers", title: "Клиенты, которые перестали заказывать или задерживаются против своего ритма", rpc: "customer_order_rhythm", permissions: ["sales.view", "customers.view"], anyPermissions: [],
    args: () => ({}), needs: "без query — только перестали и задерживаются; query — клиент, тогда любое состояние", shape: rhythmReport },
  { key: "abc_revenue", title: "ABC-анализ товаров по выручке", rpc: "assortment_abc", permissions: ["reports.view", "sales.view"], anyPermissions: [],
    args: p => ({ ...abcPeriod(p), p_basis: "revenue" }), needs: "date и date_to — период (по умолчанию 90 дней); query — товар или бренд", shape: abcReport },
  { key: "abc_profit", title: "ABC-анализ товаров по валовой прибыли", rpc: "assortment_abc", permissions: ["reports.view", "sales.view", "prices.purchase.view"], anyPermissions: [],
    args: p => ({ ...abcPeriod(p), p_basis: "profit" }), needs: "date и date_to — период (по умолчанию 90 дней); query — товар или бренд", shape: abcReport },
  { key: "idle_stock", title: "Товар, который лежит без продаж, и лишний запас", rpc: "idle_stock", permissions: ["reports.view", "inventory.view"], anyPermissions: [],
    args: p => ({ p_weeks: idleWeeks(p), p_cover_weeks: COVER_WEEKS }), needs: "days — сколько дней без продаж (по умолчанию 56); query — товар или бренд", shape: idleReport },
  { key: "order_shortages", title: "Недопоставки: что и сколько не довезли покупателям и что стало с остатком", rpc: "order_shortage_report", permissions: ["sales.view"], anyPermissions: [],
    args: p => shortagePeriod(p), needs: "date и date_to — период (по умолчанию 90 дней); group (customer, product) — итоги; query — покупатель, товар или заказ", shape: shortagesReport },
  { key: "shipment_goods", title: "Сумма закупки по заказу поставщику, по машине и по всей поставке (по строкам товара)", rpc: "my_shipment_item_purchase_prices", permissions: ["shipments.view", "prices.purchase.view"], anyPermissions: [],
    args: p => id(p, "shipment_id") || shipmentQuery(p) ? {} : null, needs: "query — код заказа вида AB-12 или номер поставки; либо shipment_id. Без предварительного поиска",
    read: async (data, p, signal) => data.readShipmentGoods ? shipmentGoodsReport(await data.readShipmentGoods(id(p, "shipment_id") ? { shipmentId: String(p.shipment_id) } : { query: shipmentQuery(p)! }, signal), shipmentQuery(p)) : {} },
];
export const REPORT_BY_KEY: ReadonlyMap<string, ReportDefinition> = new Map(REPORTS.map(report => [report.key, report]));
export const REPORT_RPCS: ReadonlySet<string> = new Set(REPORTS.map(report => report.rpc));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET_KEY = /password|token|secret|passport|driver_document|iin|storage_path|checksum|sha256|account/i;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
// An amount or quantity as the database writes it into a report (numeric::text: «1250000.00», «40.000», «-200000.00»).
// It is shown as the number it is (07.12.2026): as text, the masking of long digit runs hid every amount from 10 000 up.
// A whole number in a string (a BIN, IIN, phone or account) has no fractional part and stays masked.
const DECIMAL_TEXT = /^-?\d{1,13}\.\d{1,3}$/;
// From 100 million up a number is written in millions («166,97 млн»): nine digits in a row are hidden as a possible
// identifier on the way to the model (masking.ts), so the full figure would not reach the answer; the screen has it.
const number = (value: number) => Math.abs(value) >= 100_000_000
  ? `${new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 1_000_000)} млн`
  : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 6 }).format(value);

function text(value: unknown, depth = 0): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? number(value) : null;
  if (typeof value === "boolean") return value ? "да" : "нет";
  if (typeof value === "string" && DECIMAL_TEXT.test(value)) return number(Number(value));
  if (typeof value === "string") return UUID.test(value) ? null : recordDateText(value) ?? maskReportText(value, 300);
  if (Array.isArray(value)) {
    if (value.every(item => !record(item) && !Array.isArray(item))) return maskReportText(value.map(item => text(item, depth + 1)).filter(Boolean).join(", "), 300) || null;
    return depth < 1 ? `${value.length} записей` : null;
  }
  if (record(value)) {
    if (typeof value.ru === "string") return maskReportText(value.ru, 300);
    if (depth >= 2) return null;
    const parts = Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, item]) => {
      const shown = text(item, depth + 1); return shown === null ? null : `${key}: ${shown}`;
    }).filter(Boolean);
    return parts.length ? parts.join("; ") : null;
  }
  return null;
}

type Flat = { part: string; fields: [string, unknown][]; references: Record<string, string> };

// What a nested row belongs to: the first naming field of its parent (07.12.2026: the products of a promotion, the lines
// of a chain's report). The parent's own identifiers are not repeated.
const NAMING_FIELDS = ["name", "title", "document_number", "act_number", "customer", "product", "payee", "number"];
const nameOf = (item: Record<string, unknown>) => {
  for (const key of NAMING_FIELDS) if (typeof item[key] === "string" && item[key] && !UUID.test(item[key] as string)) return item[key] as string;
  return null;
};

/**
 * Arrays of objects become rows; the scalar fields of the top object become a summary row. With `nested`, arrays of
 * objects inside a row (the products of a promotion, the lines of a chain's report) become rows right after it, marked
 * with what they belong to; one level of such nesting. Reports that already give a flat copy (the payment calendar) keep
 * one row per item.
 */
export function flattenReport(value: unknown, nested = false): Flat[] {
  const rows: Flat[] = [];
  const rowOf = (part: string, item: Record<string, unknown>, parent: string | null = null): Flat => {
    const references: Record<string, string> = {};
    const fields: [string, unknown][] = parent ? [["входит в", parent]] : [];
    for (const [key, item2] of Object.entries(item)) {
      if (SECRET_KEY.test(key)) continue;
      if (typeof item2 === "string" && UUID.test(item2)) { if (key === "id" || key.endsWith("_id")) references[key] = item2; continue; }
      fields.push([key, item2]);
    }
    return { part, fields, references };
  };
  const walk = (node: unknown, part: string, depth: number) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        if (!record(item)) continue;
        rows.push(rowOf(part, item));
        if (!nested || depth >= 2) continue;
        for (const [key, child] of Object.entries(item)) {
          if (SECRET_KEY.test(key) || !Array.isArray(child)) continue;
          for (const grandchild of child) if (record(grandchild)) rows.push(rowOf(`${part}.${key}`, grandchild, nameOf(item)));
        }
      }
      return;
    }
    if (!record(node)) return;
    const scalars: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(node)) {
      if (Array.isArray(item) && item.some(record) && depth < 2) walk(item, part ? `${part}.${key}` : key, depth + 1);
      else if (record(item) && Object.values(item).some(child => Array.isArray(child) && child.some(record)) && depth < 2) walk(item, part ? `${part}.${key}` : key, depth + 1);
      else scalars[key] = item;
    }
    if (Object.keys(scalars).length) rows.unshift(rowOf(part || "итог", scalars));
  };
  walk(value, "", 0);
  return rows;
}

function details(row: Flat): string {
  const lines = row.fields.map(([key, value]) => { const shown = text(value); return shown === null ? null : `${key}: ${shown}`; }).filter(Boolean);
  return maskOutgoing(lines.join("\n")) || "Значения не заполнены.";
}

const FIELDS: ToolField[] = [{ key: "report_part", label: "Часть отчёта", kind: "text" }, { key: "record_details", label: "Данные Nexus", kind: "text" }];
const params: Record<string, ParamSchema> = {
  report: { type: "enum", values: REPORTS.map(report => report.key), description: "Отчёт Nexus; выбирай только доступный" },
  product_id: { type: "uuid", optional: true, description: "Товар (из поиска search_system products)" },
  customer_id: { type: "uuid", optional: true, description: "Клиент (counterparties)" },
  counterparty_id: { type: "uuid", optional: true, description: "Получатель платежей для payables_payee; поставщик для supplier_order" },
  program_id: { type: "uuid", optional: true, description: "Промо для promo_claims (из promo_results или search_system programs)" },
  sale_id: { type: "uuid", optional: true, description: "Заказ покупателя" },
  shipment_id: { type: "uuid", optional: true, description: "Поставка" },
  group: { type: "enum", values: ["shipment", "product", "customer", "reason", "brand", "warehouse", "month", "bucket", "supplier"], optional: true,
    description: "Разрез отчёта: прибыльность — shipment, product, customer; потери — reason, product, brand, warehouse, shipment, month; недопоставки — customer, product; товар под риском — bucket, warehouse, brand, supplier" },
  date: { type: "date", optional: true, description: "Дата или начало периода YYYY-MM-DD" },
  date_to: { type: "date", optional: true, description: "Конец периода включительно YYYY-MM-DD" },
  days: { type: "integer", min: 1, max: 365, optional: true, description: "Дни: горизонт shelf_life_risks, stock_cover и stock_cover_product; на сколько дней продаж заказать в supplier_order; сколько дней без продаж в idle_stock" },
  query: { type: "string", maxLength: 60, pattern: /^[\p{L}\p{N} _.\-/№]+$/u, optional: true, description: "Отбор строк отчёта по тексту: артикул, название, клиент, получатель; для shipment_goods — код заказа или номер поставки" },
  offset: { type: "integer", min: 0, max: 10000, optional: true, description: "Начало страницы, по умолчанию 0" },
  limit: { type: "integer", min: 1, max: 20, optional: true, description: "Размер страницы, не больше 20" },
};

const getReport: AgentTool = {
  name: "get_report",
  description: `Готовые отчёты Nexus — те же, что на экранах, с правами сотрудника. ${REPORTS.map(report => `${report.key}: ${report.title} (${report.needs})`).join("; ")}. Нужные UUID сначала найди через search_system. Ничего не изменяет.`,
  permissions: [],
  scope: { param: "report", sections: REPORTS },
  params,
  fields: FIELDS,
  maxRows: 20,
  timeoutMs: 10000,
  async run(ctx, input) {
    const report = REPORT_BY_KEY.get(String(input.report));
    if (!report || !ctx.data.readReport) return { rows: [], total: 0, truncated: false, notes: ["Отчёт недоступен."] };
    const args = report.args(input);
    if (!args) return { rows: [], total: 0, truncated: false, notes: [`Для отчёта «${report.title}» нужно: ${report.needs}.`] };
    const value = report.read ? await report.read(ctx.data, input, ctx.signal) : await ctx.data.readReport(report.rpc, args, ctx.signal);
    const phrase = !report.read && typeof input.query === "string" ? input.query.trim().toLowerCase() : "", words = phrase.split(/\s+/);
    const rows = flattenReport(report.shape && record(value) ? report.shape(value, input) : value, report.nested).filter(row => row.fields.some(([, field]) => text(field) !== null))
      .map(row => ({ row, text: details(row) }));
    const has = (item: { text: string }, part: string) => item.text.toLowerCase().includes(part);
    // The query as it is; when no row has it, every word in any place of the row: «шоколад алматы».
    const whole = !phrase || rows.some(item => item.row.part !== "итог" && has(item, phrase));
    const all = rows.filter(item => item.row.part === "итог" || (whole ? has(item, phrase) : words.every(word => has(item, word))));
    const offset = Number(input.offset ?? 0), limit = Number(input.limit ?? 20);
    const shown: ToolRow[] = all.slice(offset, offset + limit).map(({ row, text: body }) => ({
      subject: `${report.title} · ${row.part}`.slice(0, 200),
      values: { report_part: row.part, record_details: body },
      references: row.references,
      ...(report.read && row.references.shipment_id ? { entity: { type: "shipment" as const, id: row.references.shipment_id } } : {}),
    }));
    return { rows: shown, total: all.length, truncated: all.length > offset + shown.length || offset > 0,
      notes: [`Источник: ${report.title}. Отчёт построен функцией Nexus с текущими правами сотрудника.`] };
  },
};

export const REPORT_TOOLS: readonly AgentTool[] = [getReport];
export type ReportRow = ShipmentRow;
