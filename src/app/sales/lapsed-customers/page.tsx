import { WorkflowHelp } from "@/components/workflow-help";
import { AppSidebar } from "@/components/app-sidebar";
import { LapsedCustomersList } from "@/components/sales/lapsed-customers-list";
import { requirePageUser } from "@/lib/auth/access";
import { parseRhythmParams, type RhythmReport } from "@/lib/sales/order-rhythm";

// Customers who order later than usual or stopped: for the employees who call them. The database computes the rhythm
// and refuses without «Заказы: просмотр» and «Покупатели: просмотр».
export default async function LapsedCustomersPage({ searchParams }: { searchParams: Promise<{ show?: string; mine?: string }> }) {
  const { show, mine } = parseRhythmParams(await searchParams);
  const { profile, roles, supabase } = await requirePageUser();
  const { data, error } = await supabase.rpc("customer_order_rhythm");
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="lapsed-customers"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Перестали заказывать</h1></div></header>
    <WorkflowHelp section="lapsed-customers"/>
    {error && <div className="setup-notice">Список доступен с правами «Заказы: просмотр» и «Покупатели: просмотр».</div>}
    {!error && data && <LapsedCustomersList report={data as RhythmReport} show={show} mine={mine} me={profile.id}/>}
  </section></main>;
}
