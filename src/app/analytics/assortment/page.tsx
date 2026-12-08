import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { AbcView, IdleView } from "@/components/analytics/assortment-report";
import { requirePageUser } from "@/lib/auth/access";
import {
  COVER_WEEKS, parseAssortmentParams, viewLabels, type AbcBasis, type AbcReport, type AssortmentView, type IdleReport,
} from "@/lib/analytics/assortment";

type Params = { view?: string; basis?: string; from?: string; to?: string; weeks?: string };

// Which products make the money (ABC) and which stock does not sell, in tenge. ABC needs reports.view and sales.view
// (profit also prices.purchase.view); the stock needs reports.view and inventory.view. The database refuses otherwise
// and leaves out the amounts the employee may not see.
export default async function AssortmentPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { profile, roles, supabase } = await requirePageUser();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date());
  const { view, basis, from, to, weeks } = parseAssortmentParams(params, today);
  const query = (next: Partial<{ view: AssortmentView; basis: AbcBasis; from: string; to: string; weeks: number }>) => {
    const values = { view, basis, from, to, weeks, ...next };
    return `?${new URLSearchParams({ view: values.view, basis: values.basis, from: values.from, to: values.to, weeks: String(values.weeks) })}`;
  };
  const result = view === "abc"
    ? await supabase.rpc("assortment_abc", { p_from: from, p_to: to, p_basis: basis })
    : await supabase.rpc("idle_stock", { p_weeks: weeks, p_cover_weeks: COVER_WEEKS });

  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="assortment"/><section className="workspace admin-workspace">
    <header className="topbar">
      <div><p className="eyebrow">Аналитика</p><h1>Ассортимент</h1></div>
      {!result.error && <div className="topbar-actions">
        <a className="ghost button-link" href={`/analytics/assortment/export${query({})}`}>Скачать XLSX</a>
      </div>}
    </header>
    <nav className="operation-tab-list" aria-label="Вид отчёта">{(Object.keys(viewLabels) as AssortmentView[]).map(key =>
      <Link key={key} className="operation-tab-button" aria-current={key === view ? "page" : undefined} href={query({ view: key })}>{viewLabels[key]}</Link>)}</nav>
    {result.error && <div className="setup-notice">{view === "abc"
      ? basis === "profit"
        ? <>ABC по прибыли доступен с правами «Отчёты», «Заказы: просмотр» и «Закупочные цены и себестоимость». <Link href={query({ basis: "revenue" })}>Открыть по выручке</Link></>
        : "ABC-анализ доступен с правами «Отчёты: просмотр» и «Заказы: просмотр»."
      : "Отчёт о товаре без продаж доступен с правами «Отчёты: просмотр» и «Остатки: просмотр»; суммы — ещё с правом «Закупочные цены и себестоимость»."}</div>}
    {!result.error && result.data && view === "abc" && <AbcView report={result.data as AbcReport} query={query} today={today}/>}
    {!result.error && result.data && view === "idle" && <IdleView report={result.data as IdleReport} query={query}/>}
  </section></main>;
}
