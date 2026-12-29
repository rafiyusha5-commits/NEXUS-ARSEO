import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { CostCard, type Calculation } from "@/components/finance/cost-card";
import { ExpenseCard, type ExpenseDetail } from "@/components/finance/expense-card";
import { ExpenseGroups } from "@/components/finance/expense-groups";
import { ExpenseShipmentFields } from "@/components/finance/expense-shipment-fields";
import { JobNav } from "@/components/finance/job-nav";
import { RateForms } from "@/components/finance/rate-forms";
import { RatesBar } from "@/components/finance/rates-bar";
import { RatesPanel } from "@/components/finance/rates-panel";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { requirePageUser } from "@/lib/auth/access";
import { businessToday } from "@/lib/dates/business-day";
import { loadDeclarations, loadPreviousCosts, loadSpreadItems, productName } from "@/lib/finance/cost-cards";
import { expenseDocumentLabel } from "@/lib/finance/expense-documents";
import { EXPENSE_TYPE_LABELS, expenseGroups, financeHref, jobKey, jobsOf, mayTake, moneyText, nextJob, sameJob, type CostVersion, type ExpenseLine, type ExpenseRights, type Job } from "@/lib/finance/expense-groups";
import { EXPENSE_STATUS_LABELS, expensesWithdrawnAfter } from "@/lib/finance/expenses";
import { byImportance, daysToLoad, rateOn, rateText, shiftDay, type Rate } from "@/lib/finance/rates";
import { selectAll } from "@/lib/supabase/select-all";
import { dayText } from "@/lib/ui/format";
import { addRate, allocateExpense, approveCost, calculateCost, cancelExpense, confirmExpense, createExpense, loadOfficialRates, payExpense, reverseExpense } from "./actions";

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
type Code = { code: string };
type Name = { short_name: string | null; legal_name: string };
type ExpenseRow = { id: string; shipment_id: string | null; expense_type: string; amount: number | string; incurred_at: string; is_planned: boolean; status: string; created_at: string;
  cancelled_at: string | null; reversed_at: string | null; document_id: string | null; rate: One<{ rate: number | string; quote: One<Code> }>; shipment: One<{ shipment_number: string }>; currency: One<Code>; payee: One<Name> };
type RateRow = { rate: number | string; rate_date: string; source: string; source_name: string | null; base: One<Code>; quote: One<Code> };
type ExpenseCardRow = Omit<ExpenseRow, "rate"> & { currency_id: string; rate: One<RateRow>; created_by: string | null; notes: string | null; cancellation_reason: string | null; reversal_reason: string | null;
  allocations: { allocated_amount: number | string; allocation_method: string; currency: One<Code> }[] | null;
  document: One<{ id: string; title: string; original_filename: string | null; mime_type: string | null; versions: { id: string; is_current: boolean }[] | null }> };
type CostRow = { id: string; shipment_id: string; version_number: number; status: string; goods_total: number | string; expenses_total: number | string; landed_total: number | string; calculated_at: string;
  planned_expenses_total: number | string | null; planned_expenses_without_rate: number | null; shipment: One<{ shipment_number: string }>; currency: One<Code> };
type CostItemRow = { id: string; calculation_id: string; product_id: string; quantity: number | string; cost_quantity: number | string | null; cost_quantity_basis: string | null; goods_amount: number | string; allocated_expenses: number | string;
  unit_landed_cost: number | string; goods_rate: number | string | null; goods_rate_date: string | null; goods_rate_basis: string | null; product: One<{ internal_sku: string; name: unknown }> };
type LinkRow = { entity_type: string; entity_id: string;
  document: One<{ id: string; title: string; document_number: string | null; document_date: string | null; archived_at: string | null; type: One<{ name_ru: string }> }> };

const RIGHTS = ["finance.view", "finance.manage", "finance.draft", "finance.confirm", "finance.pay", "costing.view", "costing.view_assigned", "costing.calculate", "costing.approve", "prices.purchase.view"] as const;
const EXPENSE = "id,shipment_id,expense_type,amount,incurred_at,is_planned,status,created_at,cancelled_at,reversed_at,document_id,shipment:shipments(shipment_number),currency:currencies!expenses_currency_id_fkey(code),payee:counterparties!expenses_payee_counterparty_id_fkey(short_name,legal_name)";
const RATE = "rate,rate_date,source,source_name,base:currencies!exchange_rates_base_currency_id_fkey(code),quote:currencies!exchange_rates_quote_currency_id_fkey(code)";
const uuid = (value: string | undefined) => value && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : null;
const payeeName = (payee: One<Name>) => { const name = one(payee); return name ? name.short_name || name.legal_name : null; };

// The button downloads up to 31 days from the National Bank within 40 seconds (src/lib/finance/national-bank-rates.ts).
export const maxDuration = 60;

// Expenses by shipment as a list of things to do (owner decision 23.12.2026): the list, and what is open over it on the right by the address —
// an expense (?expense=), the landed cost of a shipment (?cost=), «+ Расход», rates (?panel=, with the currency and the
// day they open on and the expense they were opened from, ?back=). ?shipment= keeps one
// shipment, as the links from its card do. The list reads every expense, but only its few short columns; the products
// of the calculations, counterparties and documents of shipments, read on every visit before, only when they are open.
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string; shipment?: string; expense?: string; cost?: string; panel?: string; currency?: string; day?: string; back?: string }> }) {
  const { profile, roles, supabase, permissions } = await requirePageUser(RIGHTS);
  const notice = await searchParams;
  const rights = new Set<string>(RIGHTS.filter(code => permissions[code]));
  const only = uuid(notice.shipment), expenseId = uuid(notice.expense), costId = expenseId ? null : uuid(notice.cost);
  const canCreate = permissions["finance.manage"] || permissions["finance.draft"];
  const costs = permissions["prices.purchase.view"] && (["costing.view", "costing.view_assigned", "costing.calculate", "costing.approve"] as const).some(code => permissions[code]);
  const panel = expenseId || costId ? null : notice.panel === "new" && canCreate ? "new" : notice.panel === "rates" ? "rates" : notice.panel === "cost" && costs ? "cost" : null;
  const list = financeHref({ shipment: only });
  const today = businessToday(), back = panel === "rates" ? uuid(notice.back) : null;
  const day = notice.day && /^\d{4}-\d{2}-\d{2}$/.test(notice.day) && !Number.isNaN(Date.parse(notice.day)) && notice.day <= today ? notice.day : today;
  // Rates are read by finance.view (the policy of the table). Over a year of them for the panel; the last ones for the row.
  const seesRates = permissions["finance.view"], yearAgo = shiftDay(today, -400), since = shiftDay(day, -31) < yearAgo ? shiftDay(day, -31) : yearAgo;

  const [expenses, versions, { data: rates }, { data: currencies }, { data: detail }, { data: items }, { data: place }, { data: shipments }, { data: counterparties }, { data: documents }, { data: trucks }] = await Promise.all([
    selectAll((from, to) => { const query = supabase.from("expenses").select(`${EXPENSE},rate:exchange_rates!expenses_exchange_rate_id_fkey(rate,quote:currencies!exchange_rates_quote_currency_id_fkey(code))`); return (only ? query.eq("shipment_id", only) : query).order("incurred_at", { ascending: false }).order("id").range(from, to).returns<ExpenseRow[]>(); }),
    costs ? selectAll((from, to) => { const query = supabase.from("cost_calculations").select("id,shipment_id,version_number,status,goods_total,expenses_total,landed_total,calculated_at,planned_expenses_total,planned_expenses_without_rate,shipment:shipments(shipment_number),currency:currencies(code)");
      return (only ? query.eq("shipment_id", only) : query).order("calculated_at", { ascending: false }).order("id").range(from, to).returns<CostRow[]>(); }) : { data: null, error: null },
    !seesRates ? { data: null } : panel === "rates" ? selectAll((from, to) => supabase.from("exchange_rates").select(RATE).gte("rate_date", since).order("rate_date", { ascending: false }).order("id").range(from, to).returns<RateRow[]>())
      : supabase.from("exchange_rates").select(RATE).order("rate_date", { ascending: false }).order("id").limit(60).returns<RateRow[]>(),
    supabase.from("currencies").select("id,code").eq("is_active", true).order("code"),
    expenseId ? supabase.from("expenses").select(`${EXPENSE},currency_id,rate:exchange_rates!expenses_exchange_rate_id_fkey(${RATE}),created_by,notes,cancellation_reason,reversal_reason,allocations:expense_allocations(allocated_amount,allocation_method,currency:currencies!expense_allocations_currency_id_fkey(code)),document:documents!expenses_document_id_fkey(id,title,original_filename,mime_type,versions:document_versions!document_versions_document_id_fkey(id,is_current))`)
      .eq("id", expenseId).maybeSingle<ExpenseCardRow>() : { data: null },
    costId && costs ? selectAll((from, to) => supabase.from("cost_calculation_items").select("id,calculation_id,product_id,quantity,cost_quantity,cost_quantity_basis,goods_amount,allocated_expenses,unit_landed_cost,goods_rate,goods_rate_date,goods_rate_basis,product:products(internal_sku,name),calculation:cost_calculations!inner(shipment_id)")
      .eq("calculation.shipment_id", costId).order("id").range(from, to).returns<CostItemRow[]>()) : { data: null },
    only || costId ? supabase.from("shipments").select("id,shipment_number").in("id", [only, costId].filter(id => id !== null)) : { data: null },
    panel === "new" || panel === "cost" ? selectAll((from, to) => supabase.from("shipments").select("id,shipment_number").neq("status", "cancelled").order("created_at", { ascending: false }).order("id").range(from, to)) : { data: null },
    panel === "new" ? selectAll((from, to) => supabase.from("counterparties").select("id,short_name,legal_name").eq("status", "active").order("legal_name").order("id").range(from, to)) : { data: null },
    // Documents of shipments and their vehicles: the form offers only those of the chosen shipment (owner 20.12.2026).
    panel === "new" ? selectAll((from, to) => supabase.from("document_links").select("entity_type,entity_id,document:documents(id,title,document_number,document_date,archived_at,type:document_types(name_ru))").is("removed_at", null).in("entity_type", ["shipment", "shipment_transport"])
      .order("created_at", { ascending: false }).order("id").range(from, to).returns<LinkRow[]>()) : { data: null },
    // A link of a document knows only the id of its vehicle, not the shipment: there is no key between the two tables.
    panel === "new" ? selectAll((from, to) => supabase.from("shipment_transports").select("id,shipment_id").order("id").range(from, to)) : { data: null },
  ]);

  const kzt = currencies?.find(currency => currency.code === "KZT")?.id ?? "";
  // A sum in a foreign currency in tenge: by the rate it is spread by, before that — by the one the database will take.
  const kept = (row: ExpenseRow) => { const rate = one(row.rate); return rate && one(rate.quote)?.code === "KZT" ? Number(rate.rate) : null; };
  const open = (expenses.data ?? []).filter(row => one(row.currency)?.code !== "KZT" && !one(row.rate) && !row.cancelled_at && !row.reversed_at), days = open.map(row => row.incurred_at.slice(0, 10)).sort();
  const near = seesRates && kzt && days.length ? await selectAll((from, to) => supabase.from("exchange_rates").select(RATE).eq("quote_currency_id", kzt).gte("rate_date", shiftDay(days[0], -14)).lte("rate_date", days[days.length - 1]).order("rate_date", { ascending: false }).order("id").range(from, to).returns<RateRow[]>()) : null;
  const pair = (row: RateRow) => ({ base: one(row.base)?.code ?? "", quote: one(row.quote)?.code ?? "" });
  const toRate = (row: RateRow): Rate => ({ code: pair(row).base, day: row.rate_date, rate: Number(row.rate), bank: row.source === "bank" });
  const nearRates = (near?.data ?? []).map(toRate);
  const lines: ExpenseLine[] = (expenses.data ?? []).map(row => {
    const amount = Number(row.amount), currency = one(row.currency)?.code ?? "", rate = currency === "KZT" ? 1 : kept(row) ?? (one(row.rate) ? null : rateOn(nearRates, currency, row.incurred_at.slice(0, 10))?.rate ?? null);
    return { id: row.id, shipmentId: row.shipment_id, shipment: one(row.shipment)?.shipment_number ?? "—", type: row.expense_type, payee: payeeName(row.payee), amount, currency, tenge: rate === null ? null : Math.round(amount * rate * 100) / 100,
      document: row.document_id !== null, date: row.incurred_at, planned: row.is_planned, status: row.status, createdAt: row.created_at, cancelledAt: row.cancelled_at, reversedAt: row.reversed_at };
  });
  const costRows = versions.data ?? [];
  const costVersions: CostVersion[] | null = costs ? costRows.map(row => ({ id: row.id, shipmentId: row.shipment_id, shipment: one(row.shipment)?.shipment_number ?? "—", version: row.version_number, status: row.status,
    total: Number(row.landed_total), currency: one(row.currency)?.code ?? "", calculatedAt: row.calculated_at })) : null;
  const numberOf = (id: string | null) => place?.find(shipment => shipment.id === id)?.shipment_number as string | undefined;
  const toTenge: Rate[] = (rates ?? []).filter(row => pair(row).quote === "KZT").map(toRate);
  // Entered by hand between two other currencies: rare, only listed.
  const otherPairs = panel === "rates" ? (rates ?? []).filter(row => pair(row).quote !== "KZT") : [];
  const foreign = (currencies ?? []).map(currency => currency.code as string).filter(code => code !== "KZT").sort(byImportance);
  const shownRate = foreign.find(code => code === notice.currency) ?? foreign[0], loading = shownRate ? daysToLoad(toTenge, shownRate, day, today) : null;

  const card = detail && toDetail(detail);
  if (card && detail && seesRates && card.currency !== "KZT" && !detail.cancelled_at && !detail.reversed_at) {
    // Spread already — by the rate kept with the expense; not yet — by the one the database will take (private.finance_rate).
    const used = one(detail.rate);
    if (used) { if (pair(used).quote === "KZT") card.rate = toRate(used); }
    else if (kzt && !card.allocated.length) {
      const { data: nearest, error } = await supabase.from("exchange_rates").select(RATE).eq("base_currency_id", detail.currency_id).eq("quote_currency_id", kzt).lte("rate_date", card.date).order("rate_date", { ascending: false }).limit(2).returns<RateRow[]>();
      card.rate = error ? undefined : rateOn((nearest ?? []).map(toRate), card.currency, card.date);
    }
  }
  const offered = panel === "new" ? shipmentDocuments(documents ?? [], trucks ?? []) : [];
  const choices = (shipments ?? []).map(shipment => ({ id: shipment.id as string, label: shipment.shipment_number as string }));
  const may: ExpenseRights = { confirm: mayTake("confirm", rights), allocate: mayTake("allocate", rights), pay: mayTake("pay", rights), calculate: mayTake("allocate", rights), approve: rights.has("costing.approve") && rights.has("prices.purchase.view") };
  // The things to do in the order of the list: every card leads to the next one.
  const groups = expenseGroups(lines, costVersions), jobs = groups.flatMap(group => jobsOf(group, may)), job: Job | null = card ? { kind: "expense", id: card.id } : costId && costs ? { kind: "cost", id: costId } : null;
  const jobAt = job ? jobs.findIndex(item => sameJob(item, job)) : -1, next = job ? jobKey(nextJob(groups, may, job)) : "", jobHref = (item: Job | undefined) => item ? financeHref({ shipment: only, [item.kind]: item.id }) : null;
  const nav = jobAt >= 0 && jobs.length > 1 ? <JobNav at={jobAt + 1} count={jobs.length} previous={jobHref(jobs[jobAt - 1])} next={jobHref(jobs[jobAt + 1])}/> : undefined;

  const versionRows = costId ? costRows.filter(row => row.shipment_id === costId).sort((a, b) => b.version_number - a.version_number) : [], last = versionRows[0], group = costId ? groups.find(item => item.key === costId) : undefined;
  const spreads = card?.shipmentId && !card.planned && may.allocate && ["confirmed", "allocated", "paid"].includes(card.status);
  const [spreadItems, declarations, before] = await Promise.all([
    spreads && card.shipmentId ? loadSpreadItems(supabase, card.shipmentId) : null,
    costId && costs ? loadDeclarations(supabase, costId) : [],
    costId && last ? loadPreviousCosts(supabase, { shipmentId: costId, products: (items ?? []).filter(item => item.calculation_id === last.id).map(item => item.product_id), currency: one(last.currency)?.code ?? "", at: last.calculated_at }) : new Map<string, number>(),
  ]);
  // The expenses inside the latest version by kind; shown only when they add up to it to a tenge.
  const inside = new Map<string, number>();
  for (const line of group?.lines ?? []) if (!line.planned && line.type !== "goods_cost" && (line.status === "allocated" || line.status === "paid")) inside.set(EXPENSE_TYPE_LABELS[line.type] ?? line.type, (inside.get(EXPENSE_TYPE_LABELS[line.type] ?? line.type) ?? 0) + (line.tenge ?? Number.NaN));
  const parts = [...inside].map(([name, sum]) => ({ name, sum: Math.round(sum * 100) / 100 })).sort((a, b) => b.sum - a.sum);
  const added = last && one(last.currency)?.code === "KZT" && Math.abs(parts.reduce((sum, part) => sum + part.sum, 0) - Number(last.expenses_total)) < 1 ? parts : null;
  const calculations: Calculation[] = versionRows.map(row => ({
    id: row.id, version: row.version_number, status: row.status, currency: one(row.currency)?.code ?? "", calculatedAt: row.calculated_at, goods: Number(row.goods_total), expenses: Number(row.expenses_total), total: Number(row.landed_total),
    planned: row.planned_expenses_total, plannedWithoutRate: row.planned_expenses_without_rate, withdrawn: expensesWithdrawnAfter(row, expenses.data ?? []),
    items: (items ?? []).filter(item => item.calculation_id === row.id).map(item => ({ id: item.id, sku: one(item.product)?.internal_sku ?? "—", name: productName(one(item.product)), quantity: Number(item.quantity), before: row === last ? before.get(item.product_id) ?? null : null,
      costQuantity: item.cost_quantity === null ? null : Number(item.cost_quantity), costQuantityBasis: item.cost_quantity_basis, goods: Number(item.goods_amount), expenses: Number(item.allocated_expenses), unit: Number(item.unit_landed_cost),
      goods_rate: item.goods_rate, goods_rate_date: item.goods_rate_date, goods_rate_basis: item.goods_rate_basis })) }));
  const messages = <>{notice.error && <div className="login-error admin-message">{notice.error}</div>}{notice.success && <div className="login-success admin-message" role="status">{notice.success}</div>}</>;
  const over = card || (costId && costs) || panel;
  const atPanel = (name: "new" | "rates") => <><input type="hidden" name="at_panel" value={name}/>{only && <input type="hidden" name="at_shipment" value={only}/>}{back && <input type="hidden" name="at_back" value={back}/>}</>;

  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="finance"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Финансы</p><h1>Расходы и себестоимость</h1></div><div className="topbar-actions todo-menus">
      {canCreate && <Link className="primary button-link" href={financeHref({ shipment: only, panel: "new" })} prefetch={false} scroll={false}>+ Расход</Link>}
      {costs && permissions["costing.calculate"] && <DocumentMenu label="⋯" name="Другие действия с расходами" className="ghost todo-more">
        <Link href={financeHref({ shipment: only, panel: "cost" })} prefetch={false} scroll={false}>Рассчитать себестоимость<small>выбрать поставку</small></Link>
      </DocumentMenu>}</div></header>
    <WorkflowHelp section="finance"/>
    {!over && messages}
    {(expenses.error || versions.error) && <div className="setup-notice">Не удалось загрузить данные раздела. Обновите страницу. Если ошибка повторится, сообщите администратору название раздела.</div>}
    {seesRates && shownRate && <RatesBar rates={toTenge} codes={foreign} today={today} href={financeHref({ shipment: only, panel: "rates" })} manage={permissions["finance.manage"]}/>}
    {only && <p className="journal-found cost-note"><span>Показана только поставка {numberOf(only) ?? "—"}</span><Link className="text-button" href="/finance" prefetch={false}>Показать все поставки</Link></p>}
    {expenseId && !card && !expenses.error && <div className="setup-notice">Расход не найден или у вас нет доступа к нему.</div>}
    <ExpenseGroups key={only ?? "all"} lines={lines} versions={costVersions} only={only} opened={only ?? (card ? card.shipmentId ?? "" : costId)} shown={[expenseId, costId, panel].join("|")} rights={may} target={kzt} calculate={calculateCost}/>
    {!expenses.error && !lines.length && !costRows.length && <p className="todo-done">{only ? "У этой поставки расходов пока нет." : "Расходов пока нет."}{canCreate && " Добавьте первый кнопкой «+ Расход»."}</p>}

    {card && <DocumentDrawer title={`${EXPENSE_TYPE_LABELS[card.type] ?? card.type}, ${moneyText(card.amount, card.currency)}`} subtitle={[card.shipment, card.payee, (EXPENSE_STATUS_LABELS[card.status] ?? card.status).toLowerCase()].filter(Boolean).join(" · ")} closeHref={list} nav={nav} place={card.id}>
      {messages}
      <ExpenseCard key={`${card.id}-${card.status}`} expense={card} items={spreadItems} next={next} only={only} currencies={currencies ?? []} target={kzt} permissions={rights} userId={profile.id} ratesHref={financeHref({ shipment: only, panel: "rates", currency: card.currency, day: card.date, back: card.id })}
        actions={{ confirm: confirmExpense, allocate: allocateExpense, pay: payExpense, cancel: cancelExpense, reverse: reverseExpense }}/>
    </DocumentDrawer>}

    {((costId && costs) || panel === "cost") && <DocumentDrawer title="Себестоимость" subtitle={costId ? `Поставка ${numberOf(costId) ?? "—"}` : "Поставка, по которой нужен расчёт"} closeHref={list} nav={nav} place={costId ?? undefined}>
      {messages}
      <CostCard key={last?.id ?? costId} shipmentId={costId} shipments={choices} only={only} currencies={currencies ?? []} target={currencies?.find(currency => currency.code === one(last?.currency ?? null)?.code)?.id ?? kzt} state={group?.cost ?? null}
        versions={calculations} parts={added} declarations={declarations} next={next} calculate={calculateCost} approve={approveCost} may={may}/>
    </DocumentDrawer>}

    {panel === "new" && <DocumentDrawer title="Новый расход" subtitle="Расход сразу подтверждён, черновиков нет" closeHref={list}>
      {messages}
      <form action={createExpense} className="doc-form cost-new">{atPanel("new")}
        <ExpenseShipmentFields defaultShipment={only ?? ""} shipments={choices} documents={offered}/>
        <label>Вид расхода<select name="expense_type" defaultValue="transport">{Object.entries(EXPENSE_TYPE_LABELS).filter(([code]) => code !== "goods_cost" || permissions["prices.purchase.view"]).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
        <label>Получатель<select name="payee_counterparty_id" defaultValue=""><option value="">Не указан</option>{counterparties?.map(payee => <option key={payee.id} value={payee.id}>{payee.short_name || payee.legal_name}</option>)}</select></label>
        <label>Сумма<input name="amount" type="number" min="0.01" step="0.01" required/></label>
        <label>Валюта<select name="currency_id" required defaultValue={kzt}><option value="" disabled>Выберите</option>{currencies?.map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>)}</select></label>
        <label>Дата расхода<input name="incurred_at" type="date" required defaultValue={today}/></label>
        <label>Тип суммы<select name="is_planned" defaultValue="false"><option value="false">Фактическая</option><option value="true">Плановая</option></select></label>
        <label className="doc-form-full">Примечание<input name="notes"/></label>
        <PendingSubmitButton pendingText="Создаём…" className="primary">Создать расход</PendingSubmitButton></form>
    </DocumentDrawer>}

    {panel === "rates" && seesRates && shownRate && loading && <DocumentDrawer title="Курсы валют" subtitle="К тенге, официальные курсы Нацбанка" closeHref={back ? financeHref({ shipment: only, expense: back }) : list}>
      {messages}
      <RatesPanel key={`${shownRate}-${day}`} rates={toTenge} codes={foreign} today={today} start={shownRate} day={day} since={since}>
        {permissions["finance.manage"] && <RateForms place={atPanel("rates")} currencies={currencies ?? []} tenge={kzt} foreign={shownRate} today={today} period={loading} opened={loading.needed} known={(rates ?? []).length} load={loadOfficialRates} add={addRate}/>}
        {otherPairs.length > 0 && <details className="docs-collapse"><summary>Курсы между другими валютами</summary><ul className="rate-pairs">{otherPairs.map(row => { const { base, quote } = pair(row); return <li key={`${base}-${quote}-${row.rate_date}-${row.source}`}><span>{base} → {quote}, {dayText(row.rate_date)}{row.source === "bank" ? `, ${row.source_name || "банк"}` : ""}</span><b>{rateText(Number(row.rate))}</b></li>; })}</ul></details>}
      </RatesPanel>
    </DocumentDrawer>}
  </section></main>;
}

function toDetail(row: ExpenseCardRow): ExpenseDetail {
  const document = one(row.document), version = document?.versions?.find(item => item.is_current);
  const sums = new Map<string, number>();
  if (!row.cancelled_at && !row.reversed_at) for (const part of row.allocations ?? []) { const code = one(part.currency)?.code ?? ""; sums.set(code, (sums.get(code) ?? 0) + Math.round(Number(part.allocated_amount) * 100)); }
  const methods = new Set((row.allocations ?? []).map(part => part.allocation_method));
  return { id: row.id, method: sums.size && methods.size === 1 ? [...methods][0] : null, shipmentId: row.shipment_id, shipment: one(row.shipment)?.shipment_number ?? null, type: row.expense_type, payee: payeeName(row.payee), amount: Number(row.amount), currency: one(row.currency)?.code ?? "", date: row.incurred_at,
    planned: row.is_planned, status: row.status, createdBy: row.created_by, notes: row.notes, reason: row.status === "reversed" ? row.reversal_reason : row.cancellation_reason, allocated: [...sums].map(([code, cents]) => moneyText(cents / 100, code)),
    document: document ? { id: document.id, title: document.title, file: version ? { id: version.id, name: document.original_filename ?? "файл", mimeType: document.mime_type ?? "" } : null } : row.document_id ? "hidden" : null };
}

function shipmentDocuments(links: readonly LinkRow[], trucks: readonly { id: string; shipment_id: string }[]) {
  const shipmentOf = new Map(trucks.map(truck => [truck.id, truck.shipment_id]));
  const byDocument = new Map<string, { id: string; label: string; shipmentIds: string[] }>();
  for (const link of links) {
    const document = one(link.document);
    if (!document || document.archived_at) continue;
    const shipmentId = link.entity_type === "shipment" ? link.entity_id : shipmentOf.get(link.entity_id);
    if (!shipmentId) continue;
    const entry = byDocument.get(document.id) ?? { id: document.id, label: expenseDocumentLabel({ typeName: one(document.type)?.name_ru ?? "Документ", number: document.document_number, title: document.title, date: document.document_date }), shipmentIds: [] };
    if (!entry.shipmentIds.includes(shipmentId)) entry.shipmentIds.push(shipmentId);
    byDocument.set(document.id, entry);
  }
  return [...byDocument.values()];
}
