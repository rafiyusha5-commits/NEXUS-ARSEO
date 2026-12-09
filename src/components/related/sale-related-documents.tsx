import Link from "next/link";
import { Fold } from "@/components/fold";
import { loadPermissions } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { foldOpen } from "@/lib/ui/folds";
import { foldState } from "@/lib/ui/folds-server";
import { groupSaleSources, paymentBalance, quantityText, saleDate, type SaleSourceLine } from "@/lib/related/rules";
import { RelatedChain, RelatedTable, relatedDay, relatedMoney, type ChainStep } from "./related-parts";
import { loadRelatedFiles, RelatedFilesTable, type FileSource } from "./related-files";
import { loadSaleDocumentTypes, SaleDocumentUpload } from "./sale-document-upload";

// «Связанные документы» of a customer order (owner decision 09.12.2026): where the goods came from, the stock
// movements, the money, letters and returns, and the files, with a link to each. Nothing is changed here.

type SaleInfo = {
  id: string; sale_number: string; status: string; contract_id: string | null; currency: string | null;
  historical_shipment_date: string | null; shipped_at: string | null; planned_shipment_date: string | null;
};

const one = <T,>(value: T | T[] | null | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;
const localName = (value: unknown) => value && typeof value === "object" ? String((value as Record<string, unknown>).ru ?? (value as Record<string, unknown>).en ?? "—") : "—";
const counterparty = (value: unknown) => { const row = one(value as { short_name?: string | null; legal_name?: string | null } | null); return row ? row.short_name || row.legal_name || null : null; };
const movementNames: Record<string, string> = { issue: "Списание по заказу", receipt: "Приход", transfer: "Перемещение", write_off: "Списание", adjustment: "Корректировка", customer_return: "Возврат покупателя" };
const reservationNames: Record<string, string> = { active: "в резерве", fulfilled: "отгружено" };
const letterNames: Record<string, string> = { draft: "черновик", approved: "утверждено", sent: "отправлено", accepted: "принято клиентом", rejected: "отклонено", cancelled: "отменено" };
const returnNames: Record<string, string> = { quarantine: "на проверке", closed: "закрыт", cancelled: "отменён" };

export async function SaleRelatedDocuments({ sale, itemIds, orderTotal }: { sale: SaleInfo; itemIds: string[]; orderTotal: number }) {
  const supabase = await createClient();
  const folds = await foldState();
  const permissions = await loadPermissions(supabase, ["finance.view", "receivables.view"] as const);
  const none = Promise.resolve({ data: [] as never[], error: null });
  const [reservations, movements, payments, letters, returns, contract, types] = await Promise.all([
    itemIds.length ? supabase.from("inventory_reservations")
      .select("id,quantity,status,balance:inventory_balances(uom),sale_item:sale_items(product:products(internal_sku,name)),batch:inventory_batches(id,batch_number,expiry_date,item:shipment_items(shipment:shipments(id,shipment_number,supplier:counterparties!shipments_supplier_id_fkey(short_name,legal_name))))")
      .in("sale_item_id", itemIds).in("status", ["active", "fulfilled"]).order("created_at") : none,
    supabase.from("inventory_movements")
      .select("id,movement_type,quantity,uom,created_at,is_reversal,batch:inventory_batches(id,batch_number),from_warehouse:warehouses!inventory_movements_from_warehouse_id_fkey(code),to_warehouse:warehouses!inventory_movements_to_warehouse_id_fkey(code)")
      .eq("sale_id", sale.id).order("created_at").order("id"),
    supabase.from("bank_statement_lines").select("id,doc_number,doc_date,amount,currency:currencies(code)").eq("sale_id", sale.id).eq("status", "matched").order("doc_date"),
    supabase.from("guarantee_letters").select("id,letter_number,status,created_at").eq("sale_id", sale.id).order("created_at"),
    supabase.from("customer_returns").select("id,return_number,status,received_at").eq("sale_id", sale.id).order("received_at"),
    sale.contract_id ? supabase.from("contracts").select("id,number").eq("id", sale.contract_id).maybeSingle() : Promise.resolve({ data: null }),
    loadSaleDocumentTypes(supabase),
  ]);

  const lines: SaleSourceLine[] = ((reservations.data ?? []) as Array<{ id: string; quantity: number; status: string; balance: unknown; sale_item: unknown; batch: unknown }>).map(row => {
    const batch = one(row.batch as { id: string; batch_number: string; expiry_date: string | null; item: unknown } | null);
    const shipment = one(one(batch?.item as { shipment: unknown } | null)?.shipment as { id: string; shipment_number: string; supplier: unknown } | null);
    const product = one(one(row.sale_item as { product: unknown } | null)?.product as { internal_sku: string; name: unknown } | null);
    return {
      reservationId: row.id, status: row.status, quantity: Number(row.quantity), uom: one(row.balance as { uom: string } | null)?.uom ?? "piece",
      product: product ? `${product.internal_sku} · ${localName(product.name)}` : "—",
      batch: batch ? { id: batch.id, number: batch.batch_number, expiry: batch.expiry_date } : null,
      shipment: shipment ? { id: shipment.id, number: shipment.shipment_number, supplier: counterparty(shipment.supplier) } : null,
    };
  });
  const groups = groupSaleSources(lines);
  const shipments = groups.flatMap(group => group.shipment ? [group.shipment] : []);
  const batchCount = new Set(lines.flatMap(line => line.batch ? [line.batch.id] : [])).size;
  const moves = (movements.data ?? []) as Array<{ id: string; movement_type: string; quantity: number; uom: string; created_at: string; is_reversal: boolean; batch: unknown; from_warehouse: unknown; to_warehouse: unknown }>;
  const issues = moves.filter(move => move.movement_type === "issue" && !move.is_reversal);
  const paid = ((payments.data ?? []) as Array<{ id: string; doc_number: string | null; doc_date: string; amount: number; currency: unknown }>)
    .map(row => ({ ...row, amount: Number(row.amount), currency: one(row.currency as { code: string } | null)?.code ?? null }));
  const money = paymentBalance(orderTotal, sale.currency, paid);
  const letterRows = (letters.data ?? []) as Array<{ id: string; letter_number: string; status: string; created_at: string }>;
  const returnRows = (returns.data ?? []) as Array<{ id: string; return_number: string; status: string; received_at: string }>;
  const contractRow = contract.data as { id: string; number: string } | null;
  const shippedOn = sale.status === "shipped" ? saleDate(sale) : null;
  const moneyVisible = permissions["finance.view"] || permissions["receivables.view"];

  const fileSources: FileSource[] = [
    { entityType: "sale", id: sale.id, label: "этот заказ" },
    ...shipments.map(shipment => ({ entityType: "shipment" as const, id: shipment.id, label: `поставка ${shipment.number}`, href: `/shipments/${shipment.id}?tab=documents` })),
    ...(contractRow ? [{ entityType: "contract" as const, id: contractRow.id, label: `договор № ${contractRow.number}` }] : []),
  ];
  const files = await loadRelatedFiles(supabase, fileSources);
  const own = files.rows.filter(row => row.source.entityType === "sale").length;

  const steps: ChainStep[] = [
    shipments.length === 1
      ? { label: "Поставка", value: shipments[0].number, note: shipments[0].supplier ?? "от поставщика", href: `/shipments/${shipments[0].id}` }
      : { label: "Поставки", value: shipments.length ? `${shipments.length} поставки` : "нет", note: shipments.length ? shipments.map(item => item.number).join(", ") : lines.length ? "товар без поставки" : "товар ещё не подобран" },
    { label: "Партии на складе", value: batchCount ? `${batchCount} ${batchCount === 1 ? "партия" : "партий"}` : "нет", note: lines.length ? quantityText(lines) : "резерва нет", href: `?tab=shipping` },
    { label: "Заказ покупателя", value: sale.sale_number, note: "вы здесь", current: true },
    { label: "Отгрузка со склада", value: shippedOn ? relatedDay(shippedOn) : "не отгружен", note: issues.length ? `${issues.length} списаний · ${quantityText(issues)}` : "списаний нет", href: `?tab=shipping` },
    moneyVisible
      ? { label: "Оплата", value: relatedMoney(money.paid, sale.currency), note: `из ${relatedMoney(orderTotal, sale.currency)} · остаток ${relatedMoney(money.left)}`, href: `?tab=payment`, tone: shippedOn && money.left > 0 ? "warning" : undefined }
      : { label: "Оплата", value: "—", note: "видна с правом финансов", href: `?tab=payment` },
    { label: "Возвраты", value: returnRows.length ? String(returnRows.length) : "нет", note: returnRows.map(row => row.return_number).join(", ") || "—", href: `?tab=returns` },
  ];

  return <>
    <RelatedChain title="Цепочка заказа" help="От поставки, из которой пришёл товар, до оплаты и возвратов. Каждое звено открывается нажатием." steps={steps}/>

    <Fold id="sale.related.sources" defaultOpen open={foldOpen(folds, "sale.related.sources", true)} eyebrow="Связанные документы" title="Откуда товар"
      summary={lines.length ? `${shipments.length ? `${shipments.length} ${shipments.length === 1 ? "поставка" : "поставки"}` : "без поставки"} · ${batchCount} ${batchCount === 1 ? "партия" : "партий"} · ${quantityText(lines)}` : "товар ещё не зарезервирован"}>
      <RelatedTable head={["Поставка", "Товар", "Партия · срок", "Количество", "Состояние"]} empty="Товар ещё не зарезервирован: партии появятся после резерва.">
        {groups.flatMap(group => group.lines.map(line => <tr key={line.reservationId}>
          <td>{line.shipment ? <Link href={`/shipments/${line.shipment.id}`}>{line.shipment.number}</Link> : <span className="related-muted">без поставки</span>}{line.shipment?.supplier && <small>{line.shipment.supplier}</small>}</td>
          <td>{line.product}</td>
          <td>{line.batch ? <><Link href={`/inventory/${line.batch.id}`}>{line.batch.number}</Link> · до {relatedDay(line.batch.expiry)}</> : "—"}</td>
          <td className="related-num">{quantityText([line])}</td>
          <td><span className={`related-tag${line.status === "fulfilled" ? " ok" : ""}`}>{reservationNames[line.status] ?? line.status}</span></td>
        </tr>))}
      </RelatedTable>
    </Fold>

    <Fold id="sale.related.stock" defaultOpen open={foldOpen(folds, "sale.related.stock", true)} eyebrow="Связанные документы" title="Склад"
      summary={moves.length ? `${moves.length} ${moves.length === 1 ? "движение" : "движений"}${shippedOn ? ` · отгрузка ${relatedDay(shippedOn)}` : ""}` : "движений по заказу нет"}>
      <RelatedTable head={["Операция", "Партия", "Склад", "Количество", "Внесено"]} empty="По заказу ещё не было складских движений.">
        {moves.map(move => {
          const batch = one(move.batch as { id: string; batch_number: string } | null);
          const warehouse = one((move.from_warehouse ?? move.to_warehouse) as { code: string } | null);
          return <tr key={move.id}>
            <td>{move.is_reversal ? "Сторно: " : ""}{movementNames[move.movement_type] ?? move.movement_type}</td>
            <td>{batch ? <Link href={`/inventory/${batch.id}`}>{batch.batch_number}</Link> : "—"}</td>
            <td>{warehouse?.code ?? "—"}</td>
            <td className="related-num">{quantityText([{ quantity: Number(move.quantity), uom: move.uom }])}</td>
            <td>{relatedDay(move.created_at)}</td>
          </tr>;
        })}
      </RelatedTable>
      {sale.historical_shipment_date && <p className="form-help">Продажа проведена задним числом: дата отгрузки {relatedDay(sale.historical_shipment_date)}, в колонке «Внесено» — день, когда движение записали в Nexus.</p>}
    </Fold>

    <Fold id="sale.related.money" defaultOpen open={foldOpen(folds, "sale.related.money", true)} eyebrow="Связанные документы" title="Деньги"
      summary={moneyVisible ? `сумма ${relatedMoney(orderTotal, sale.currency)} · оплачено ${relatedMoney(money.paid)} · остаток ${relatedMoney(money.left)}` : "видны с правом финансов или дебиторки"}>
      {moneyVisible ? <>
        <RelatedTable head={["Документ", "Дата", "Сумма"]}>
          <tr><td><Link href="?tab=payment">Сумма заказа</Link></td><td>{shippedOn ? `долг с ${relatedDay(shippedOn)}` : "долга ещё нет: заказ не отгружен"}</td><td className="related-num">{relatedMoney(orderTotal, sale.currency)}</td></tr>
          {paid.map(row => <tr key={row.id}><td><Link href="/finance/bank">Оплата{row.doc_number ? ` · п/п № ${row.doc_number}` : ""}</Link></td><td>{relatedDay(row.doc_date)}</td><td className="related-num">−{relatedMoney(row.amount, row.currency)}</td></tr>)}
          <tr className="related-total"><td>Остаток по заказу</td><td/><td className="related-num">{relatedMoney(money.left, sale.currency)}</td></tr>
        </RelatedTable>
        <p className="form-help">Здесь оплаты, привязанные к этому заказу. Оплаты клиента без привязки к заказу и общий долг — во вкладке «Оплата» и в <Link href="/finance/receivables">дебиторке</Link>.{money.otherCurrency ? ` Оплат в другой валюте: ${money.otherCurrency}, они в остатке не учтены.` : ""}</p>
      </> : <p className="form-help">Оплаты и долг видны с правом финансов или дебиторки.</p>}
    </Fold>

    <Fold id="sale.related.letters" defaultOpen={false} open={foldOpen(folds, "sale.related.letters", false)} eyebrow="Связанные документы" title="Письма и возвраты"
      summary={letterRows.length || returnRows.length ? `гарантийных писем: ${letterRows.length} · возвратов: ${returnRows.length}` : "гарантийных писем и возвратов нет"}>
      <RelatedTable head={["Документ", "Дата", "Состояние"]} empty="Гарантийных писем и возвратов по заказу нет.">
        {letterRows.map(row => <tr key={row.id}><td><Link href="?tab=documents">Гарантийное письмо {row.letter_number}</Link></td><td>{relatedDay(row.created_at)}</td><td>{letterNames[row.status] ?? row.status}</td></tr>)}
        {returnRows.map(row => <tr key={row.id}><td><Link href="?tab=returns">Возврат {row.return_number}</Link></td><td>{relatedDay(row.received_at)}</td><td>{returnNames[row.status] ?? row.status}</td></tr>)}
      </RelatedTable>
    </Fold>

    <Fold id="sale.related.files" defaultOpen open={foldOpen(folds, "sale.related.files", true)} eyebrow="Связанные документы" title="Файлы"
      summary={files.visible ? `${own} к заказу${files.rows.length - own ? ` · ${files.rows.length - own} поставки и договора` : ""}` : "видны с правом просмотра документов"}>
      <RelatedFilesTable files={files} upload={files.canCreate && <SaleDocumentUpload saleId={sale.id} types={types} returnTab="related"/>}/>
    </Fold>
  </>;
}

/** «Файлы заказа» in the «Документы» tab: only the files attached to the order itself, with the upload form. */
export async function SaleOrderFiles({ saleId, saleNumber }: { saleId: string; saleNumber: string }) {
  const supabase = await createClient();
  const [files, types] = await Promise.all([loadRelatedFiles(supabase, [{ entityType: "sale", id: saleId, label: "этот заказ" }]), loadSaleDocumentTypes(supabase)]);
  return <section className="panel admin-section">
    <div className="panel-heading"><div><p className="eyebrow">Документы заказа</p><h2>Файлы заказа</h2></div><span className="page-count">{files.rows.length}</span></div>
    <p className="form-help">Накладные, ЭСФ, СНТ, счета и акты по заказу {saleNumber}. Файлы поставок, из которых пришёл товар, — во вкладке «<Link href="?tab=related">Связанные документы</Link>».</p>
    <RelatedFilesTable files={files} upload={files.canCreate && <SaleDocumentUpload saleId={saleId} types={types} returnTab="documents"/>}/>
  </section>;
}
