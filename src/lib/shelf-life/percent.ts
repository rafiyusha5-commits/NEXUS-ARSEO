// The remaining shelf life of a stock row. The view inventory_fifo_status counts it from the production date of the batch;
// when the documents give only the expiry date, from the full term in the product card (202701010400).
export type ShelfLifeRow = { shelf_life_percent: number | string | null; manufacture_date: string | null };

export const BY_PRODUCT_CARD = "по сроку из карточки товара";

export function shelfLifeText(row: ShelfLifeRow) {
  return row.shelf_life_percent == null ? "—" : `${row.shelf_life_percent}%`;
}

/** The percent rests on the term of the product card: the batch has no production date. */
export function byProductCard(row: ShelfLifeRow) {
  return row.shelf_life_percent != null && !row.manufacture_date;
}
