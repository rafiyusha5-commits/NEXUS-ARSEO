import { WorkflowHelp } from "@/components/workflow-help";
import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { BankPayments } from "@/components/finance/bank-payments";
import { BankStatementImport } from "@/components/finance/bank-statement-import";
import { requirePageUser } from "@/lib/auth/access";
import { bankHref, bankView, partyName, type DecidedOutgoing, type IncomingLine } from "@/lib/finance/bank-list";
import type { OutgoingLine } from "@/lib/finance/bank-outgoing";
import { loadPermissions } from "@/lib/permissions";
import { selectAll } from "@/lib/supabase/select-all";
import { dayText } from "@/lib/ui/format";

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;
type Party = { short_name: string | null; legal_name: string };
type LineRow = {
  id: string; doc_number: string | null; doc_date: string; amount: number; payer_name: string | null; payer_bin: string | null; purpose: string | null; status: string;
  matched_how: string | null; note: string | null; customer_id: string | null; currency: One<{ code: string }>; customer: One<Party>; sale: One<{ id: string; sale_number: string }>;
};
type OutRow = {
  id: string; posting_date: string; amount: number; recipient_name: string | null; doc_number: string; status: string; category: string | null; note: string | null;
  linked_existing: boolean; currency: One<{ code: string }>;
};
const SELECT = "id,doc_number,doc_date,amount,payer_name,payer_bin,purpose,status,matched_how,note,customer_id,currency:currencies(code),customer:counterparties(short_name,legal_name),sale:sales(id,sale_number)";
/** Payments out come with their proposals, which are counted for each: the newest first, the rest as these are decided. */
const OUT_LIMIT = 200, DECIDED_LIMIT = 200;

const toIncoming = (row: LineRow): IncomingLine => {
  const sale = one(row.sale);
  return { id: row.id, day: row.doc_date, amount: Number(row.amount), currency: one(row.currency)?.code ?? "", number: row.doc_number, purpose: row.purpose, name: row.payer_name, bin: row.payer_bin, status: row.status,
    how: row.matched_how, note: row.note, customer: row.customer_id ? { id: row.customer_id, name: partyName(one(row.customer)) } : null, sale: sale ? { id: sale.id, number: sale.sale_number } : null };
};

// Bank statements (docs/bank-screen.md): one list of payments that wait and a card beside it. Incoming payments are matched
// to customers (by BIN or order number on loading, otherwise here), payments out are taken into payables by those who pay
// (202612071100). A statement is loaded in a panel over the list.
export default async function BankPaymentsPage({ searchParams }: { searchParams: Promise<{ view?: string; panel?: string }> }) {
  const { profile, roles, supabase } = await requirePageUser();
  const asked = await searchParams;
  const permissions = await loadPermissions(supabase, ["receivables.manage", "finance.view", "finance.pay"] as const);
  const canManage = permissions["receivables.manage"], canPay = permissions["finance.pay"], canLoad = canManage || canPay;
  const panel = asked.panel === "history" || (asked.panel === "load" && canLoad) ? asked.panel : null;
  const [open, recent, outgoing, outgoingDone, customers, { data: imports }, { data: currencies }] = await Promise.all([
    selectAll((from, to) => supabase.from("bank_statement_lines").select(SELECT).eq("status", "unmatched").order("doc_date", { ascending: false }).order("id").range(from, to).returns<LineRow[]>()),
    supabase.from("bank_statement_lines").select(SELECT).neq("status", "unmatched").order("resolved_at", { ascending: false, nullsFirst: false }).order("id").limit(DECIDED_LIMIT).returns<LineRow[]>(),
    permissions["finance.view"] ? supabase.rpc("bank_outgoing_review", { p_limit: OUT_LIMIT }) : null,
    permissions["finance.view"] ? supabase.from("bank_outgoing_lines").select("id,posting_date,amount,recipient_name,doc_number,status,category,note,linked_existing,currency:currencies(code)")
      .neq("status", "unmatched").order("resolved_at", { ascending: false }).order("id").limit(DECIDED_LIMIT).returns<OutRow[]>() : null,
    canManage ? selectAll((from, to) => supabase.from("counterparties").select("id,short_name,legal_name,tax_id").contains("roles", ["customer"]).neq("status", "archived").order("legal_name").order("id").range(from, to)) : { data: [] },
    panel === "history" ? supabase.from("bank_statement_imports").select("id,file_name,account_number,period_from,period_to,lines_total,lines_new,lines_matched,created_at").order("created_at", { ascending: false }).limit(50) : { data: null },
    panel === "load" ? supabase.from("currencies").select("code").eq("is_active", true).order("code") : { data: null },
  ]);
  const waitingOut = (outgoing?.data ?? []) as OutgoingLine[];
  const decidedOut: DecidedOutgoing[] = (outgoingDone?.data ?? []).map(row => ({ id: row.id, day: row.posting_date, amount: Number(row.amount), currency: one(row.currency)?.code ?? "", number: row.doc_number,
    name: row.recipient_name, status: row.status, category: row.category, note: row.note, linked: row.linked_existing }));
  const decided = (recent.data ?? []).map(toIncoming);
  const closed = bankHref({ view: bankView(asked.view) }), day = (value: string | null) => value ? dayText(value) : "—";
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="bank"/><section className="workspace admin-workspace receivables-workspace">
    <header className="topbar"><div><p className="eyebrow">Финансы</p><h1>Банк: выписки</h1></div><div className="topbar-actions todo-menus">
      {canLoad && <Link className="primary button-link" href={bankHref({ view: bankView(asked.view), panel: "load" })} prefetch={false} scroll={false}>Загрузить выписку</Link>}
      <DocumentMenu label="⋯" name="Другие действия с банком" className="ghost todo-more">
        <Link href={bankHref({ view: bankView(asked.view), panel: "history" })} prefetch={false} scroll={false}>История загрузок<small>какие выписки уже в Nexus</small></Link>
        <Link href="/finance/receivables" prefetch={false}>Дебиторка<small>долги покупателей</small></Link>
        {permissions["finance.view"] && <Link href="/finance/payables" prefetch={false}>Кредиторка<small>авансы, возвраты и долги поставщикам</small></Link>}
      </DocumentMenu></div></header>
    <WorkflowHelp section="bank"/>
    {open.error && <div className="setup-notice">Поступления недоступны: нужно право «Дебиторка: просмотр».</div>}
    {outgoing?.error && <div className="setup-notice">Списания сейчас не загрузились. Обновите страницу. Если ошибка повторится, сообщите администратору.</div>}
    <BankPayments incoming={(open.data ?? []).map(toIncoming)} outgoing={waitingOut} decided={decided} decidedOut={decidedOut} canManage={canManage} canPay={canPay}
      customers={(customers.data ?? []).map(row => ({ id: row.id as string, name: partyName(row), bin: row.tax_id as string | null, names: [row.short_name as string | null, row.legal_name as string | null] }))}
      notes={{ wait: waitingOut.length >= OUT_LIMIT ? `Показаны ${OUT_LIMIT} последних списаний. Остальные появятся, когда разберёте эти.` : undefined,
        done: decided.length >= DECIDED_LIMIT || decidedOut.length >= DECIDED_LIMIT ? `Здесь последние ${DECIDED_LIMIT} решений по поступлениям и ${DECIDED_LIMIT} по списаниям.` : undefined }}/>

    {panel === "load" && <DocumentDrawer title="Загрузить выписку" subtitle="PDF Alatau City Bank или файл для 1С" closeHref={closed}>
      <BankStatementImport currencies={(currencies ?? []).map(row => row.code as string)} canImportIncoming={canManage} canPay={canPay}/>
    </DocumentDrawer>}
    {panel === "history" && <DocumentDrawer title="История загрузок" subtitle="Последние 50 выписок" closeHref={closed}>
      <div className="reference-list">{(imports ?? []).map(item => <article className="reference-row" key={item.id}><div><strong>{item.file_name}</strong><small>{item.account_number ?? "счёт не указан"} · {day(item.period_from)} — {day(item.period_to)}</small></div>
        <span className="reference-meta">поступлений {item.lines_total}, новых {item.lines_new}, разнесено {item.lines_matched}</span></article>)}{!imports?.length && <p className="empty-state">Выписки ещё не загружались.</p>}</div>
    </DocumentDrawer>}
  </section></main>;
}
