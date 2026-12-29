import Link from "next/link";
import { requireUser } from "@/lib/auth/access";
import { businessToday } from "@/lib/dates/business-day";
import { loadPermissions } from "@/lib/permissions";
import { EXPENSE_STATUS_LABELS } from "@/lib/finance/expenses";
import { expenseDocumentLabel, expenseProposals, type ExpenseDocument } from "@/lib/finance/expense-documents";
import { createShipmentExpenseAction, skipExpenseDocumentAction } from "@/app/shipments/expense-actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";

const EXPENSE_TYPE: Record<string, string> = { goods_cost: "Стоимость товара", transport: "Перевозка", logistics: "Логистика", broker_fee: "Брокер",
  customs_duty: "Пошлина", tax: "НДС", stickering: "Стикеровка", marking: "Маркировка", bank_fee: "Банк", promo: "Промо", return: "Возврат", other: "Прочее" };
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
const money = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string | null) => value ? `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : "—";

// The «Расходы» tab of a shipment (owner request 20.12.2026, like the documents tab): the expenses of the shipment, the
// expenses proposed by its documents (transport order, payment invoice, act, customs declaration) with the amount,
// currency, date and payee of the document's card, and a form to add one by hand. Every document offered is one of this
// shipment. An expense is created confirmed (owner: «черновики не нужны»); allocation and the landed cost stay in
// «Расходы и себестоимость».
export async function ShipmentExpensesPanel({ shipmentId }: { shipmentId: string }) {
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["finance.view", "finance.draft", "finance.manage", "prices.purchase.view"] as const);
  const canCreate = Boolean(permissions["finance.draft"] || permissions["finance.manage"]);
  const heading = (count: number) => <div className="panel-heading"><div><p className="eyebrow">Финансы поставки</p><h2>Расходы</h2></div><span className="page-count">{count}</span></div>;
  if (!permissions["finance.view"] && !canCreate) {
    return <section className="panel admin-section">{heading(0)}<div className="empty-state">Для просмотра расходов требуется право «Финансы: просмотр».</div></section>;
  }

  const [{ data: shipment }, { data: transports }, { data: expenseRows }, { data: currencies }] = await Promise.all([
    supabase.from("shipments").select("currency_id").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId),
    supabase.from("expenses").select("id,document_id,expense_type,amount,incurred_at,is_planned,status,currency:currencies(code),payee:counterparties!expenses_payee_counterparty_id_fkey(short_name,legal_name)")
      .eq("shipment_id", shipmentId).order("incurred_at", { ascending: false }),
    supabase.from("currencies").select("id,code").eq("is_active", true).order("code"),
  ]);
  const transportIds = (transports ?? []).map(row => row.id as string);
  const linkFilter = transportIds.length
    ? `and(entity_type.eq.shipment,entity_id.eq.${shipmentId}),and(entity_type.eq.shipment_transport,entity_id.in.(${transportIds.join(",")}))`
    : `and(entity_type.eq.shipment,entity_id.eq.${shipmentId})`;
  const { data: links } = await supabase.from("document_links")
    .select("document:documents(id,title,document_number,document_date,amount,currency_id,counterparty_id,status,archived_at,type:document_types(code,name_ru))")
    .is("removed_at", null).or(linkFilter);
  type Row = { id: string; title: string; document_number: string | null; document_date: string | null; amount: number | string | null; currency_id: string | null;
    counterparty_id: string | null; status: string; archived_at: string | null; type: { code: string; name_ru: string } | { code: string; name_ru: string }[] | null };
  const documents = new Map<string, ExpenseDocument>();
  for (const link of (links ?? []) as unknown as { document: Row | Row[] | null }[]) {
    const row = one(link.document);
    if (!row || row.archived_at || documents.has(row.id)) continue;
    const type = one(row.type);
    documents.set(row.id, { id: row.id, typeCode: type?.code ?? "other", typeName: type?.name_ru ?? "Документ", number: row.document_number, title: row.title,
      date: row.document_date, amount: row.amount === null ? null : Number(row.amount), currencyId: row.currency_id, counterpartyId: row.counterparty_id, status: row.status });
  }
  const documentList = [...documents.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const [{ data: skips }, { data: counterparties }] = await Promise.all([
    documentList.length ? supabase.from("expense_document_skips").select("document_id,expense_type").in("document_id", documentList.map(document => document.id)) : Promise.resolve({ data: [] }),
    canCreate ? supabase.from("counterparties").select("id,short_name,legal_name").eq("status", "active").order("legal_name").limit(1000) : Promise.resolve({ data: [] }),
  ]);
  const expenses = (expenseRows ?? []) as unknown as { id: string; document_id: string | null; expense_type: string; amount: number | string; incurred_at: string; is_planned: boolean;
    status: string; currency: { code: string } | { code: string }[] | null; payee: { short_name: string | null; legal_name: string } | { short_name: string | null; legal_name: string }[] | null }[];
  const proposals = canCreate ? expenseProposals(documentList, expenses.map(expense => ({ documentId: expense.document_id, expenseType: expense.expense_type, status: expense.status })),
    (skips ?? []).map(skip => ({ documentId: skip.document_id as string, expenseType: skip.expense_type as string }))) : [];
  const types = Object.entries(EXPENSE_TYPE).filter(([code]) => code !== "goods_cost" || permissions["prices.purchase.view"]);
  const payees = (counterparties ?? []) as { id: string; short_name: string | null; legal_name: string }[];
  const currencyOptions = (currencies ?? []) as { id: string; code: string }[];
  const defaultCurrency = (shipment?.currency_id as string | null) ?? "";
  const today = businessToday();
  const typeSelect = (value: string, form?: string) => <select name="expense_type" defaultValue={value} form={form} aria-label="Вид расхода">{types.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select>;
  const payeeSelect = (value: string | null, form?: string) => <select name="payee_counterparty_id" defaultValue={value ?? ""} form={form} aria-label="Получатель">
    <option value="">Получатель не указан</option>{payees.map(payee => <option value={payee.id} key={payee.id}>{payee.short_name || payee.legal_name}</option>)}</select>;
  const currencySelect = (value: string | null, form?: string) => <select name="currency_id" defaultValue={value ?? defaultCurrency} required form={form} aria-label="Валюта">
    <option value="" disabled>Валюта</option>{currencyOptions.map(currency => <option value={currency.id} key={currency.id}>{currency.code}</option>)}</select>;

  return <section className="panel admin-section shipment-expenses">
    {heading(expenses.length)}
    {permissions["finance.view"] || expenses.length ? <div className="expense-table">
      {expenses.length > 0 && <div className="expense-row expense-head" aria-hidden="true"><span>Вид</span><span>Документ</span><span>Получатель</span><span>Дата</span><span className="num">Сумма</span><span>Статус</span></div>}
      {expenses.map(expense => {
        const document = expense.document_id ? documents.get(expense.document_id) : undefined;
        const payee = one(expense.payee);
        return <div className="expense-row" key={expense.id}>
          <strong>{EXPENSE_TYPE[expense.expense_type] ?? expense.expense_type}</strong>
          <span data-label="Документ">{expense.document_id ? <Link href={`/documents/${expense.document_id}`}>{document ? expenseDocumentLabel(document) : "Документ"}</Link> : "—"}</span>
          <span data-label="Получатель">{payee?.short_name || payee?.legal_name || "—"}</span>
          <span data-label="Дата">{day(expense.incurred_at)}</span>
          <span className="num" data-label="Сумма">{money(Number(expense.amount))} {one(expense.currency)?.code}</span>
          <span data-label="Статус">{EXPENSE_STATUS_LABELS[expense.status] ?? expense.status}{expense.is_planned ? " · план" : ""}</span>
        </div>;
      })}
      {!expenses.length && <div className="empty-state">Расходов по этой поставке пока нет.</div>}
    </div> : null}

    {proposals.length > 0 && <div className="expense-proposals">
      <h3>Предложено по документам <small>{proposals.length}</small></h3>
      <p className="form-help">Сумма, валюта, дата и получатель взяты из карточки документа — проверьте их. «Создать расход» сразу записывает подтверждённый расход; «Не расход» убирает документ из этого списка.</p>
      {proposals.map(proposal => {
        const form = `expense-${proposal.key.replace("|", "-")}`;
        return <div className="expense-proposal" key={proposal.key}>
          <form id={form} action={createShipmentExpenseAction}>
            <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={proposal.document.id}/><input type="hidden" name="is_planned" value="false"/>
          </form>
          <span className="expense-proposal-doc"><Link href={`/documents/${proposal.document.id}`}>{expenseDocumentLabel(proposal.document)}</Link></span>
          <label>Вид{typeSelect(proposal.expenseType, form)}</label>
          <label>Получатель{payeeSelect(proposal.document.counterpartyId, form)}</label>
          <label>Сумма<input name="amount" type="number" min="0.01" step="0.01" required form={form} defaultValue={proposal.amount ?? ""}/></label>
          <label>Валюта{currencySelect(proposal.document.currencyId, form)}</label>
          <label>Дата<input name="incurred_at" type="date" required form={form} defaultValue={proposal.document.date ?? today}/></label>
          <span className="expense-proposal-actions">
            <PendingSubmitButton className="primary compact" pendingText="Создаём…" form={form}>Создать расход</PendingSubmitButton>
            <form action={skipExpenseDocumentAction}><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={proposal.document.id}/>
              <input type="hidden" name="expense_type" value={proposal.expenseType}/><PendingSubmitButton className="ghost compact" pendingText="…">Не расход</PendingSubmitButton></form>
          </span>
        </div>;
      })}
    </div>}

    {canCreate && <details className="shipment-add-item expense-add"><summary>+ Добавить расход</summary>
      <form action={createShipmentExpenseAction} className="reference-form">
        <input type="hidden" name="shipment_id" value={shipmentId}/>
        <label>Вид расхода{typeSelect("transport")}</label>
        <label>Получатель{payeeSelect(null)}</label>
        <label>Сумма<input name="amount" type="number" min="0.01" step="0.01" required/></label>
        <label>Валюта{currencySelect(null)}</label>
        <label>Дата<input name="incurred_at" type="date" required defaultValue={today}/></label>
        <label>Факт или план<select name="is_planned" defaultValue="false"><option value="false">Факт</option><option value="true">План</option></select></label>
        <label>Документ поставки<select name="document_id" defaultValue=""><option value="">Без документа</option>
          {documentList.map(document => <option value={document.id} key={document.id}>{expenseDocumentLabel(document)}</option>)}</select></label>
        <label>Примечание<input name="notes" maxLength={500}/></label>
        <PendingSubmitButton className="primary" pendingText="Создаём…">Создать расход</PendingSubmitButton>
      </form>
      <p className="form-help">В списке — только документы этой поставки и её машин. Нужного документа нет? <Link href={`/shipments/${shipmentId}?tab=documents&panel=upload`}>Загрузите его</Link>, затем добавьте расход.</p>
    </details>}

    <div className="panel-footer-actions"><Link className="ghost button-link" href={`/finance?shipment=${shipmentId}`}>Распределение и себестоимость</Link></div>
  </section>;
}
