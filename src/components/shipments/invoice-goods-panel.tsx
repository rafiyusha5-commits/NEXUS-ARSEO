import { Fragment } from "react";
import { Fold } from "@/components/fold";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { InvoiceGoodsForm } from "@/components/shipments/invoice-goods-form";
import { InvoiceLineParts, type LinePart } from "@/components/shipments/invoice-line-parts";
import { applyInvoiceGoodsAction, matchInvoiceLineAction } from "@/app/shipments/invoice-goods-actions";
import { retryShipmentSourceOcrAction } from "@/app/shipments/source-document-actions";
import { withFiledKind } from "@/lib/document-extraction/filed-kind";
import { loadPermissions } from "@/lib/permissions";
import { selectAll } from "@/lib/supabase/select-all";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  actionable, goodsSummary, invoiceCurrencyOf, invoiceLinesOf, matchInvoiceLine, planInvoiceGoods,
  type CatalogProduct, type GoodsRow, type InvoiceLine, type InvoiceSource, type ManualMatch, type ShipmentLine,
} from "@/lib/shipments/invoice-goods";
import { suggestParts } from "@/lib/shipments/order-distribution";
import { readShipmentDistribution } from "@/lib/shipments/order-distribution-server";

// «Из инвойса» on the «Товары» tab (owner decision 16.12.2026): the goods of the shipment come from the supplier's invoice.
// One line folded: how many invoice lines match, change, are added, removed or not found. Open: every line with what
// confirming it does; «Подтвердить» on a line and «Подтвердить всё». A line the catalog did not find is matched by hand
// (or a new product is created first); the shipment's lines the invoice does not have are removed. In a shipment of
// several orders each added line gets its order, or is split between orders: «Распределение заказов» of the folder
// suggests the orders and quantities of each truck's lines (order-distribution.ts), the employee checks and confirms.

type Supabase = SupabaseClient;
export type InvoiceGoodsItem = ShipmentLine & { label: string };
export type InvoiceGoodsProduct = { id: string; sku: string; name: string };

const UNIT: Record<string, string> = { piece: "шт", box: "кор", layer: "слой", pallet: "пал", truck: "маш" };
const num = (value: number | null | undefined) => value === null || value === undefined ? "—" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(value);
const matchFormId = (key: string) => `invoice-match-${key.replace(/[^a-z0-9-]/giu, "-")}`;
const lineLabel = (line: InvoiceLine) => [line.sku, line.name].filter(Boolean).join(" · ");

export async function InvoiceGoodsPanel({ supabase, shipmentId, supplierId, shipmentCurrencyId, items, products, transports, editable, orderCodes = [] }: {
  supabase: Supabase; shipmentId: string; supplierId: string | null; shipmentCurrencyId: string | null;
  items: InvoiceGoodsItem[]; products: InvoiceGoodsProduct[]; transports: { id: string; sequence_no: number }[]; editable: boolean;
  /** The orders of the shipment (its project code): with two or more, every added line gets one. */
  orderCodes?: string[];
}) {
  const permissions = await loadPermissions(supabase, ["shipments.update", "documents.view", "documents.drive.view", "prices.purchase.view", "products.create",
    "source_documents.extract", "source_documents.review"] as const);
  if (!permissions["documents.view"]) return null;
  const [sources, identifiers, matches, currencies] = await Promise.all([
    supabase.from("shipment_source_extractions").select("id,document_id,shipment_transport_id,status,extracted_data,document:documents(title,type:document_types(code))")
      .eq("shipment_id", shipmentId).eq("source_kind", "invoice").in("status", ["extracted", "needs_review", "confirmed"]).order("created_at"),
    products.length ? selectAll((from, to) => supabase.from("product_identifiers").select("product_id,identifier_type,value,counterparty_id")
      .in("product_id", products.map(product => product.id)).order("id").range(from, to)) : Promise.resolve({ data: [], error: null }),
    supabase.from("shipment_invoice_line_matches").select("extraction_id,line_number,line_key,product_id").eq("shipment_id", shipmentId),
    supabase.from("currencies").select("id,code"),
  ]);
  if (sources.error || identifiers.error || matches.error) return <div className="setup-notice">Не удалось прочитать строки инвойса. Обновите страницу.</div>;
  const canPrice = Boolean(permissions["prices.purchase.view"]);
  // A transport order read as an invoice has no goods.
  const invoiceRows = (sources.data ?? []).filter(row => withFiledKind({ source_kind: "invoice", document: row.document }).source_kind === "invoice");
  const invoices: InvoiceSource[] = invoiceRows.map(row => {
    const document = Array.isArray(row.document) ? row.document[0] : row.document;
    const lines = invoiceLinesOf(row.extracted_data);
    return { extractionId: row.id, documentId: row.document_id, title: (document as { title?: string } | null)?.title ?? "Инвойс",
      transportId: row.shipment_transport_id, currency: invoiceCurrencyOf(row.extracted_data),
      // Without the right to see purchase prices the invoice's prices are neither shown nor compared.
      lines: canPrice ? lines : lines.map(line => ({ ...line, price: null, amount: null })) };
  });
  const status = new Map(invoiceRows.map(row => [row.id, row.status as string]));
  const catalog: CatalogProduct[] = products.map(product => ({ id: product.id, sku: product.sku, name: product.name,
    supplierSkus: (identifiers.data ?? []).filter(row => row.product_id === product.id && row.identifier_type === "supplier_sku" && (!supplierId || row.counterparty_id === supplierId)).map(row => row.value),
    eans: (identifiers.data ?? []).filter(row => row.product_id === product.id && (row.identifier_type === "gtin" || row.identifier_type === "unit_barcode")).map(row => row.value.replace(/\D/g, "")) }));
  const manual: ManualMatch[] = (matches.data ?? []).map(row => ({ extractionId: row.extraction_id, lineNumber: row.line_number, lineKey: row.line_key, productId: row.product_id }));
  const rows = planInvoiceGoods({ invoices, products: catalog, items, matches: manual });
  const canWrite = editable && Boolean(permissions["shipments.update"]);
  const multiOrder = orderCodes.length > 1;
  const pending = rows.filter(actionable);
  const unknown = rows.filter(row => row.kind === "unknown").length;
  const unread = invoices.filter(invoice => !invoice.lines.length);
  const currencyId = (code: string | null) => (code && currencies.data?.find(currency => currency.code === code)?.id) || shipmentCurrencyId || "";
  const currencyCode = (code: string | null) => code ?? currencies.data?.find(currency => currency.id === shipmentCurrencyId)?.code ?? "";
  const productLabel = (productId: string | null) => { const product = products.find(row => row.id === productId); return product ? `${product.sku} · ${product.name}` : "—"; };
  const truckLabel = (transportId: string | null) => { const truck = transports.find(row => row.id === transportId); return truck ? `Автомобиль №${truck.sequence_no}` : "Вся поставка"; };
  const scopes = [...new Set(rows.map(row => row.transportId))];

  // The orders and quantities of the lines to add, from «Распределение заказов» (read only when there are such lines).
  const toAdd = rows.filter((row): row is Extract<GoodsRow, { kind: "add" }> => row.kind === "add");
  const distribution = canWrite && multiOrder && toAdd.length && permissions["documents.drive.view"] ? await readShipmentDistribution(supabase, shipmentId, orderCodes) : null;
  const suggested = new Map<string, LinePart[]>();
  if (distribution && "trucks" in distribution) {
    const productOf = (row: { sku: string; name: string }) => {
      const match = matchInvoiceLine({ number: 0, sku: row.sku, ean: "", name: row.name, quantity: 1, unit: "", price: null, amount: null, certain: true }, catalog);
      return "id" in match ? match.id : null;
    };
    for (const scope of scopes) {
      const number = scope ? transports.find(truck => truck.id === scope)?.sequence_no : distribution.trucks.length === 1 ? distribution.trucks[0].number : undefined;
      const truck = distribution.trucks.find(block => block.number === number);
      if (!truck) continue;
      // Every line of the truck's invoices, added or not, in invoice order: lines and rows of a product pair in order.
      const lines = rows.filter(row => row.transportId === scope).flatMap(row => row.kind === "unknown" || row.kind === "remove" || !row.source || !row.productId ? []
        : row.lines.map(line => ({ key: `${row.source!.extractionId}:${line.number}`, productId: row.productId!, quantity: line.quantity ?? 0,
          order: invoices.findIndex(invoice => invoice.extractionId === row.source!.extractionId) * 100000 + line.number })))
        .sort((a, b) => a.order - b.order);
      const parts = suggestParts(lines, truck, productOf);
      for (const row of toAdd.filter(row => row.transportId === scope)) {
        const found = parts.get(`${row.source.extractionId}:${row.lines[0].number}`);
        if (found) suggested.set(row.key, found.map(part => ({ order: part.orders.length === 1 ? part.orders[0] : "", quantity: part.quantity,
          choices: part.orders.length > 1 ? part.orders : undefined,
          hint: `по распределению ${num(part.amount)}${truck.unit ? ` ${truck.unit}` : ""}${part.orders.length > 1 ? ` · «${part.label}»: выберите заказ` : ""}` })));
      }
    }
  }
  const summary = invoices.length ? rows.length ? goodsSummary(rows) : "строки инвойса не прочитаны" : "инвойса нет";
  const alert = pending.length ? <span className="doc-check-state doc-check-warning">к подтверждению: {pending.length}</span>
    : unknown ? <span className="doc-check-state doc-check-error">не найдено: {unknown}</span> : undefined;

  const hidden = (row: GoodsRow) => {
    if (!actionable(row)) return null;
    const fields: [string, string][] = [["kind", row.kind]];
    if (row.kind === "remove") fields.push(["item", row.item.id], ["seen_quantity", String(row.item.quantity)]);
    else {
      fields.push(["extraction", row.source.extractionId], ["currency", currencyId(row.source.currency)]);
      if (row.kind === "add") fields.push(["product", row.productId], ["transport", row.source.transportId ?? ""], ["uom", row.uom]);
      else fields.push(["item", row.item.id], ["seen_quantity", String(row.item.quantity)], ["seen_price", row.item.price === null ? "" : String(row.item.price)]);
    }
    return <><input type="hidden" name="row" value={row.key}/>{fields.map(([name, value]) => <input key={name} type="hidden" name={`${name}:${row.key}`} value={value}/>)}</>;
  };
  const inputs = (row: Extract<GoodsRow, { kind: "add" | "update" }>) => <div className="invoice-goods-inputs">
    {row.kind === "add" && multiOrder
      ? <InvoiceLineParts rowKey={row.key} unit={UNIT[row.uom] ?? row.uom} total={row.quantity} orderCodes={orderCodes}
          initial={suggested.get(row.key) ?? [{ order: "", quantity: row.quantity }]}/>
      : <label className="document-quantity-input"><input name={`qty:${row.key}`} defaultValue={row.quantity} inputMode="decimal" aria-label="Количество"/>{UNIT[row.uom] ?? row.uom}</label>}
    {canPrice && <label className="document-quantity-input"><input name={`price:${row.key}`} defaultValue={row.price ?? ""} inputMode="decimal" aria-label="Цена за единицу"/>{currencyCode(row.source.currency)}</label>}
  </div>;
  const describe = (row: GoodsRow) => {
    switch (row.kind) {
      case "add": return <><strong>добавится</strong><small>найден по: {row.by}{row.several && multiOrder ? " · своя строка: укажите заказ" : ""}</small></>;
      case "update": return <><strong>изменится</strong><small>было {num(row.item.quantity)} {UNIT[row.item.uom] ?? row.item.uom}{canPrice ? ` · ${num(row.item.price)}` : ""} → станет {num(row.quantity)}{canPrice && row.price !== null ? ` · ${num(row.price)}` : ""}</small></>;
      case "same": return <><strong>совпадает</strong><small>{row.items ? `по заказам: ${row.items.map(item => `${item.orderCode ?? "без заказа"} ${num(item.quantity)}`).join(", ")}` : `найден по: ${row.by}`}</small></>;
      case "remove": return <><strong>удалится</strong><small>нет в инвойсе</small></>;
      case "locked": return <><strong>вручную</strong><small>{row.reason}</small></>;
      case "unknown": return <><strong>не найден</strong><small>{row.reason}</small></>;
    }
  };

  return <Fold id="shipment.invoice-goods" open={pending.length > 0 || unknown > 0} defaultOpen={pending.length > 0 || unknown > 0}
    title="Товары из инвойса" summary={summary} alert={alert}>
    <section className="invoice-goods" id="invoice-goods">
      <p className="form-help">Товары поставки берутся из инвойса поставщика: строки инвойса заменяют позиции поставки. Проверьте строку с оригиналом и нажмите «Подтвердить» или подтвердите всё сразу. «Вн расчеты» — только для сверки.</p>
      {distribution && "trucks" in distribution && suggested.size > 0 && <p className="form-help">Заказы и количества строк подставлены из таблицы «{distribution.name}»: проверьте их перед подтверждением. Где в таблице один столбец на два заказа, выберите заказ в строке.</p>}
      {distribution && "error" in distribution && <p className="form-help">Таблица распределения заказов не прочитана ({distribution.error}): заказы выберите вручную.</p>}
      {!invoices.length && <p className="form-help">В поставке нет прочитанного инвойса: загрузите его на вкладке «Документы» — Nexus сам его прочитает.</p>}
      {unread.length > 0 && <div className="invoice-goods-unread">{unread.map(invoice => <div key={invoice.extractionId} className="shipment-row">
        <div><strong>{invoice.title}</strong><small>строки товаров не прочитаны{status.get(invoice.extractionId) === "confirmed" ? " · реквизиты подтверждены, при повторном чтении их нужно будет подтвердить снова" : ""}</small></div>
        {permissions["source_documents.extract"] && (status.get(invoice.extractionId) !== "confirmed" || permissions["source_documents.review"]) && <form action={retryShipmentSourceOcrAction}>
          <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={invoice.documentId}/><input type="hidden" name="return_tab" value="items"/>
          <PendingSubmitButton className="ghost compact" pendingText="Читаем…">Прочитать строки</PendingSubmitButton></form>}
      </div>)}</div>}
      {rows.length > 0 && <InvoiceGoodsForm action={applyInvoiceGoodsAction}>
        <input type="hidden" name="shipment_id" value={shipmentId}/>
        {canWrite && pending.length > 0 && <div className="invoice-goods-bar">
          <PendingSubmitButton className="primary compact" name="apply" value="*" pendingText="Записываем…">Подтвердить всё ({pending.length})</PendingSubmitButton>
          {multiOrder && pending.some(row => row.kind === "add") && <label className="invoice-goods-order">Заказ по умолчанию
            <select name="order_default" defaultValue=""><option value="">не выбран</option>{orderCodes.map(code => <option key={code} value={code}>{code}</option>)}</select></label>}
          <small>Строки «не найден» и «вручную» не меняются.{multiOrder ? " Заказ по умолчанию подставится в строки, где заказ не выбран. Если заказы разные, выберите их в строках, а этот можно не выбирать." : ""}</small></div>}
        {multiOrder && <input type="hidden" name="multi_order" value="1"/>}
        <div className="table-wrap"><table className="data-table invoice-goods-table">
          <thead><tr><th>Строка инвойса</th><th>Товар в Nexus</th><th>Кол-во{canPrice ? " · цена" : ""}</th><th>Что будет</th><th></th></tr></thead>
          <tbody>{scopes.map(scope => <Fragment key={scope ?? "-"}>
            {scopes.length > 1 && <tr className="invoice-goods-scope"><th colSpan={5}>{truckLabel(scope)}</th></tr>}
            {rows.filter(row => row.transportId === scope).map(row => <tr key={row.key} className={`invoice-goods-${row.kind}`}>
              <td>{row.kind === "unknown" ? <><strong>{lineLabel(row.line)}</strong><small>{row.source.title} · строка {row.line.number}{row.line.certain ? "" : " · плохо читается"}</small></>
                : "lines" in row && row.lines.length ? <><strong>{row.lines.map(lineLabel).join("; ")}</strong><small>{row.source?.title} · {row.lines.length > 1 ? `строки ${row.lines.map(line => line.number).join(", ")}` : `строка ${row.lines[0].number}`}{row.lines.some(line => !line.certain) ? " · плохо читается" : ""}</small></>
                : <small>нет в инвойсе</small>}</td>
              <td>{row.kind === "unknown" ? canWrite ? <div className="invoice-goods-match">
                  <select form={matchFormId(row.key)} name="product_id" required defaultValue="" aria-label="Товар для строки инвойса"><option value="">Выберите товар</option>{products.map(product => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</select>
                  <button className="ghost compact" type="submit" form={matchFormId(row.key)}>Сопоставить</button>
                  {permissions["products.create"] && <a className="ghost button-link compact" href={`/products?${new URLSearchParams({ name_ru: row.line.name, ...(row.line.sku ? { supplier_sku: row.line.sku } : {}), ...(row.line.ean ? { gtin: row.line.ean } : {}), ...(supplierId ? { manufacturer_id: supplierId } : {}), return_shipment: shipmentId })}#new-product`}>Завести новый</a>}
                </div> : "—"
                : row.kind === "remove" || (row.kind === "locked" && row.item && !row.lines.length) ? (row.item ? items.find(item => item.id === row.item!.id)?.label : "—") : productLabel(row.productId)}</td>
              <td>{row.kind === "add" || row.kind === "update" ? canWrite ? inputs(row) : <>{num(row.quantity)} {UNIT[row.uom] ?? row.uom}</>
                : row.kind === "unknown" ? <>{num(row.line.quantity)} {row.line.unit}{canPrice && row.line.price !== null ? ` · ${num(row.line.price)}` : ""}</>
                : row.kind === "same" && row.items ? <>{num(row.items.reduce((sum, item) => sum + item.quantity, 0))} {UNIT[row.item.uom] ?? row.item.uom}</>
                : row.kind === "remove" || row.kind === "same" ? <>{num(row.item.quantity)} {UNIT[row.item.uom] ?? row.item.uom}</>
                : <>{num(row.quantity ?? row.item?.quantity)}{row.item ? ` ${UNIT[row.item.uom] ?? row.item.uom}` : ""}</>}</td>
              <td>{describe(row)}</td>
              <td>{canWrite && actionable(row) && <>{hidden(row)}<PendingSubmitButton className={row.kind === "remove" ? "ghost compact danger-text" : "ghost compact"} name="apply" value={row.key} pendingText="…">Подтвердить</PendingSubmitButton></>}</td>
            </tr>)}
          </Fragment>)}</tbody>
        </table></div>
      </InvoiceGoodsForm>}
      {/* A form may not sit inside another: each «Сопоставить» submits its own small form through the form attribute. */}
      {canWrite && rows.map(row => row.kind === "unknown" && <form key={row.key} id={matchFormId(row.key)} action={matchInvoiceLineAction} hidden>
        <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="extraction_id" value={row.source.extractionId}/>
        <input type="hidden" name="line_number" value={row.line.number}/><input type="hidden" name="line_key" value={row.lineKey}/>
        <input type="hidden" name="supplier_sku" value={row.line.sku}/>
      </form>)}
    </section>
  </Fold>;
}
