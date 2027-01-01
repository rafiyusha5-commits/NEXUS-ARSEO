// The remaining shelf life of a stock row. The view inventory_fifo_status counts it from the production date of the batch;
// when the documents give only the expiry date, from the full term in the product card (202701010400).
import { calendarDaysBetween } from "../dates/business-day.ts";

export type ShelfLifeRow = { shelf_life_percent: number | string | null; manufacture_date: string | null };

export const BY_PRODUCT_CARD = "по сроку из карточки товара";

export function shelfLifeText(row: ShelfLifeRow) {
  return row.shelf_life_percent == null ? "—" : `${row.shelf_life_percent}%`;
}

/** The percent for the card of a batch: the same number as in the list of stock, so it is rounded only once. */
export function batchShelfLife(batch: { expiry_date: string; manufacture_date: string | null }, productDays: number | null, daysRemaining: number): ShelfLifeRow {
  const term = batch.manufacture_date ? calendarDaysBetween(batch.manufacture_date, batch.expiry_date) : productDays;
  const percent = term == null ? null : Math.min(100, Math.max(0, Math.round(1000 * daysRemaining / Math.max(1, term)) / 10));
  return { shelf_life_percent: percent, manufacture_date: batch.manufacture_date };
}

/** The percent rests on the term of the product card: the batch has no production date. */
export function byProductCard(row: ShelfLifeRow) {
  return row.shelf_life_percent != null && !row.manufacture_date;
}
