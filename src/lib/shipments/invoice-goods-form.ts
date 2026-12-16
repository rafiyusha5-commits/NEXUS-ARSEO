// The form of «Из инвойса» → the changes for apply_invoice_goods. Pure, so it is tested without a server.
// Every actionable row lists its fields under its key («add:<extraction>:<line>», «update:<item>», «remove:<item>»);
// the pressed button says which rows: one key, or «*» for every row of the form. In a shipment of several orders
// (multi_order=1) every added line gets an order: its own choice, else the default one chosen above (order_default).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNITS = new Set(["piece", "box", "layer", "pallet", "truck"]);

export type InvoiceGoodsChange =
  | { kind: "add"; extraction_id: string; product_id: string; transport_id: string | null; order_code: string | null; uom: string; quantity: number; price: number | null; currency_id: string | null }
  | { kind: "update"; extraction_id: string; item_id: string; seen_quantity: number; seen_price: number | null; quantity: number; price: number | null; currency_id: string | null }
  | { kind: "remove"; item_id: string; seen_quantity: number };

type FormLike = { get(name: string): FormDataEntryValue | null; getAll(name: string): FormDataEntryValue[] };
const value = (form: FormLike, key: string) => { const raw = form.get(key); return typeof raw === "string" ? raw.trim() : ""; };
/** A plain number: «1 250,5» and «1250.5» are the same; anything else is null. */
export function formNumber(raw: string) {
  const text = raw.replace(/[\s ]/gu, "").replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/u.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}
const id = (raw: string) => UUID.test(raw) ? raw : null;

/** The rows the pressed button confirms: one key, or every listed row for «Подтвердить всё». */
function pressedKeys(form: FormLike) {
  const pressed = value(form, "apply");
  const listed = form.getAll("row").map(String);
  return pressed === "*" ? listed : listed.includes(pressed) ? [pressed] : [];
}

/**
 * In a shipment of several orders: the added lines that would go without an order (neither their own nor the default).
 * The browser checks this before sending, so the choices made in the other rows are kept; the server checks it again.
 */
export function missingOrders(form: FormLike): { key: string; line: string }[] {
  if (value(form, "multi_order") !== "1" || value(form, "order_default")) return [];
  return pressedKeys(form).filter(key => value(form, `kind:${key}`) === "add" && !value(form, `order:${key}`))
    .map(key => ({ key, line: key.split(":").at(-1) ?? "" }));
}

/** «Не выбран заказ у строк инвойса 5, 11…» — the same words in the browser and from the server. */
export const missingOrdersMessage = (lines: readonly string[]) =>
  `Не выбран заказ у ${lines.length > 1 ? "строк" : "строки"} инвойса ${lines.join(", ")}: выберите заказ в строке или заказ по умолчанию сверху`;

export function parseInvoiceGoodsForm(form: FormLike): { changes: InvoiceGoodsChange[] } | { error: string } {
  const keys = pressedKeys(form);
  if (!keys.length) return { error: "Нечего подтверждать: обновите страницу" };
  const missing = missingOrders(form);
  if (missing.length) return { error: missingOrdersMessage(missing.map(row => row.line)) };
  const changes: InvoiceGoodsChange[] = [];
  const orderDefault = value(form, "order_default");
  const needsOrder = value(form, "multi_order") === "1";
  const placed = new Set<string>();
  for (const key of keys) {
    const kind = value(form, `kind:${key}`);
    const seen = formNumber(value(form, `seen_quantity:${key}`));
    if (kind === "remove") {
      const item = id(value(form, `item:${key}`));
      if (!item || seen === null) return { error: "Обновите страницу и повторите" };
      changes.push({ kind, item_id: item, seen_quantity: seen });
      continue;
    }
    const extraction = id(value(form, `extraction:${key}`));
    const quantity = formNumber(value(form, `qty:${key}`));
    const priceText = value(form, `price:${key}`);
    const price = priceText ? formNumber(priceText) : null;
    if (!extraction) return { error: "Обновите страницу и повторите" };
    if (quantity === null || quantity <= 0) return { error: "Количество в строке должно быть числом больше нуля" };
    if (priceText && price === null) return { error: "Цена в строке должна быть числом" };
    const currency = id(value(form, `currency:${key}`));
    if (kind === "add") {
      const product = id(value(form, `product:${key}`));
      const transport = value(form, `transport:${key}`);
      const uom = value(form, `uom:${key}`);
      if (!product || (transport && !id(transport)) || !UNITS.has(uom)) return { error: "Обновите страницу и повторите" };
      const order = value(form, `order:${key}`) || orderDefault;
      if (order.length > 40) return { error: "Обновите страницу и повторите" };
      if (needsOrder && !order) return { error: missingOrdersMessage([key.split(":").at(-1) ?? ""]) };
      // Two lines of one product in one vehicle are two orders (e.g. two clients): the same order would be one line.
      const place = `${product}|${transport}|${order}`;
      if (placed.has(place)) return { error: "Строки одного товара в одном автомобиле должны относиться к разным заказам: выберите заказ у каждой из них" };
      placed.add(place);
      changes.push({ kind, extraction_id: extraction, product_id: product, transport_id: transport || null, order_code: order || null, uom, quantity, price, currency_id: currency });
    } else if (kind === "update") {
      const item = id(value(form, `item:${key}`));
      const seenPriceText = value(form, `seen_price:${key}`);
      if (!item || seen === null) return { error: "Обновите страницу и повторите" };
      changes.push({ kind, extraction_id: extraction, item_id: item, seen_quantity: seen, seen_price: seenPriceText ? formNumber(seenPriceText) : null, quantity, price, currency_id: currency });
    } else return { error: "Обновите страницу и повторите" };
  }
  return { changes };
}
