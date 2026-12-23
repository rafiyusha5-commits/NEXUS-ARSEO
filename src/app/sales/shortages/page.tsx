import { WorkflowHelp } from "@/components/workflow-help";
import { AppSidebar } from "@/components/app-sidebar";
import { ShortageReportView } from "@/components/sales/shortage-report";
import { requirePageUser } from "@/lib/auth/access";
import { businessToday } from "@/lib/dates/business-day";
import { parseShortageParams, type ShortageReport } from "@/lib/sales/order-shortage";

// What buyers ordered and did not get on time. The database computes the outcome and refuses without «Заказы: просмотр».
export default async function ShortagesPage({ searchParams }: { searchParams: Promise<{ view?: string; from?: string; to?: string }> }) {
  const { profile, roles, supabase } = await requirePageUser();
  const today = businessToday();
  const { view, from, to } = parseShortageParams(await searchParams, today);
  const { data, error } = await supabase.rpc("order_shortage_report", { p_from: from, p_to: to });
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="order-shortages"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Недопоставки</h1></div></header>
    <WorkflowHelp section="order-shortages"/>
    {error && <div className="setup-notice">{error.code === "42501" ? "Отчёт доступен с правом «Заказы: просмотр»." : "Не удалось загрузить недопоставки. Проверьте период и обновите страницу."}</div>}
    {!error && data && <ShortageReportView report={data as ShortageReport} view={view} today={today}/>}
  </section></main>;
}
