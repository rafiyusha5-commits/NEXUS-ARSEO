import { notFound } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { HistoryStartForm } from "@/components/replenishment/history-start-form";
import { StockCoverCard } from "@/components/replenishment/stock-cover-card";
import { requirePageUser } from "@/lib/auth/access";
import { parseCoverParams, type ProductCover } from "@/lib/replenishment/stock-cover";

// The card of one product in «Хватит ли товара» (202612110100).
type Params = { weeks?: string; horizon?: string; error?: string; success?: string };
export default async function StockCoverProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const query = await searchParams;
  const filters = parseCoverParams(query);
  const { profile, roles, supabase } = await requirePageUser();
  const { data, error } = await supabase.rpc("stock_cover_product", { p_product_id: id, p_weeks: filters.weeks });
  if (error?.message?.includes("Товар не найден")) notFound();
  const cover = data as ProductCover | null;
  const self = `/replenishment/stock/${id}${filters.weeks !== 8 ? `?weeks=${filters.weeks}` : ""}`;
  const back = `/replenishment/stock?q=${encodeURIComponent(cover?.product.sku ?? "")}${filters.weeks !== 8 ? `&weeks=${filters.weeks}` : ""}`;
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="stock-cover"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Хватит ли товара</p><h1>{cover ? cover.product.sku : "Товар"}</h1></div></header>
    {query.error && <div className="login-error admin-message">{query.error}</div>}
    {query.success && <div className="login-success admin-message">{query.success}</div>}
    {error && <div className="setup-notice">Карточка доступна с правами «Планы закупок: детализация», «Товары: просмотр», «Остатки: просмотр», «Заказы: просмотр» и «Поставки: просмотр».</div>}
    {!error && cover && <StockCoverCard cover={cover} horizon={filters.horizon} back={back} historyForm={cover.confirmed ? null : <HistoryStartForm window={cover} back={self}/>}/>}
  </section></main>;
}
