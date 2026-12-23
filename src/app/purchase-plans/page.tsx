import Link from "next/link";
import { approvePurchasePlan, archivePurchasePlan, createPurchasePlan, createPurchasePlanVersion, createShipmentFromPlan, removePurchasePlanLine, reviewPurchasePlan, savePurchasePlanLine, submitPurchasePlan } from "@/app/purchase-plans/actions";
import { AppSidebar } from "@/components/app-sidebar";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { PlanCard } from "@/components/replenishment/plan-card";
import { PlanGroups } from "@/components/replenishment/plan-groups";
import type { PlanProduct } from "@/components/replenishment/plan-line-form";
import { WorkflowHelp } from "@/components/workflow-help";
import { requirePageUser } from "@/lib/auth/access";
import { PLAN_STEPS, planHref, planId, planStep, type Plan, type PlanGoods, type PlanLine, type PlanStep } from "@/lib/replenishment/purchase-plans";
import { selectAll } from "@/lib/supabase/select-all";
import { dayText } from "@/lib/ui/format";

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
type Numeric = number | string;
type Name = { legal_name: string; short_name: string | null };
type Product = { internal_sku: string; name: unknown };
type PlanRow = { id: string; name: string; version: number; status: string; source: string | null; horizon_start: string; horizon_end: string; created_at: string; created_by: string | null; logistic_reviewed_at: string | null; approved_at: string | null;
  review_comment: string | null; supplier_id: string; forecast: One<{ name: string; version: number }>; supplier: One<Name> };
type GoodsRow = { id: string; purchase_plan_id: string; approved_quantity: Numeric; product: One<Product> };
type LineRow = GoodsRow & { product_id: string; forecast_demand: Numeric; stock_on_hand: Numeric; stock_in_transit: Numeric; stock_reserved: Numeric; safety_stock: Numeric; expiring_before_sale: Numeric; suggested_quantity: Numeric; rounded_quantity: Numeric;
  rounding_uom: string; pack_multiple: Numeric; planned_order_date: string | null; shipment_id: string | null; comment: string | null };
type ProductRow = Product & { id: string; product_packaging: { uom: string; units_per_parent: Numeric }[] | null };

const CODES = ["view", "detail", "create", "update", "review", "approve", "order", "archive"].map(code => `purchase_plans.${code}`);
const localized = (value: unknown) => { if (!value || typeof value !== "object") return "—"; const name = value as Record<string, unknown>; return String(name.ru ?? name.en ?? name.kz ?? "—"); };
const nameOf = (value: One<Name> | undefined) => { const name = one(value); return name ? name.short_name || name.legal_name : "Поставщик"; };
const NONE = { data: null };

// Purchase plans by supplier (owner decision 23.12.2026): the list, and what is open over it on the right by the address —
// a plan (?plan=) or «+ План» (?panel=new). The list reads the plans and what each orders in all; the products of the
// supplier, routes and employees, read on every visit before, only for the plan whose step needs them.
export default async function PurchasePlansPage({ searchParams }: { searchParams: Promise<{ plan?: string; panel?: string; success?: string; error?: string }> }) {
  const { profile, roles, supabase } = await requirePageUser();
  const query = await searchParams;
  const { data: granted } = await supabase.rpc("my_permissions", { p_codes: CODES });
  const access = new Set((granted ?? []) as string[]);
  if (!access.has("purchase_plans.view")) return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="purchase-plans"/><section className="workspace admin-workspace"><header className="topbar"><div><p className="eyebrow">Планирование</p><h1>План закупок</h1></div></header><div className="login-error admin-message">Нет доступа к планам закупок.</div></section></main>;
  const detail = access.has("purchase_plans.detail"), canCreate = access.has("purchase_plans.create");
  const asked = planId(query.plan), panel = !asked && query.panel === "new" && canCreate;

  const [{ data: rows, error }, { data: goodsRows, error: goodsError }, { data: lineRows, error: linesError }, { data: forecasts }, { data: suppliers }] = await Promise.all([
    selectAll((from, to) => supabase.from("purchase_plans").select("id,name,version,status,source,horizon_start,horizon_end,created_at,created_by,logistic_reviewed_at,approved_at,review_comment,supplier_id,forecast:forecasts(name,version),supplier:counterparties(legal_name,short_name)")
      .order("created_at", { ascending: false }).order("id").range(from, to).returns<PlanRow[]>()),
    detail ? selectAll((from, to) => supabase.from("purchase_plan_lines").select("id,purchase_plan_id,approved_quantity,product:products(internal_sku,name)").order("id").range(from, to).returns<GoodsRow[]>()) : { data: null, error: null },
    detail && asked ? selectAll((from, to) => supabase.from("purchase_plan_lines").select("*,product:products(internal_sku,name)").eq("purchase_plan_id", asked).order("created_at").order("id").range(from, to).returns<LineRow[]>()) : { data: null, error: null },
    panel ? supabase.from("forecasts").select("id,name,version,horizon_start,horizon_end").eq("status", "approved").order("approved_at", { ascending: false }) : NONE,
    panel ? selectAll((from, to) => supabase.from("counterparties").select("id,legal_name,short_name").eq("status", "active").overlaps("roles", ["supplier", "manufacturer"]).order("legal_name").order("id").range(from, to)) : NONE,
  ]);

  const plans: Plan[] = (rows ?? []).map(row => { const forecast = one(row.forecast); return { id: row.id, name: row.name, version: row.version, status: row.status, fromOrder: row.source === "supplier_order", forecast: forecast ? `«${forecast.name}», версия ${forecast.version}` : null,
    supplierId: row.supplier_id, supplier: nameOf(row.supplier), start: row.horizon_start, end: row.horizon_end, createdAt: row.created_at, reviewedAt: row.logistic_reviewed_at, approvedAt: row.approved_at, comment: row.review_comment, createdBy: row.created_by }; });
  const goods: Record<string, PlanGoods> = detail && !goodsError ? Object.fromEntries(plans.map(plan => [plan.id, { products: 0, pieces: 0, text: "" }])) : {};
  for (const row of goodsRows ?? []) { const total = goods[row.purchase_plan_id], product = one(row.product); if (total) { total.products += 1; total.pieces += Number(row.approved_quantity); total.text += ` ${product?.internal_sku ?? ""} ${localized(product?.name)}`; } }

  const plan = asked ? plans.find(item => item.id === asked) ?? null : null, step = plan && planStep(plan);
  const editing = plan && detail && step === "submit" && access.has("purchase_plans.update"), ordering = plan && detail && step === "order" && access.has("purchase_plans.order");
  const [{ data: products }, { data: routes }, { data: warehouses }, { data: currencies }, { data: people }] = await Promise.all([
    editing ? selectAll((from, to) => supabase.from("products").select("id,internal_sku,name,product_packaging(uom,units_per_parent),product_suppliers!inner(supplier_id,status)").eq("status", "active").eq("product_suppliers.supplier_id", plan.supplierId).eq("product_suppliers.status", "active")
      .order("internal_sku").order("id").range(from, to).returns<ProductRow[]>()) : NONE,
    ordering ? supabase.from("routes").select("id,name").eq("status", "active").order("origin_country") : NONE,
    ordering ? supabase.from("warehouses").select("id,code,name").eq("status", "active").eq("is_virtual", false).order("code") : NONE,
    ordering ? supabase.from("currencies").select("id,code").eq("is_active", true).order("code") : NONE,
    ordering ? supabase.from("profiles").select("id,full_name").eq("is_active", true).order("full_name") : NONE,
  ]);
  const lines: PlanLine[] | null = detail ? (lineRows ?? []).map(row => { const product = one(row.product); return { id: row.id, productId: row.product_id, sku: product?.internal_sku ?? "—", name: localized(product?.name), demand: Number(row.forecast_demand), stock: Number(row.stock_on_hand), transit: Number(row.stock_in_transit),
    reserved: Number(row.stock_reserved), safety: Number(row.safety_stock), expiring: Number(row.expiring_before_sale), suggested: Number(row.suggested_quantity), rounded: Number(row.rounded_quantity), unit: row.rounding_uom, pack: Number(row.pack_multiple), ordered: Number(row.approved_quantity),
    orderDate: row.planned_order_date, shipmentId: row.shipment_id, comment: row.comment }; }) : null;
  const offered: PlanProduct[] = (products ?? []).map(product => ({ id: product.id, label: `${product.internal_sku} · ${localized(product.name)}`, packs: Object.fromEntries((product.product_packaging ?? []).filter(pack => Number(pack.units_per_parent) > 0).map(pack => [pack.uom, Number(pack.units_per_parent)])) }));
  const mine = Object.fromEntries(Object.entries(PLAN_STEPS).map(([code, item]) => [code, detail && access.has(item.right)])) as Record<PlanStep, boolean>;
  const messages = <>{query.error && <div className="login-error admin-message" role="alert">{query.error}</div>}{query.success && <div className="login-success admin-message" role="status">{query.success}</div>}</>;

  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="purchase-plans"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Планирование</p><h1>План закупок</h1></div><div className="topbar-actions todo-menus">
      {canCreate && <Link className="primary button-link" href={planHref({ panel: "new" })} prefetch={false} scroll={false}>+ План</Link>}
      <DocumentMenu label="⋯" name="Связанные экраны" className="ghost todo-more">
        <Link href="/replenishment/stock" prefetch={false}>Хватит ли товара<small>остатки и продажи сейчас</small></Link>
        <Link href="/replenishment/order" prefetch={false}>Заказ поставщику<small>сколько заказать по расчёту</small></Link>
        <Link href="/forecasts" prefetch={false}>Прогнозы продаж<small>основание плана из прогноза</small></Link>
      </DocumentMenu></div></header>
    <WorkflowHelp section="purchasePlans"/>
    {!plan && !panel && messages}
    {(error || goodsError || linesError) && <div className="setup-notice">Не удалось загрузить данные раздела. Обновите страницу. Если ошибка повторится, сообщите администратору название раздела.</div>}
    {asked && !plan && !error && <div className="setup-notice">План не найден или у вас нет доступа к нему.</div>}
    <PlanGroups plans={plans} goods={goods} mine={mine} shown={`${plan?.id ?? ""}|${panel}`}/>
    {!plans.length && !error && <p className="todo-done">Планов закупок пока нет.{canCreate && " Создайте первый кнопкой «+ План»."}</p>}

    {plan && !linesError && <DocumentDrawer title={plan.name} subtitle={<>{plan.supplier} · версия {plan.version} · {dayText(plan.start)} — {dayText(plan.end)} · {plan.fromOrder ? "из заказа поставщику" : `прогноз ${plan.forecast ?? "—"}`}</>} closeHref={planHref()}>
      {messages}
      <PlanCard key={plan.id} plan={plan} lines={lines} products={offered} userId={profile.id} permissions={access}
        choices={{ routes: (routes ?? []).map(route => ({ id: route.id, label: localized(route.name) })), warehouses: (warehouses ?? []).map(place => ({ id: place.id, label: `${place.code} · ${localized(place.name)}` })),
          currencies: (currencies ?? []).map(currency => ({ id: currency.id, label: currency.code })), people: (people ?? []).map(person => ({ id: person.id, label: person.full_name })) }}
        actions={{ save: savePurchasePlanLine, remove: removePurchasePlanLine, submit: submitPurchasePlan, review: reviewPurchasePlan, approve: approvePurchasePlan, version: createPurchasePlanVersion, archive: archivePurchasePlan, order: createShipmentFromPlan }}/>
    </DocumentDrawer>}

    {panel && <DocumentDrawer title="Новый план" subtitle="План закупок одного поставщика" closeHref={planHref()}>
      {messages}<div className="doc-side plan-card">
      <section className="bank-answer"><p><b>По расчёту Nexus</b><small>Nexus посчитает, сколько заказать по остаткам, продажам и срокам поставщика. Вы поправите количество и нажмёте «В план закупок».</small></p>
        <p><Link className="primary button-link" href="/replenishment/order" prefetch={false}>Открыть «Заказ поставщику»</Link></p></section>
      <section className="bank-answer"><p><b>Из утверждённого прогноза</b><small>Создаётся пустой план на период прогноза, товары добавляете сами.</small></p>
        {forecasts?.length ? <EnteredForm action={createPurchasePlan} className="doc-form">
          <label className="doc-form-full">Название<input name="name" required minLength={2} maxLength={160} placeholder="Например: закупка на первый квартал"/></label>
          <label>Прогноз<select name="forecast_id" required defaultValue=""><option value="" disabled>Выберите прогноз</option>{forecasts.map(item => <option key={item.id} value={item.id}>{item.name}, версия {item.version} · {dayText(item.horizon_start)} — {dayText(item.horizon_end)}</option>)}</select></label>
          <label>Поставщик<select name="supplier_id" required defaultValue=""><option value="" disabled>Выберите поставщика</option>{suppliers?.map(item => <option key={item.id} value={item.id}>{item.short_name || item.legal_name}</option>)}</select></label>
          <PendingSubmitButton className="secondary" pendingText="Создаём…">Создать план</PendingSubmitButton></EnteredForm>
          : <p>Утверждённых прогнозов нет. <Link href="/forecasts" prefetch={false}>Открыть прогнозы</Link></p>}</section></div>
    </DocumentDrawer>}
  </section></main>;
}
