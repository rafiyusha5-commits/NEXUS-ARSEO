import Link from "next/link";
import { Fold } from "@/components/fold";
import { loadPermissions } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { foldOpen } from "@/lib/ui/folds";
import { foldState } from "@/lib/ui/folds-server";
import { groupShipmentSales, quantityText, saleDate, type Quantity, type ShipmentReservation } from "@/lib/related/rules";
import { RelatedChain, RelatedTable, relatedDay, relatedMoney, type ChainStep } from "./related-parts";
import { loadRelatedFiles, RelatedFilesTable, type FileSource } from "./related-files";

// «Связанные документы» of a shipment (owner decision 09.12.2026): the orders its goods went to, the batches and what is
// left of them, the expenses, the trucks and the files, with a link to each. The same links as the shipment report
// («Итоги поставки»), read with the employee's rights. Nothing is changed here.

type Transport = { id: string; sequence_no: number; status: string; planned_loading_date: string | null; planned_arrival_date: string | null; vehicle_plate: string | null; carrier_name: string | null };

const one = <T,>(value: T | T[] | null | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;
const localName = (value: unknown) => value && typeof value === "object" ? String((value as Record<string, unknown>).ru ?? (value as Record<string, unknown>).en ?? "—") : "—";
const counterparty = (value: unknown) => { const row = one(value as { short_name?: string | null; legal_name?: string | null } | null); return row ? row.short_name || row.legal_name || null : null; };
const transportNames: Record<string, string> = { planned: "запланирован", loading: "на загрузке", in_transit: "в пути", at_customs: "на таможне", arrived: "прибыл", unloaded: "разгружен", cancelled: "отменён" };
const saleNames: Record<string, string> = { draft: "черновик", confirmed: "подтверждён", reserved: "в резерве", shipped: "отгружен", cancelled: "отменён" };
const batchNames: Record<string, string> = { available: "доступна", quarantine: "карантин", blocked: "заблокирована", expired: "просрочена", written_off: "списана", depleted: "закончилась" };
const expenseNames: Record<string, string> = { goods_cost: "Стоимость товара", transport: "Перевозка", logistics: "Логистика", broker_fee: "Брокер", customs_duty: "Пошлина", tax: "НДС", stickering: "Стикеровка", marking: "Маркировка", bank_fee: "Банк", promo: "Промо", return: "Возврат", other: "Прочее" };
const CUSTOMS = new Set(["broker_fee", "customs_duty", "tax"]);

export async function ShipmentRelatedDocuments({ shipmentId, itemIds, transports, receivedTransportIds }: { shipmentId: string; itemIds: string[]; transports: Transport[]; receivedTransportIds: string[] }) {
  const supabase = await createClient();
  const folds = await foldState();
  const permissions = await loadPermissions(supabase, ["inventory.view", "sales.view", "finance.view"] as const);
  const none = Promise.resolve({ data: [] as never[], error: null });
  const [{ data: shipment }, { data: batchRows }, expensesResult] = await Promise.all([
    supabase.from("shipments").select("id,shipment_number,contract_id,supplier:counterparties!shipments_supplier_id_fkey(short_name,legal_name),customer:counterparties!shipments_customer_id_fkey(short_name,legal_name)").eq("id", shipmentId).maybeSingle(),
    permissions["inventory.view"] && itemIds.length
      ? supabase.from("inventory_batches").select("id,batch_number,expiry_date,status,product:products(internal_sku,name)").in("source_shipment_item_id", itemIds).order("expiry_date")
      : none,
    permissions["finance.view"] ? supabase.from("expenses").select("id,expense_type,amount,incurred_at,is_planned,currency:currencies(code)").eq("shipment_id", shipmentId).order("incurred_at") : none,
  ]);
  if (!shipment) return null;
  const batches = (batchRows ?? []) as Array<{ id: string; batch_number: string; expiry_date: string | null; status: string; product: unknown }>;
  const batchIds = batches.map(batch => batch.id);
  const [balances, reservations, contract] = await Promise.all([
    batchIds.length ? supabase.from("inventory_balances").select("batch_id,uom,quantity_on_hand,quantity_reserved").in("batch_id", batchIds) : none,
    batchIds.length && permissions["sales.view"]
      ? supabase.from("inventory_reservations").select("batch_id,quantity,status,balance:inventory_balances(uom),sale_item:sale_items(sale:sales(id,sale_number,status,planned_shipment_date,historical_shipment_date,shipped_at,customer:counterparties(short_name,legal_name)))").in("batch_id", batchIds).in("status", ["active", "fulfilled"])
      : none,
    shipment.contract_id ? supabase.from("contracts").select("id,number").eq("id", shipment.contract_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const stock = new Map<string, { onHand: Quantity[]; reserved: Quantity[] }>();
  for (const row of (balances.data ?? []) as Array<{ batch_id: string; uom: string; quantity_on_hand: number; quantity_reserved: number }>) {
    const entry = stock.get(row.batch_id) ?? { onHand: [], reserved: [] };
    entry.onHand.push({ quantity: Number(row.quantity_on_hand), uom: row.uom });
    entry.reserved.push({ quantity: Number(row.quantity_reserved), uom: row.uom });
    stock.set(row.batch_id, entry);
  }
  const reservationRows: ShipmentReservation[] = ((reservations.data ?? []) as Array<{ batch_id: string; quantity: number; status: string; balance: unknown; sale_item: unknown }>).map(row => {
    const sale = one(one(row.sale_item as { sale: unknown } | null)?.sale as { id: string; sale_number: string; status: string; planned_shipment_date: string | null; historical_shipment_date: string | null; shipped_at: string | null; customer: unknown } | null);
    return {
      batchId: row.batch_id, status: row.status, quantity: Number(row.quantity), uom: one(row.balance as { uom: string } | null)?.uom ?? "piece",
      sale: sale ? { id: sale.id, number: sale.sale_number, status: sale.status, customer: counterparty(sale.customer), date: saleDate(sale) } : null,
    };
  });
  const sales = groupShipmentSales(reservationRows);
  const expenses = ((expensesResult.data ?? []) as Array<{ id: string; expense_type: string; amount: number; incurred_at: string; is_planned: boolean; currency: unknown }>)
    .map(row => ({ ...row, amount: Number(row.amount), currency: one(row.currency as { code: string } | null)?.code ?? null }));
  const expenseTotals = new Map<string, number>();
  for (const expense of expenses.filter(row => !row.is_planned)) expenseTotals.set(expense.currency ?? "", (expenseTotals.get(expense.currency ?? "") ?? 0) + expense.amount);
  const expenseSummary = [...expenseTotals].map(([currency, sum]) => relatedMoney(sum, currency)).join(" + ");
  const customs = expenses.filter(row => CUSTOMS.has(row.expense_type)).length;
  const contractRow = contract.data as { id: string; number: string } | null;
  const partner = counterparty(shipment.supplier) ?? counterparty(shipment.customer);
  const liveTransports = transports.filter(transport => transport.status !== "cancelled");
  const received = new Set(receivedTransportIds);
  const onHandAll = [...stock.values()].flatMap(entry => entry.onHand).filter(row => row.quantity > 0);

  const fileSources: FileSource[] = [
    { entityType: "shipment", id: shipment.id, label: "эта поставка" },
    ...transports.map(transport => ({ entityType: "shipment_transport" as const, id: transport.id, label: `автомобиль №${transport.sequence_no}`, href: "?tab=delivery" })),
    ...(contractRow ? [{ entityType: "contract" as const, id: contractRow.id, label: `договор № ${contractRow.number}` }] : []),
  ];
  const files = await loadRelatedFiles(supabase, fileSources);
  const own = files.rows.filter(row => row.source.entityType === "shipment").length;

  const steps: ChainStep[] = [
    { label: contractRow ? "Договор" : "Поставщик", value: contractRow ? `№ ${contractRow.number}` : partner ?? "не указан", note: contractRow ? partner ?? undefined : "договор не привязан" },
    { label: "Поставка", value: shipment.shipment_number, note: "вы здесь", current: true },
    { label: "Машины", value: liveTransports.length ? String(liveTransports.length) : "нет", note: liveTransports.length ? `принято ${liveTransports.filter(transport => received.has(transport.id)).length} из ${liveTransports.length}` : "автомобили не добавлены", href: "?tab=delivery" },
    permissions["inventory.view"]
      ? { label: "Приход на склад", value: batches.length ? `${batches.length} ${batches.length === 1 ? "партия" : "партий"}` : "нет", note: batches.length ? `остаток ${quantityText(onHandAll)}` : "товар ещё не принят", href: "?tab=quantities" }
      : { label: "Приход на склад", value: "—", note: "виден с правом склада" },
    permissions["sales.view"]
      ? { label: "Заказы покупателей", value: sales.rows.length ? String(sales.rows.length) : "нет", note: sales.rows.length ? `${sales.customers} ${sales.customers === 1 ? "клиент" : "клиентов"} · отгружено ${sales.rows.filter(row => row.shipped).length}` : "товар ещё не продан" }
      : { label: "Заказы покупателей", value: "—", note: "видны с правом продаж" },
  ];

  return <>
    <RelatedChain title="Цепочка поставки" help="От договора с поставщиком до заказов покупателей, в которые ушёл товар. Каждое звено открывается нажатием." steps={steps}/>

    <Fold id="shipment.related.sales" defaultOpen open={foldOpen(folds, "shipment.related.sales", true)} eyebrow="Связанные документы" title="Куда ушёл товар"
      summary={permissions["sales.view"] ? sales.rows.length ? `${sales.rows.length} ${sales.rows.length === 1 ? "заказ" : "заказов"} · ${sales.customers} ${sales.customers === 1 ? "клиент" : "клиентов"}` : "заказов с товаром этой поставки нет" : "видно с правом продаж"}>
      {permissions["sales.view"] ? <>
        <RelatedTable head={["Заказ", "Клиент", "Дата", "Количество", "Партий", "Состояние"]} empty="Товар этой поставки ещё не зарезервирован и не отгружен.">
          {sales.rows.map(row => <tr key={row.sale.id}>
            <td><Link href={`/sales/${row.sale.id}?tab=related`}>{row.sale.number}</Link></td>
            <td>{row.sale.customer ?? "—"}</td>
            <td>{relatedDay(row.sale.date)}</td>
            <td className="related-num">{quantityText(row.quantities)}</td>
            <td className="related-num">{row.batches}</td>
            <td><span className={`related-tag${row.shipped ? " ok" : ""}`}>{row.shipped ? "отгружено" : saleNames[row.sale.status] ?? row.sale.status}</span></td>
          </tr>)}
        </RelatedTable>
        {sales.hidden > 0 && <p className="form-help">Ещё {sales.hidden} {sales.hidden === 1 ? "резерв" : "резервов"} в заказах, которые вам не видны.</p>}
      </> : <p className="form-help">Заказы покупателей видны с правом просмотра продаж.</p>}
    </Fold>

    <Fold id="shipment.related.batches" defaultOpen open={foldOpen(folds, "shipment.related.batches", true)} eyebrow="Связанные документы" title="Партии и остатки"
      summary={permissions["inventory.view"] ? batches.length ? `${batches.length} ${batches.length === 1 ? "партия" : "партий"} · остаток ${quantityText(onHandAll)}` : "партий пока нет" : "видно с правом склада"}>
      {permissions["inventory.view"]
        ? <RelatedTable head={["Партия", "Товар", "Срок", "Остаток", "В резерве", "Состояние"]} empty="Товар ещё не принят на склад: партии появятся после приёмки.">
          {batches.map(batch => {
            const product = one(batch.product as { internal_sku: string; name: unknown } | null);
            const entry = stock.get(batch.id);
            return <tr key={batch.id}>
              <td><Link href={`/inventory/${batch.id}`}>{batch.batch_number}</Link></td>
              <td>{product ? `${product.internal_sku} · ${localName(product.name)}` : "—"}</td>
              <td>{relatedDay(batch.expiry_date)}</td>
              <td className="related-num">{quantityText(entry?.onHand ?? [])}</td>
              <td className="related-num">{quantityText((entry?.reserved ?? []).filter(row => row.quantity > 0))}</td>
              <td>{batchNames[batch.status] ?? batch.status}</td>
            </tr>;
          })}
        </RelatedTable>
        : <p className="form-help">Партии и остатки видны с правом просмотра склада.</p>}
    </Fold>

    <Fold id="shipment.related.expenses" defaultOpen={false} open={foldOpen(folds, "shipment.related.expenses", false)} eyebrow="Связанные документы" title="Расходы и таможня"
      summary={permissions["finance.view"] ? expenses.length ? `${expenses.length} ${expenses.length === 1 ? "расход" : "расходов"}${expenseSummary ? ` · факт ${expenseSummary}` : ""}${customs ? ` · таможня и брокер: ${customs}` : ""}` : "расходов нет" : "видны с правом финансов"}>
      {permissions["finance.view"] ? <>
        <RelatedTable head={["Расход", "Дата", "План или факт", "Сумма"]} empty="Расходов по этой поставке пока нет.">
          {expenses.map(row => <tr key={row.id}>
            <td><Link href="?tab=expenses">{expenseNames[row.expense_type] ?? row.expense_type}</Link></td>
            <td>{relatedDay(row.incurred_at)}</td>
            <td>{row.is_planned ? "план" : "факт"}</td>
            <td className="related-num">{relatedMoney(row.amount, row.currency)}</td>
          </tr>)}
        </RelatedTable>
        <p className="form-help">Себестоимость и все расходы — в <Link href={`/finance?shipment=${shipment.id}`}>финансах поставки</Link>.</p>
      </> : <p className="form-help">Расходы видны с правом просмотра финансов.</p>}
    </Fold>

    <Fold id="shipment.related.transport" defaultOpen={false} open={foldOpen(folds, "shipment.related.transport", false)} eyebrow="Связанные документы" title="Перевозка"
      summary={transports.length ? `${transports.length} ${transports.length === 1 ? "автомобиль" : "автомобилей"} · принято ${received.size}` : "автомобили не добавлены"}>
      <RelatedTable head={["Автомобиль", "Перевозчик", "Загрузка", "Прибытие", "Состояние"]} empty="Автомобили ещё не добавлены.">
        {transports.map(transport => <tr key={transport.id}>
          <td><Link href="?tab=delivery">№{transport.sequence_no}{transport.vehicle_plate ? ` · ${transport.vehicle_plate}` : ""}</Link></td>
          <td>{transport.carrier_name || "—"}</td>
          <td>{relatedDay(transport.planned_loading_date)}</td>
          <td>{relatedDay(transport.planned_arrival_date)}</td>
          <td>{received.has(transport.id) ? "принят на склад" : transportNames[transport.status] ?? transport.status}</td>
        </tr>)}
      </RelatedTable>
    </Fold>

    <Fold id="shipment.related.files" defaultOpen open={foldOpen(folds, "shipment.related.files", true)} eyebrow="Связанные документы" title="Файлы"
      summary={files.visible ? `${own} к поставке${files.rows.length - own ? ` · ${files.rows.length - own} к автомобилям и договору` : ""}` : "видны с правом просмотра документов"}>
      <RelatedFilesTable files={files}/>
      {files.visible && <p className="form-help">Загрузить файл к поставке — во вкладке «<Link href="?tab=documents">Документы</Link>».</p>}
    </Fold>
  </>;
}
