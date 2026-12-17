// The form of «Из инвойса» → the changes for apply_invoice_goods. Pure, so it is tested without a server.
// Every actionable row lists its fields under its key («add:<extraction>:<line>», «update:<item>», «remove:<item>»);
// the pressed button says which rows: one key, or «*» for every row of the form. In a shipment of several orders
// (multi_order=1) every added line gets an order: its own choice, else the default one chosen above (order_default).
// There an added line may also be split between orders: its parts repeat «order:<key>» and «qty:<key>» in order, and
// «total:<key>» is the invoice's quantity they must add up to (apply_invoice_goods checks it again, 202612160700).
// A part whose distribution column names two orders («Cd12, 13») sends CHOOSE until the employee picks one of them:
// the default order never fills it.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNITS = new Set(["piece", "box", "layer", "pallet", "truck"]);
/** The order of a part that must be chosen in its line. */
export const CHOOSE = "?";

export type InvoiceGoodsChange =
  | { kind: "add"; extraction_id: string; line_number: number; product_id: string; transport_id: string | null; order_code: string | null; uom: string; quantity: number; price: number | null; currency_id: string | null }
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
/** Every value of a repeated field (the parts of a line); a missing field is one empty value. */
const values = (form: FormLike, key: string) => { const all = form.getAll(key).map(raw => typeof raw === "string" ? raw.trim() : ""); return all.length ? all : [""]; };
const lineOf = (key: string) => key.split(":").at(-1) ?? "";
const amount = (number: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(number);

/** The rows the pressed button confirms: one key, or every listed row for «Подтвердить всё». */
function pressedKeys(form: FormLike) {
  const pressed = value(form, "apply");
  const listed = form.getAll("row").map(String);
  return pressed === "*" ? listed : listed.includes(pressed) ? [pressed] : [];
}

/**
 * In a shipment of several orders: the added lines that would go without an order (neither their own nor the default,
 * or a part whose order must be chosen in the line). The browser checks this before sending, so the choices made in
 * the other rows are kept; the server checks it again.
 */
export function missingOrders(form: FormLike): { key: string; line: string; inLine: boolean }[] {
  if (value(form, "multi_order") !== "1") return [];
  const fallback = value(form, "order_default");
  return pressedKeys(form).filter(key => value(form, `kind:${key}`) === "add")
    .map(key => ({ key, orders: values(form, `order:${key}`) }))
    .filter(({ orders }) => orders.some(order => order === CHOOSE || (!order && !fallback)))
    .map(({ key, orders }) => ({ key, line: lineOf(key), inLine: orders.includes(CHOOSE) }));
}

/** «Не выбран заказ у строк инвойса 5, 11…» — the same words in the browser and from the server. */
export const missingOrdersMessage = (lines: readonly string[], inLine = false) =>
  `Не выбран заказ у ${lines.length > 1 ? "строк" : "строки"} инвойса ${lines.join(", ")}: выберите заказ в строке${inLine ? "" : " или заказ по умолчанию сверху"}`;

/** «Строка инвойса 3: части по заказам дают 43 000, а в инвойсе 44 000…» — the same words in the browser and from the server. */
export const partsSumMessage = (line: string, sum: number, total: number) =>
  `Строка инвойса ${line}: части по заказам дают ${amount(sum)}, а в инвойсе ${amount(total)} — исправьте количества`;

/** field: the name of the fields to mark in the browser. */
export function parseInvoiceGoodsForm(form: FormLike): { changes: InvoiceGoodsChange[] } | { error: string; field?: string } {
  const keys = pressedKeys(form);
  if (!keys.length) return { error: "Нечего подтверждать: обновите страницу" };
  const missing = missingOrders(form);
  if (missing.length) return { error: missingOrdersMessage(missing.map(row => row.line), missing.every(row => row.inLine)), field: `order:${missing[0].key}` };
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
    const quantities = values(form, `qty:${key}`).map(formNumber);
    const [quantity] = quantities;
    const priceText = value(form, `price:${key}`);
    const price = priceText ? formNumber(priceText) : null;
    if (!extraction) return { error: "Обновите страницу и повторите" };
    if (quantities.some(part => part === null || part <= 0)) return { error: `Количество в строке ${quantities.length > 1 ? `инвойса ${lineOf(key)} ` : ""}должно быть числом больше нуля`, field: `qty:${key}` };
    if (priceText && price === null) return { error: "Цена в строке должна быть числом" };
    const currency = id(value(form, `currency:${key}`));
    if (kind === "add") {
      const product = id(value(form, `product:${key}`));
      const transport = value(form, `transport:${key}`);
      const uom = value(form, `uom:${key}`);
      const line = Number(lineOf(key));
      if (!product || (transport && !id(transport)) || !UNITS.has(uom) || !Number.isInteger(line) || line < 1 || line > 99999) return { error: "Обновите страницу и повторите" };
      const orders = values(form, `order:${key}`).map(order => order || orderDefault);
      if (orders.some(order => order.length > 40) || (quantities.length > 1 && !needsOrder) || (needsOrder && orders.length !== quantities.length)) return { error: "Обновите страницу и повторите" };
      if (needsOrder && orders.some(order => !order || order === CHOOSE)) return { error: missingOrdersMessage([lineOf(key)]), field: `order:${key}` };
      if (quantities.length > 1) {
        // Split between orders: the parts are the invoice line, each in its own order.
        const total = formNumber(value(form, `total:${key}`));
        const sum = quantities.reduce<number>((all, part) => all + part!, 0);
        if (total === null) return { error: "Обновите страницу и повторите" };
        if (Math.abs(sum - total) > 0.0005) return { error: partsSumMessage(lineOf(key), sum, total), field: `qty:${key}` };
        const twice = orders.find((order, index) => orders.indexOf(order) !== index);
        if (twice) return { error: `Строка инвойса ${lineOf(key)}: заказ ${twice} выбран у двух частей — у каждой части свой заказ`, field: `order:${key}` };
      }
      for (const [index, order] of orders.slice(0, quantities.length).entries()) {
        // Two lines of one product in one vehicle are two orders (e.g. two clients): the same order would be one line.
        const place = `${product}|${transport}|${order}`;
        if (placed.has(place)) return { error: "Строки одного товара в одном автомобиле должны относиться к разным заказам: выберите заказ у каждой из них" };
        placed.add(place);
        changes.push({ kind, extraction_id: extraction, line_number: line, product_id: product, transport_id: transport || null, order_code: order || null, uom, quantity: quantities[index]!, price, currency_id: currency });
      }
    } else if (kind === "update") {
      const item = id(value(form, `item:${key}`));
      const seenPriceText = value(form, `seen_price:${key}`);
      if (!item || seen === null) return { error: "Обновите страницу и повторите" };
      if (quantities.length > 1) return { error: "Обновите страницу и повторите" };
      changes.push({ kind, extraction_id: extraction, item_id: item, seen_quantity: seen, seen_price: seenPriceText ? formNumber(seenPriceText) : null, quantity: quantity!, price, currency_id: currency });
    } else return { error: "Обновите страницу и повторите" };
  }
  return { changes };
}
