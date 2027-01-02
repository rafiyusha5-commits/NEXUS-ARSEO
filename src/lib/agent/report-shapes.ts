// What the newer screens show, for the assistant (01.01.2027): «Хватит ли товара», «Заказ поставщику», «Перестали
// заказывать», «Ассортимент», «Недопоставки». The database gives these screens raw numbers; the day a product runs out,
// the recommended order, the outcome of a shortage are calculated in src/lib. The assistant goes through the same
// functions, so it cannot name a number the screen does not show. Rows are in the words of the screens; amounts and
// quantities stay numbers (report-tools.ts writes them), identifiers stay under *_id and become references.
import { classSummary, day as dayText, idleReason, kindLabels, type AbcClass, type AbcReport, type IdleReport } from "../analytics/assortment.ts";
import { businessToday } from "../dates/business-day.ts";
import {
  batchStatuses, countStates, coverLines, coverText, day, inboundMark, perDay, project, saleStatuses, stateLabels as coverLabels, windowText,
  type CoverData, type CoverReport, type CoverState, type CoverWindow, type ProductCover, type Projection,
} from "../replenishment/stock-cover.ts";
import { byShortage, effectiveSettings, orderLines, orderTotals, trucksText, unitLabel, type SupplierList, type SupplierOrderReport } from "../replenishment/supplier-order.ts";
import { filterRows, rhythmReason, stateLabels as rhythmLabels, usualText, type RhythmReport } from "../sales/order-rhythm.ts";
import { groupShortages, outcome, outcomeLabels, quantityText, reasonLabels, type ShortageOutcome, type ShortageReport, type ShortageRow } from "../sales/order-shortage.ts";

type Params = Record<string, string | number>;
/** Average sales are taken over 8 weeks and «soon» is the next 8 weeks: what the screens open with. */
export const HISTORY_WEEKS = 8;
const SOON_DAYS = 56;

const rounded = (value: string | number | null | undefined, digits = 1) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(digits)) : null;
};
const some = (value: string | number | null | undefined, digits = 1) => rounded(value, digits) || null;
const lower = (value: string) => value.charAt(0).toLowerCase() + value.slice(1);
const asked = (params: Params) => typeof params.query === "string" && params.query.trim() !== "";
const soonDays = (params: Params) => typeof params.days === "number" ? params.days : SOON_DAYS;
const namesOf = (warehouses: { id: string; name: string }[]) => { const names = new Map(warehouses.map(w => [w.id, w.name])); return (id: string) => names.get(id) ?? "—"; };

const history = (w: CoverWindow) => ({
  "на дату": day(w.as_of),
  "основа расчёта": windowText(w),
  "история продаж": w.confirmed ? `полная с ${day(w.complete_from)}`
    : "не подтверждена: не указано, с какой даты все продажи в Nexus, средние продажи могут быть занижены",
});
const coverRow = (row: CoverData, p: Projection) => ({
  "состояние": coverLabels[p.state], "сколько хватит": coverText(p),
  "свободно, шт.": rounded(Number(row.on_hand) - Number(row.reserved)), "на складе, шт.": rounded(row.on_hand), "в резерве, шт.": some(row.reserved),
  "нельзя продать, шт.": some(row.unusable), "в пути, шт.": some(p.inbound), "ближайший приход": row.inbound[0] ? day(row.inbound[0].date) : null,
  "в пути без надёжной даты, шт.": some(Number(row.inbound_overdue) + Number(row.inbound_undated)), "не подтверждено поставщиком, шт.": some(row.unconfirmed),
  "продажи": perDay(p.daily), "открытые заказы, шт.": some(p.orders), "ближайший срок годности": row.nearest_expiry ? day(row.nearest_expiry) : null,
});

/** «Хватит ли товара»: what needs attention; with a query every state, the query itself is applied to the rows after. */
export function stockCoverReport(value: unknown, params: Params) {
  const report = value as CoverReport, days = soonDays(params), name = namesOf(report.warehouses);
  const lines = (show: "attention" | "all") => coverLines(report, { q: "", supplier: "", warehouse: "", show, weeks: HISTORY_WEEKS, horizon: HISTORY_WEEKS }, days);
  const counts = countStates(lines("all"));
  return {
    ...history(report), "скоро — это ближайшие, дней": days,
    ...Object.fromEntries((Object.keys(counts) as CoverState[]).map(state => [lower(coverLabels[state]), counts[state]])),
    "в списке": asked(params) ? "все состояния" : "только то, что требует внимания; остальное — по артикулу или названию",
    "товары": lines(asked(params) ? "all" : "attention").map(line => ({
      product_id: line.product_id, "артикул": line.sku, "товар": line.name, "бренд": line.brand, "поставщик": line.supplier, "склад": name(line.warehouse_id),
      ...coverRow(line, line.projection),
    })),
  };
}

/** The card of one product in «Хватит ли товара». */
export function stockCoverProductReport(value: unknown, params: Params) {
  const cover = value as ProductCover, { product } = cover, name = namesOf(cover.warehouses), days = soonDays(params);
  const weeks = new Map<string, number>();
  for (const x of cover.weekly) weeks.set(x.week, (weeks.get(x.week) ?? 0) + Number(x.quantity));
  return {
    product_id: product.product_id, "артикул": product.sku, "товар": product.name, "бренд": product.brand, "поставщик": product.supplier,
    "срок годности товара, дней": product.shelf_life_days, "в коробе, шт.": rounded(product.box_pieces), ...history(cover), "скоро — это ближайшие, дней": days,
    "склады": cover.rows.map(row => ({ "склад": name(row.warehouse_id), ...coverRow(row, project(row, cover, days)) })),
    "едет и заказано": cover.inbound.map(x => ({
      shipment_id: x.shipment_id, "поставка": x.shipment_number, "машина": x.vehicle, "склад": name(x.warehouse_id),
      "количество, шт.": rounded(x.quantity), "заказано, шт.": x.quantity == null ? rounded(x.ordered) : null,
      "прибытие": x.arrival ? day(x.arrival) : null, "отметка": inboundMark(x, cover.as_of),
    })),
    "открытые заказы": cover.orders.map(x => ({
      sale_id: x.sale_id, "заказ": x.sale_number, "покупатель": x.customer, "склад": name(x.warehouse_id), "состояние": saleStatuses[x.status] ?? x.status,
      "отгрузка": day(x.planned), "дата прошла": x.planned < cover.as_of || null, "количество, шт.": rounded(x.quantity), "в резерве, шт.": rounded(x.reserved),
    })),
    // Without the batch number: a long number is hidden on the way to the model. The expiry date and the quantity tell the batch.
    "партии": cover.batches.map(x => ({
      "склад": name(x.warehouse_id), "состояние": x.expired ? "Срок истёк" : batchStatuses[x.status] ?? x.status, "годен до": day(x.expiry),
      "на складе, шт.": rounded(x.on_hand), "в резерве, шт.": some(x.reserved), "ОСГ сегодня, %": rounded(x.shelf_pct),
    })),
    "продажи по неделям": [...weeks].sort(([a], [b]) => b.localeCompare(a)).map(([week, quantity]) => ({
      "неделя с": day(week), "продано, шт.": rounded(quantity), "данные неполные": !cover.complete_from || week < cover.complete_from || null,
    })),
  };
}

/** «Заказ поставщику»: the list of suppliers, or the recommended order of one. */
export function supplierOrderReport(value: unknown, params: Params) {
  if ("suppliers" in (value as object)) {
    const list = value as SupplierList;
    return {
      ...history(list), "поставщиков": list.suppliers.length,
      "что дальше": list.suppliers.length ? "для расчёта выберите поставщика" : "нет поставщиков с активными товарами или нет права «Поставщики: просмотр»",
      "поставщики": list.suppliers.map(x => ({ counterparty_id: x.id, "поставщик": x.name, "активных товаров": x.products })),
    };
  }
  const report = value as SupplierOrderReport, name = namesOf(report.warehouses);
  const settings = effectiveSettings(report, typeof params.days === "number" ? params.days : null), lines = orderLines(report, settings);
  const totals = orderTotals(lines, Object.fromEntries(lines.map(line => [line.product.product_id, line.recommendedUnits ?? 0])));
  const shown = lines.filter(line => asked(params) || (line.recommendedUnits ?? 0) > 0 || line.blockers.length > 0).sort(byShortage);
  return {
    "поставщик": report.supplier.name, ...history(report),
    "это расчёт": "ничего не заказано и не зарезервировано; план закупок сотрудник создаёт сам на экране «Заказ поставщику»",
    "заказ на, дней продаж": settings.coverDays, "подготовка и дорога до главного склада, дней": settings.productionDays + settings.transitDays,
    "оттуда на другие склады, дней": settings.distributionDays,
    "настройки поставщика": report.settings ? `сохранены${report.settings_at ? ` ${day(businessToday(new Date(report.settings_at)))}` : ""}` : "не сохранены: сроки по умолчанию — только предложение, рекомендаций нет",
    "товаров к заказу": totals.products, "всего, шт.": rounded(totals.pieces, 0), "паллет": some(totals.pallets), "машины": totals.trucks > 0 ? trucksText(totals.trucks) : null,
    "товаров без рекомендации": lines.filter(line => line.blockers.length > 0).length,
    "товары": shown.map(line => ({
      product_id: line.product.product_id, "артикул": line.product.sku, "товар": line.product.name, "бренд": line.product.brand,
      ...(line.blockers.length ? { "рекомендации нет": line.blockers.join("; ") }
        : { "рекомендуем": line.recommendedUnits ? `${line.recommendedUnits} ${unitLabel(line.unit, line.recommendedUnits)}` : "не заказывать", "рекомендуем, шт.": some(line.recommendedUnits! * line.unitPieces!, 0) }),
      "продажи": perDay(line.daily), "нужно на период, шт.": rounded(line.need, 0), "в том числе страховой запас, шт.": some(line.safety, 0),
      "есть и придёт, шт.": rounded(line.available, 0), "на складах, шт.": rounded(line.stock, 0), "придёт, шт.": some(line.inbound, 0), "не успеет продаться, шт.": some(line.spoiled, 0),
      "не хватает, шт.": rounded(line.shortage, 0), "не хватает по складам": line.warehouses.filter(w => w.shortage > 0).map(w => `${name(w.warehouseId)}: ${rounded(w.shortage, 0)}`).join("; "),
      "замечания": line.notes.join("; "),
    })),
  };
}

/** «Перестали заказывать»: who stopped or is late; with a query every customer. */
export function rhythmReport(value: unknown, params: Params) {
  const report = value as RhythmReport, { totals } = report;
  return {
    "на дату": day(report.date), "клиентов с заказами": totals.customers, "перестали заказывать": totals.stopped, "задерживаются": totals.late,
    "готовят заказ": totals.draft, "в своём ритме": totals.ok, "мало заказов, ритм не известен": totals.few_orders,
    "перестали и задерживаются: обычно в месяц, KZT": rounded(totals.at_risk_month_kzt, 0), "из них без суммы, клиентов": totals.at_risk_incomplete || null,
    "клиенты": filterRows(report, asked(params) ? "all" : "attention", null).map(row => ({
      customer_id: row.customer_id, "клиент": row.customer, "состояние": rhythmLabels[row.state], "почему": rhythmReason(row), "обычно заказывает": row.usual_days == null ? null : usualText(row),
      "средний заказ, KZT": rounded(row.avg_order_kzt, 0), "обычно в месяц, KZT": rounded(row.month_kzt, 0), "суммы неполные": row.incomplete || null,
      "последний заказ оформлял": row.manager,
    })),
  };
}

/** «Ассортимент → ABC-анализ», by revenue or by profit. */
export function abcReport(value: unknown) {
  const report = value as AbcReport, profit = report.basis === "profit";
  const share = (part: string | number | null) => rounded(part);
  return {
    "период": `${dayText(report.from)} — ${dayText(report.to)}`, "классы считаются": profit ? "по валовой прибыли" : "по выручке", "товаров": report.totals.products,
    "выручка без НДС, KZT": rounded(report.totals.revenue, 0), "валовая прибыль, KZT": rounded(report.totals.profit, 0), "строк без полных данных": report.totals.incomplete_lines || null,
    "классы": (["A", "B", "C"] as AbcClass[]).map(cls => {
      const entry = classSummary(report, cls);
      return { "класс": cls, "товаров": entry.products, "доля товаров, %": entry.productsShare, [profit ? "валовая прибыль, KZT" : "выручка без НДС, KZT"]: rounded(entry.value, 0), "доля, %": entry.valueShare };
    }),
    "товары": report.rows.map(row => ({
      product_id: row.product_id, "класс": row.class, "артикул": row.sku, "товар": row.name, "бренд": row.brand,
      "выручка без НДС, KZT": rounded(row.revenue, 0), "доля выручки, %": share(row.revenue_share_pct),
      ...(report.amounts ? { "валовая прибыль, KZT": rounded(row.profit, 0), "маржа, %": share(row.margin_pct), "доля прибыли, %": share(row.profit_share_pct) } : {}),
      "продано, шт.": rounded(row.pieces), "клиентов": row.customers, "заказов": row.orders, "свободный остаток, шт.": rounded(row.stock_pieces), "строк без полных данных": row.incomplete_lines || null,
    })),
  };
}

/** «Ассортимент → Не продаётся»: the stock without sales and the stock for too long. */
export function idleReport(value: unknown) {
  const report = value as IdleReport, { idle, overstock, stock } = report.totals;
  return {
    "на дату": dayText(report.date), "не продаётся — это без отгрузок, недель": report.weeks, "лишний запас — это больше, недель": report.cover_weeks,
    "не продаётся, товаров": idle.products, "не продаётся, KZT": rounded(idle.cost_kzt, 0), "лишний запас, товаров": overstock.products, "лишний запас, KZT": rounded(overstock.cost_kzt, 0),
    "всего на складах, товаров": stock.products, "всего на складах, KZT": rounded(stock.cost_kzt, 0), "партий без полной себестоимости": idle.incomplete + overstock.incomplete || null,
    "товары": report.rows.map(row => ({
      product_id: row.product_id, "вид": kindLabels[row.kind], "артикул": row.sku, "товар": row.name, "бренд": row.brand, // A comma, not a dash: «01.10.2026 — 101 дн.» would be hidden as a long number on the way to the model.
      "почему": idleReason(row, report.weeks).replace(" — ", ", "),
      "свободно, шт.": rounded(row.pieces), "себестоимость, KZT": rounded(row.cost_kzt, 0), "ближайший срок годности": row.nearest_expiry ? dayText(row.nearest_expiry) : null,
      "складов": row.warehouses, "карантин или блок": row.held || null, "уже в программе": row.in_program || null,
    })),
  };
}

const moneyOf = (rows: ShortageRow[]) => {
  const sums = new Map<string, number>();
  for (const row of rows) if (row.amount != null) sums.set(row.currency ?? "валюта не указана", (sums.get(row.currency ?? "валюта не указана") ?? 0) + Number(row.amount));
  return Object.fromEntries([...sums].map(([currency, sum]) => [`сумма, ${currency}`, rounded(sum, 0)]));
};
const countsOf = (counts: Record<ShortageOutcome, number>) => Object.fromEntries((Object.keys(outcomeLabels) as ShortageOutcome[]).map(key => [lower(outcomeLabels[key]), counts[key] || null]));

/** «Недопоставки»: the lines, or the sums by buyer or product. What the buyer refused is not our shortage. */
export function shortagesReport(value: unknown, params: Params) {
  const report = value as ShortageReport, ours = report.rows.filter(row => outcome(row) !== "refused");
  const counts: Record<ShortageOutcome, number> = { waiting: 0, delivered: 0, part: 0, refused: 0, closed: 0 };
  for (const row of report.rows) counts[outcome(row)] += 1;
  const head = { "период": `${day(report.from)} — ${day(report.to)}`, "строк заказов": ours.length, "заказов": new Set(ours.map(row => row.sale_id)).size, ...moneyOf(ours), ...countsOf(counts) };
  if (params.group === "customer" || params.group === "product") {
    const buyers = params.group === "customer";
    return { ...head, [buyers ? "покупатели" : "товары"]: groupShortages(report.rows, buyers ? "customers" : "products").map(group => ({
      [buyers ? "customer_id" : "product_id"]: group.id, [buyers ? "покупатель" : "товар"]: group.name, "заказов": group.orders, "не хватило": group.quantity,
      ...moneyOf(group.rows.filter(row => outcome(row) !== "refused")), ...countsOf(group.counts),
    })) };
  }
  return { ...head, "недопоставки": report.rows.map(row => ({
    sale_id: row.sale_id, customer_id: row.customer_id, product_id: row.product_id,
    "дата": day(row.date), "заказ": row.sale_number, "покупатель": row.customer, "артикул": row.sku, "товар": row.product,
    "заказали": quantityText(row.ordered, row.uom), "отгружаем": quantityText(row.left, row.uom), "не хватило": quantityText(row.short, row.uom),
    "решение": row.decision === "later" ? "довезти позже" : `закрыто: ${row.reason ? reasonLabels[row.reason] : "причина не указана"}`, "что стало": outcomeLabels[outcome(row)],
    ...moneyOf([row]), "остаток в заказе": row.remainder_number, "отгрузка остатка": row.remainder_date ? day(row.remainder_date) : null, "комментарий": row.note,
  })) };
}
