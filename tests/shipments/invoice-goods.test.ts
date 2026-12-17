import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  goodsSummary, invoiceCurrencyOf, invoiceLinesOf, lineKeyOf, matchInvoiceLine, planInvoiceGoods,
  type CatalogProduct, type InvoiceSource, type ShipmentLine,
} from "../../src/lib/shipments/invoice-goods.ts";
import { CHOOSE, formNumber, missingOrders, parseInvoiceGoodsForm } from "../../src/lib/shipments/invoice-goods-form.ts";

// Synthetic values only: no real products, articles, barcodes or companies.
const P1 = "00000000-0000-4000-8000-0000000000a1", P2 = "00000000-0000-4000-8000-0000000000a2", P3 = "00000000-0000-4000-8000-0000000000a3";
const T1 = "00000000-0000-4000-8000-0000000000b1", T2 = "00000000-0000-4000-8000-0000000000b2";
const E1 = "00000000-0000-4000-8000-0000000000c1", E2 = "00000000-0000-4000-8000-0000000000c2";
const products: CatalogProduct[] = [
  { id: P1, sku: "SYN-001", name: "Синтетический батончик 100 г", supplierSkus: ["F-100"], eans: ["4600000000017"] },
  { id: P2, sku: "SYN-002", name: "Синтетическая конфета 180 г", supplierSkus: ["F-200"], eans: [] },
  { id: P3, sku: "SYN-003", name: "Синтетический шоколад 150 г", supplierSkus: [], eans: ["4600000000031"] },
];
const line = (number: number, extra: Partial<InvoiceSource["lines"][number]>) => ({ number, sku: "", ean: "", name: "", quantity: 1, unit: "pcs", price: 1, amount: 1, certain: true, ...extra });
const invoice = (lines: InvoiceSource["lines"], transportId: string | null = null, extractionId = E1): InvoiceSource =>
  ({ extractionId, documentId: extractionId, title: "Инвойс SYN", transportId, currency: "EUR", lines });
const item = (id: string, productId: string, quantity: number, extra: Partial<ShipmentLine> = {}): ShipmentLine =>
  ({ id, productId, transportId: null, quantity, uom: "piece", price: 1, received: false, ...extra });

describe("goods of a shipment from its invoice", () => {
  it("reads the lines Claude gave, else those of a known supplier layout, and the invoice currency", () => {
    const read = { invoice_items: [
      { line_number: 1, product_name: "Синтетический батончик", sku: "F-100", ean: "4600000000017", uom: "pcs", quantity: 240, unit_price: 1.2, line_total: 288 },
      { line_number: 2, product_name: "Итого", uom: "", quantity: 0 },
      { line_number: 3, product_name: "Синтетическая конфета", sku: "F-200", uom: "carton", quantity: 10, unit_price: null, line_total: 50, certain: false },
    ], document_card: { amount: { value: "338", currency: "eur" } } };
    assert.deepEqual(invoiceLinesOf(read).map(row => [row.number, row.sku, row.quantity, row.price, row.certain]), [[1, "F-100", 240, 1.2, true], [3, "F-200", 10, 5, false]]);
    assert.equal(invoiceCurrencyOf(read), "EUR");
    const layout = { commodity_invoice: { currency: "USD", items: [{ number: 1, sku: "F-100", description: "Батончик", quantity: 4, unit: "szt", amount: 10, warnings: [] }] } };
    assert.deepEqual(invoiceLinesOf(layout).map(row => [row.sku, row.quantity, row.price, row.unit]), [["F-100", 4, 2.5, "szt"]]);
    assert.equal(invoiceCurrencyOf(layout), "USD");
    assert.deepEqual(invoiceLinesOf(null), []);
    assert.deepEqual(invoiceLinesOf({ invoice_items: "x" }), []);
  });

  it("matches the supplier's article first, then the barcode, the ARSEO article and the exact name; never a guess", () => {
    assert.deepEqual(matchInvoiceLine(line(1, { sku: "f-100" }), products), { id: P1, by: "артикул завода" });
    assert.deepEqual(matchInvoiceLine(line(1, { ean: "4600000000031" }), products), { id: P3, by: "штрихкод" });
    assert.deepEqual(matchInvoiceLine(line(1, { sku: "syn-002 " }), products), { id: P2, by: "артикул ARSEO" });
    assert.deepEqual(matchInvoiceLine(line(1, { name: "синтетический шоколад, 150 г" }), products), { id: P3, by: "наименование" });
    assert.ok("reason" in matchInvoiceLine(line(1, { name: "Неизвестный товар" }), products));
    const twins = [...products, { id: "00000000-0000-4000-8000-0000000000a4", sku: "SYN-004", name: "x", supplierSkus: ["F-100"], eans: [] }];
    assert.match((matchInvoiceLine(line(1, { sku: "F-100" }), twins) as { reason: string }).reason, /нескольким/u);
    assert.equal(lineKeyOf({ sku: " f-100 ", name: "Батончик, 100 г" }), "F-100|БАТОНЧИК100Г");
  });

  it("replaces the shipment's lines: adds, changes, keeps the same and removes what the invoice does not have", () => {
    const rows = planInvoiceGoods({ products, invoices: [invoice([
      line(1, { sku: "F-100", quantity: 240, price: 1.2 }),
      line(2, { sku: "F-200", quantity: 10, price: 1 }),
      line(3, { ean: "4600000000031", quantity: 5, price: 2 }),
    ])], items: [item("i1", P1, 200, { price: 1.1 }), item("i2", P2, 10), item("i9", "00000000-0000-4000-8000-0000000000a9", 50)] });
    assert.deepEqual(rows.map(row => [row.kind, row.key]), [
      ["update", "update:i1"], ["same", "same:i2"], ["add", `add:${E1}:3`], ["remove", "remove:i9"],
    ]);
    assert.match(goodsSummary(rows), /^строк инвойса 3 · совпадает 1 · добавится 1 · изменится 1 · удалится 1$/u);
  });

  it("never removes while an invoice line is unmatched; a manual match holds while the line reads the same", () => {
    const unknown = line(4, { sku: "NEW-9", name: "Новый синтетический товар", quantity: 7 });
    const items = [item("i3", P3, 7)];
    const before = planInvoiceGoods({ products, invoices: [invoice([unknown])], items });
    assert.deepEqual(before.map(row => row.kind), ["unknown", "locked"]);
    const matched = planInvoiceGoods({ products, invoices: [invoice([unknown])], items,
      matches: [{ extractionId: E1, lineNumber: 4, lineKey: lineKeyOf(unknown), productId: P3 }] });
    assert.deepEqual(matched.map(row => [row.kind, "by" in row ? row.by : ""]), [["same", "выбран вручную"]]);
    const reread = planInvoiceGoods({ products, invoices: [invoice([{ ...unknown, name: "Другая строка" }])], items,
      matches: [{ extractionId: E1, lineNumber: 4, lineKey: lineKeyOf(unknown), productId: P3 }] });
    assert.equal(reread[0].kind, "unknown", "a re-read line with other text is not taken for the old match");
  });

  it("an invoice of a vehicle speaks about that vehicle; received, split and differently counted lines are left to a person", () => {
    const rows = planInvoiceGoods({ products, invoices: [
      invoice([line(1, { sku: "F-100", quantity: 60 }), line(2, { sku: "F-200", quantity: 3, unit: "carton" })], T1),
      invoice([line(1, { sku: "F-100", quantity: 40 })], T2, E2),
    ], items: [
      item("a", P1, 50, { transportId: T1, received: true }), item("b", P2, 3, { transportId: T1 }),
      item("c", P1, 40, { transportId: T2 }),
    ] });
    assert.deepEqual(rows.map(row => [row.transportId, row.kind]), [[T1, "locked"], [T1, "locked"], [T2, "same"]]);
    assert.match((rows[0] as { reason: string }).reason, /принято/u);
    assert.match((rows[1] as { reason: string }).reason, /штуки.*коробки/u);
    const split = planInvoiceGoods({ products, invoices: [invoice([line(1, { sku: "F-100", quantity: 100 })])],
      items: [item("x", P1, 60, { transportId: T1 }), item("y", P1, 40, { transportId: T2 })] });
    assert.deepEqual(split.map(row => row.kind), ["locked"]);
  });

  it("keeps every line of one product as its own line (they go to different orders) and leaves an invoice without lines alone", () => {
    const twice = [line(2, { sku: "F-100", quantity: 7105, price: 1, amount: 7105 }), line(7, { sku: "F-100", quantity: 7105, price: 1, amount: 7105 }), line(9, { sku: "F-100", quantity: 30, price: 2, amount: 60, unit: "sztuka" })];
    const rows = planInvoiceGoods({ products, invoices: [invoice(twice), invoice([], null, E2)], items: [] });
    assert.deepEqual(rows.map(row => row.kind === "add" && [row.key, row.quantity, row.price, row.uom, row.several]), [
      [`add:${E1}:2`, 7105, 1, "piece", true], [`add:${E1}:7`, 7105, 1, "piece", true], [`add:${E1}:9`, 30, 2, "piece", true]]);
    // Once added line by line, the same invoice shows them as the same; another count is left to a person.
    const added = [item("j1", P1, 7105), item("j2", P1, 30, { price: 2 }), item("j3", P1, 7105)];
    assert.deepEqual(planInvoiceGoods({ products, invoices: [invoice(twice)], items: added }).map(row => [row.kind, row.key]),
      [["same", "same:j2"], ["same", "same:j1"], ["same", "same:j3"]]);
    const changed = planInvoiceGoods({ products, invoices: [invoice(twice)], items: [item("j1", P1, 7105), item("j3", P1, 7000)] });
    assert.deepEqual(changed.map(row => row.kind), ["locked"]);
    assert.match((changed[0] as { reason: string }).reason, /нескольких строках/u);
    assert.deepEqual(planInvoiceGoods({ products, invoices: [invoice([])], items: [item("i", P1, 1)] }), [], "an unread invoice removes nothing");
  });

  it("turns the pressed row, or all of them, into checked changes", () => {
    const form = new FormData();
    const add = `add:${E1}:3`, update = "update:00000000-0000-4000-8000-0000000000d1", remove = "remove:00000000-0000-4000-8000-0000000000d2";
    for (const [key, value] of [["row", add], [`kind:${add}`, "add"], [`extraction:${add}`, E1], [`product:${add}`, P3], [`transport:${add}`, ""], [`uom:${add}`, "piece"], [`qty:${add}`, "1 250,5"], [`price:${add}`, "2,40"], [`currency:${add}`, ""],
      ["row", update], [`kind:${update}`, "update"], [`extraction:${update}`, E1], [`item:${update}`, update.slice(7)], [`seen_quantity:${update}`, "200"], [`seen_price:${update}`, ""], [`qty:${update}`, "240"], [`price:${update}`, ""],
      ["row", remove], [`kind:${remove}`, "remove"], [`item:${remove}`, remove.slice(7)], [`seen_quantity:${remove}`, "50"]]) form.append(key, value);
    form.set("apply", "*");
    const all = parseInvoiceGoodsForm(form);
    assert.ok("changes" in all);
    assert.deepEqual(all.changes.map(change => change.kind), ["add", "update", "remove"]);
    assert.deepEqual(all.changes[0], { kind: "add", extraction_id: E1, line_number: 3, product_id: P3, transport_id: null, order_code: null, uom: "piece", quantity: 1250.5, price: 2.4, currency_id: null });
    form.set("apply", remove);
    assert.deepEqual("changes" in parseInvoiceGoodsForm(form) && parseInvoiceGoodsForm(form), { changes: [{ kind: "remove", item_id: remove.slice(7), seen_quantity: 50 }] });
    form.set("apply", "remove:not-listed");
    assert.ok("error" in parseInvoiceGoodsForm(form));
    form.set("apply", add); form.set(`qty:${add}`, "0");
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /больше нуля/u);
    // A shipment of several orders: the order of the line, else the one for all lines; two lines of a product need two orders.
    form.set("apply", "*"); form.set(`qty:${add}`, "10"); form.set("multi_order", "1");
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /выберите заказ/u);
    form.set("order_default", "AB-50");
    assert.equal((parseInvoiceGoodsForm(form) as { changes: { order_code?: string | null }[] }).changes[0].order_code, "AB-50");
    const twin = `add:${E1}:4`;
    for (const [key, value] of [["row", twin], [`kind:${twin}`, "add"], [`extraction:${twin}`, E1], [`product:${twin}`, P3], [`transport:${twin}`, ""], [`uom:${twin}`, "piece"], [`qty:${twin}`, "5"]]) form.append(key, value);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /разным заказам/u);
    // Every line with its own order and no default: nothing is missing; one without an order is named by its line.
    form.set("order_default", ""); form.set(`order:${add}`, "AB-50");
    assert.deepEqual(missingOrders(form), [{ key: twin, line: "4", inLine: false }]);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /строки инвойса 4: выберите заказ в строке/u);
    form.set(`order:${twin}`, "CD-12");
    assert.deepEqual(missingOrders(form), []);
    form.set("order_default", "AB-50"); form.set(`order:${add}`, "");
    assert.deepEqual((parseInvoiceGoodsForm(form) as { changes: { order_code?: string | null }[] }).changes.map(change => change.order_code ?? "-"), ["AB-50", "-", "-", "CD-12"]);
    assert.equal(formNumber("1e5"), null);
    assert.equal(formNumber("-3"), null);
  });

  it("matches a line split between orders with the shipment's lines that add up to it", () => {
    const split = [line(3, { sku: "F-100", quantity: 44000, price: 1, amount: 44000 })];
    const parts = [item("k1", P1, 20000, { transportId: T1, orderCode: "AB-50" }), item("k2", P1, 24000, { transportId: T1, orderCode: "CD-12" })];
    const rows = planInvoiceGoods({ products, invoices: [invoice(split, T1)], items: parts });
    assert.deepEqual(rows.map(row => row.kind === "same" && [row.key, row.items?.map(part => part.orderCode)]), [["same:k1", ["AB-50", "CD-12"]]]);
    const short = planInvoiceGoods({ products, invoices: [invoice(split, T1)], items: [parts[0], { ...parts[1], quantity: 20000 }] });
    assert.match((short[0] as { reason: string }).reason, /не совпадает с инвойсом/u);
    const sameOrder = planInvoiceGoods({ products, invoices: [invoice(split, T1)], items: [parts[0], { ...parts[1], orderCode: "AB-50" }] });
    assert.equal(sameOrder[0].kind, "locked", "two lines of one order are not a split");
  });

  it("sends the parts of a split line, each with its order, only when they add up to the line", () => {
    const key = `add:${E1}:3`;
    const form = new FormData();
    for (const [name, value] of [["apply", key], ["multi_order", "1"], ["order_default", "EF-6"], ["row", key], [`kind:${key}`, "add"], [`extraction:${key}`, E1], [`product:${key}`, P1],
      [`transport:${key}`, T1], [`uom:${key}`, "piece"], [`price:${key}`, "1,5"], [`currency:${key}`, ""], [`total:${key}`, "44000"],
      [`order:${key}`, "AB-50"], [`qty:${key}`, "20 000"], [`order:${key}`, CHOOSE], [`qty:${key}`, "24000"]]) form.append(name, value);
    // A part whose column names two orders waits for a choice: the default does not fill it.
    assert.deepEqual(missingOrders(form), [{ key, line: "3", inLine: true }]);
    const waiting = parseInvoiceGoodsForm(form) as { error: string; field?: string };
    assert.equal(waiting.error, "Не выбран заказ у строки инвойса 3: выберите заказ в строке");
    assert.equal(waiting.field, `order:${key}`);
    const set = (name: string, values: string[]) => { form.delete(name); values.forEach(value => form.append(name, value)); };
    set(`order:${key}`, ["AB-50", "CD-12"]);
    const sent = parseInvoiceGoodsForm(form);
    assert.ok("changes" in sent);
    assert.deepEqual(sent.changes.map(change => change.kind === "add" && [change.line_number, change.order_code, change.quantity, change.price, change.transport_id]),
      [[3, "AB-50", 20000, 1.5, T1], [3, "CD-12", 24000, 1.5, T1]]);
    set(`order:${key}`, ["AB-50", ""]);
    assert.deepEqual((parseInvoiceGoodsForm(form) as { changes: { order_code: string | null }[] }).changes.map(change => change.order_code), ["AB-50", "EF-6"], "an empty part takes the default");
    set(`qty:${key}`, ["20000", "23000"]);
    const off = parseInvoiceGoodsForm(form) as { error: string; field?: string };
    assert.match(off.error, /^Строка инвойса 3: части по заказам дают 43\s000, а в инвойсе 44\s000/u);
    assert.equal(off.field, `qty:${key}`);
    set(`qty:${key}`, ["20000", "24000"]); set(`order:${key}`, ["AB-50", "AB-50"]);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /заказ AB-50 выбран у двух частей/u);
    set(`qty:${key}`, ["20000", "0"]); set(`order:${key}`, ["AB-50", "CD-12"]);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /строке инвойса 3 должно быть числом больше нуля/u);
    // Parts only in a shipment of several orders, one order per part.
    set(`qty:${key}`, ["20000", "24000"]); set(`order:${key}`, ["AB-50"]);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /Обновите страницу/u);
    form.delete("multi_order"); set(`order:${key}`, []);
    assert.match((parseInvoiceGoodsForm(form) as { error: string }).error, /Обновите страницу/u);
  });
});
