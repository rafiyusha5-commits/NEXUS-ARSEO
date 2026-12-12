import { AppSidebar } from "@/components/app-sidebar";
import { WorkflowHelp } from "@/components/workflow-help";
import { HistoryStartForm } from "@/components/replenishment/history-start-form";
import { StockCoverList } from "@/components/replenishment/stock-cover-list";
import { requirePageUser } from "@/lib/auth/access";
import { coverHref, parseCoverParams, type CoverReport } from "@/lib/replenishment/stock-cover";

// «Закупки → Хватит ли товара» (202612110100): how long the stock lasts for every product and warehouse. The database
// refuses without the rights to purchase plans, products, stock, orders and shipments.
type Params = { q?: string; supplier?: string; warehouse?: string; show?: string; weeks?: string; horizon?: string; error?: string; success?: string };
export default async function StockCoverPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const filters = parseCoverParams(params);
  const { profile, roles, supabase } = await requirePageUser();
  const { data, error } = await supabase.rpc("stock_cover", { p_weeks: filters.weeks });
  const report = data as CoverReport | null;
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="stock-cover"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Закупки</p><h1>Хватит ли товара</h1></div></header>
    <WorkflowHelp section="stock-cover"/>
    {params.error && <div className="login-error admin-message">{params.error}</div>}
    {params.success && <div className="login-success admin-message">{params.success}</div>}
    {error && <div className="setup-notice">Раздел доступен с правами «Планы закупок: детализация», «Товары: просмотр», «Остатки: просмотр», «Заказы: просмотр» и «Поставки: просмотр».</div>}
    {!error && report && <StockCoverList report={report} filters={filters} historyForm={<HistoryStartForm window={report} back={coverHref(filters, {})}/>}/>}
  </section></main>;
}
