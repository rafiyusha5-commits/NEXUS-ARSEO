/** Purchase amounts of shipment lines by currency, as the card of the shipment and the assistant show them: a line in
 *  another currency than the shipment's is never added to it; a line without a price is left out. */
export function amountsByCurrency(lines: readonly { price: number | string | null; quantity: number | string; currency: string | null | undefined }[], shipmentCurrency: string | null | undefined): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    if (line.price === null) continue;
    const code = line.currency ?? shipmentCurrency ?? "";
    totals.set(code, (totals.get(code) ?? 0) + Number(line.price) * Number(line.quantity));
  }
  return totals;
}
