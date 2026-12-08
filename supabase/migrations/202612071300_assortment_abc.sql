-- Assortment analysis (2026-12-07): ABC of the products and the stock that does not sell.
-- Defaults accepted by the owner damirator1-afk on 07.12.2026 («Давай 1 и 2»), see docs/assortment-analysis.md:
--   * ABC by revenue without VAT in tenge, or by gross profit; class A — the products that give the first 80 % of the
--     total, B — the next 15 %, C — the rest (a product whose own share crosses a border belongs to the upper class);
--   * the sales are the lines of the profitability report (private.profit_lines): only what was shipped, returns
--     reduce the period of the return; profit only of lines with complete data, as in that report;
--   * «не продаётся» — free stock (on hand minus reserved, real warehouses) of a product without a shipment for
--     p_weeks weeks (8 by default), counted from the later of the last shipment and the first receipt of the oldest
--     batch still on hand: a product that has just arrived is not idle; «лишний запас» — free stock for more than
--     p_cover_weeks weeks (26) of the shipments of the last 13 weeks;
--   * the money in that stock is its approved batch cost in tenge at today's official rate, as in loss_risk; without
--     prices.purchase.view the amounts are not returned at all.
-- Access: ABC — reports.view and sales.view (profit and profit classes also prices.purchase.view); the stock —
-- reports.view and inventory.view, as the loss report.
begin;

-- Pieces of free stock per product in real warehouses: for the stock column of ABC and for the idle stock.
create or replace function private.assortment_free_stock()
returns table(balance_id uuid, product_id uuid, batch_id uuid, warehouse_id uuid, batch_status text, expiry_date date,
              free_pieces numeric, reserved_pieces numeric, unit_landed_cost numeric, cost_currency_id uuid, cost_pieces numeric,
              stock_since date)
language sql stable security definer set search_path = '' set jit = off as $$
  with bal as (
    select bl.id, bl.batch_id, bl.warehouse_id, bl.uom, bl.quantity_on_hand - bl.quantity_reserved as free_qty, bl.quantity_reserved,
           b.product_id, b.status, b.expiry_date, b.unit_landed_cost, b.cost_currency_id, b.cost_uom, b.received_at
      from public.inventory_balances bl
      join public.inventory_batches b on b.id = bl.batch_id
      join public.warehouses w on w.id = bl.warehouse_id
     where bl.quantity_on_hand > bl.quantity_reserved and not w.is_virtual
  ), packs as (
    select q.product_id, q.uom, private.uom_pieces(q.product_id, q.uom) as pieces
      from (select distinct x.product_id, x.uom from bal x union select distinct x.product_id, coalesce(x.cost_uom, 'piece') from bal x) q
  ), received as (
    -- The first receipt of the batch; a batch made in advance by the packing list (202611280700) exists before it.
    select m.batch_id, min(m.created_at) as first_receipt
      from public.inventory_movements m
     where m.movement_type = 'receipt' and m.batch_id in (select x.batch_id from bal x)
     group by m.batch_id
  )
  select x.id, x.product_id, x.batch_id, x.warehouse_id, x.status, x.expiry_date,
         x.free_qty * pq.pieces, x.quantity_reserved * pq.pieces, x.unit_landed_cost, x.cost_currency_id, pc.pieces,
         (coalesce(r.first_receipt, x.received_at) at time zone 'Asia/Almaty')::date
    from bal x
    left join packs pq on pq.product_id = x.product_id and pq.uom = x.uom
    left join packs pc on pc.product_id = x.product_id and pc.uom = coalesce(x.cost_uom, 'piece')
    left join received r on r.batch_id = x.batch_id
$$;
revoke all on function private.assortment_free_stock() from public, anon, authenticated, service_role;

-- The class of a value by the share of the total before it: A while less than 80 % came before, B while less than 95 %.
create or replace function private.abc_class(p_value numeric, p_before numeric, p_total numeric)
returns text
language sql immutable set search_path = '' as $$
  select case when p_value is null then null
              when p_value <= 0 or coalesce(p_total, 0) <= 0 then 'C'
              when p_before < p_total * 0.80 then 'A'
              when p_before < p_total * 0.95 then 'B'
              else 'C' end
$$;
revoke all on function private.abc_class(numeric, numeric, numeric) from public, anon, authenticated, service_role;

-- ABC of the products sold in the period. p_basis: 'revenue' or 'profit' — the order of the rows and the class shown
-- first; both classes are in every row (the profit one only with purchase prices).
create or replace function public.assortment_abc(p_from date, p_to date, p_basis text default 'revenue')
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_amounts boolean;
  v_stock boolean;
  v_result jsonb;
begin
  if not (select private.has_permission('reports.view')) or not (select private.has_permission('sales.view')) then
    raise exception 'Нет доступа к ABC-анализу' using errcode = '42501';
  end if;
  v_amounts := (select private.has_permission('prices.purchase.view'));
  v_stock := (select private.has_permission('inventory.view'));
  if p_basis is null or p_basis not in ('revenue', 'profit') then raise exception 'Выберите основу: выручка или прибыль'; end if;
  if p_basis = 'profit' and not v_amounts then
    raise exception 'ABC по прибыли доступен с правом «Закупочные цены и себестоимость»' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3660 then raise exception 'Укажите период до 10 лет'; end if;

  with l as (select * from private.profit_lines(p_from, p_to)),
  stock as (
    -- Free stock now, with access to stock only.
    select x.product_id, sum(x.free_pieces) as pieces from private.assortment_free_stock() x where v_stock group by x.product_id
  ), agg as (
    select l.product_id,
           coalesce(sum(l.pieces), 0) as pieces,
           coalesce(sum(l.revenue_net_kzt), 0) as revenue,
           coalesce(sum(l.revenue_net_kzt) filter (where l.status = 'approved'), 0) as complete_revenue,
           sum(l.revenue_net_kzt - l.cost_kzt) filter (where l.status = 'approved') as profit,
           count(*) as lines,
           count(*) filter (where l.status <> 'approved') as incomplete_lines,
           count(*) filter (where l.revenue_net_kzt is null) as no_revenue_lines,
           count(distinct l.customer_id) filter (where l.kind = 'sale') as customers,
           count(distinct l.sale_id) filter (where l.kind = 'sale') as orders
      from l group by l.product_id
  ), ranked as (
    select a.*, p.internal_sku as sku, coalesce(p.name ->> 'ru', p.name ->> 'en', p.internal_sku) as name,
           private.loss_brand(a.product_id) as brand,
           sum(greatest(a.revenue, 0)) over (order by a.revenue desc, p.internal_sku, a.product_id rows unbounded preceding)
             - greatest(a.revenue, 0) as revenue_before,
           sum(greatest(a.revenue, 0)) over () as revenue_total,
           sum(greatest(a.profit, 0)) over (order by a.profit desc nulls last, p.internal_sku, a.product_id rows unbounded preceding)
             - greatest(a.profit, 0) as profit_before,
           sum(greatest(a.profit, 0)) over () as profit_total
      from agg a join public.products p on p.id = a.product_id
  ), classed as (
    select r.*, private.abc_class(r.revenue, r.revenue_before, r.revenue_total) as revenue_class,
           private.abc_class(r.profit, r.profit_before, r.profit_total) as profit_class,
           st.pieces as stock_pieces
      from ranked r
      left join stock st on st.product_id = r.product_id
  ), result_rows as (
    select c.*, case when p_basis = 'profit' then c.profit_class else c.revenue_class end as class
      from classed c
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'basis', p_basis, 'currency', 'KZT', 'amounts', v_amounts, 'stock', v_stock,
    'borders', jsonb_build_object('a', 80, 'b', 95),
    'totals', jsonb_build_object(
      'products', count(*), 'pieces', coalesce(sum(r.pieces), 0)::text, 'revenue', coalesce(sum(r.revenue), 0)::text,
      'profit', case when v_amounts then coalesce(sum(r.profit), 0)::text end,
      'lines', coalesce(sum(r.lines), 0), 'incomplete_lines', coalesce(sum(r.incomplete_lines), 0),
      'no_revenue_lines', coalesce(sum(r.no_revenue_lines), 0)),
    'classes', (select jsonb_object_agg(k.class, jsonb_build_object(
                   'products', (select count(*) from result_rows x where x.class = k.class),
                   'revenue', (select coalesce(sum(x.revenue), 0) from result_rows x where x.class = k.class)::text,
                   'profit', case when v_amounts then (select coalesce(sum(x.profit), 0) from result_rows x where x.class = k.class)::text end))
                  from (values ('A'), ('B'), ('C')) k(class)),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'product_id', r.product_id, 'sku', r.sku, 'name', r.name, 'brand', r.brand, 'class', r.class,
      'pieces', r.pieces::text, 'revenue', r.revenue::text,
      'revenue_share_pct', case when r.revenue_total > 0 and r.revenue > 0 then round(r.revenue / r.revenue_total * 100, 2)::text end,
      'revenue_cum_pct', case when r.revenue_total > 0 and r.revenue > 0 then round((r.revenue_before + r.revenue) / r.revenue_total * 100, 2)::text end,
      'revenue_class', r.revenue_class,
      'profit', case when v_amounts then r.profit::text end,
      'margin_pct', case when v_amounts and r.complete_revenue <> 0 then round(r.profit / r.complete_revenue * 100, 2)::text end,
      'profit_share_pct', case when v_amounts and r.profit_total > 0 and r.profit > 0 then round(r.profit / r.profit_total * 100, 2)::text end,
      'profit_cum_pct', case when v_amounts and r.profit_total > 0 and r.profit > 0 then round((r.profit_before + r.profit) / r.profit_total * 100, 2)::text end,
      'profit_class', case when v_amounts then r.profit_class end,
      'customers', r.customers, 'orders', r.orders, 'lines', r.lines, 'incomplete_lines', r.incomplete_lines,
      'no_revenue_lines', r.no_revenue_lines,
      'stock_pieces', case when v_stock then coalesce(r.stock_pieces, 0)::text end)
      order by case when p_basis = 'profit' then r.profit else r.revenue end desc nulls last, r.sku), '[]'::jsonb))
    into v_result
    from result_rows r;
  return v_result;
end $$;
revoke all on function public.assortment_abc(date, date, text) from public, anon, authenticated, service_role;
grant execute on function public.assortment_abc(date, date, text) to authenticated;

-- Stock that does not sell: products whose free stock lies without a shipment for p_weeks weeks («не продаётся»), and
-- products with free stock for more than p_cover_weeks weeks of their recent shipments («лишний запас»).
create or replace function public.idle_stock(p_weeks integer default 8, p_cover_weeks integer default 26)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_today date := private.business_today();
  v_kzt uuid := (select id from public.currencies where code = 'KZT');
  v_amounts boolean;
  v_result jsonb;
begin
  if not (select private.has_permission('reports.view')) or not (select private.has_permission('inventory.view')) then
    raise exception 'Нет доступа к отчёту о товаре без продаж' using errcode = '42501';
  end if;
  if p_weeks is null or p_weeks not between 2 and 104 then raise exception 'Укажите от 2 до 104 недель без продаж'; end if;
  if p_cover_weeks is null or p_cover_weeks not between 4 and 208 then raise exception 'Укажите запас от 4 до 208 недель'; end if;
  v_amounts := (select private.has_permission('prices.purchase.view'));

  with s as (select * from private.assortment_free_stock()),
  rates as (
    select z.cur, r.rate
      from (select distinct x.cost_currency_id as cur from s x where x.cost_currency_id is not null) z
      cross join lateral private.official_conversion(z.cur, v_kzt, v_today) r
  ), items as (
    select x.*,
           case when x.unit_landed_cost is null or x.free_pieces is null or x.cost_pieces is null or x.cost_pieces <= 0 or r.rate is null then null
                else round(x.free_pieces / x.cost_pieces * x.unit_landed_cost * r.rate, 2) end as cost_kzt,
           case when x.free_pieces is null then 'no_packaging'
                when x.unit_landed_cost is null or x.cost_currency_id is null then 'no_cost'
                when x.cost_pieces is null or x.cost_pieces <= 0 then 'no_packaging'
                when r.rate is null then 'no_rate'
                else 'complete' end as status,
           exists (select 1 from public.commercial_program_lines pl
                     join public.commercial_programs p on p.id = pl.commercial_program_id
                    where pl.inventory_balance_id = x.balance_id and p.status in ('approved', 'ordered')) as in_program
      from s x left join rates r on r.cur = x.cost_currency_id
  ), stock as (
    select i.product_id, sum(i.free_pieces) as pieces, sum(i.cost_kzt) as cost_kzt,
           count(*) filter (where i.status <> 'complete') as incomplete,
           min(i.stock_since) as stock_since, min(i.expiry_date) as nearest_expiry,
           count(distinct i.warehouse_id) as warehouses,
           bool_or(i.batch_status in ('quarantine', 'blocked')) as held, bool_or(i.in_program) as in_program
      from items i group by i.product_id
  ), shipped as (
    -- Shipments of these products (issue movements of order lines), on the shipment date as in the profitability report.
    select q.product_id, max(q.d) as last_sale, sum(q.qty * pk.pieces) filter (where q.d > v_today - 91) as sold_13w
      from (select i.product_id, m.uom, m.quantity as qty,
                   coalesce(sa.historical_shipment_date, (m.created_at at time zone 'Asia/Almaty')::date) as d
              from public.inventory_movements m
              join public.sale_items i on i.id = m.sale_item_id
              join public.sales sa on sa.id = i.sale_id
             where m.movement_type = 'issue' and i.product_id in (select st.product_id from stock st)) q
      left join lateral (select private.uom_pieces(q.product_id, q.uom) as pieces) pk on true
     group by q.product_id
  ), product_rows as (
    select st.*, p.internal_sku as sku, coalesce(p.name ->> 'ru', p.name ->> 'en', p.internal_sku) as name,
           private.loss_brand(st.product_id) as brand,
           sh.last_sale, coalesce(sh.sold_13w, 0) as sold_13w,
           v_today - greatest(sh.last_sale, st.stock_since) as idle_days,
           case when coalesce(sh.sold_13w, 0) > 0 then round(st.pieces / (sh.sold_13w / 13.0), 1) end as cover_weeks
      from stock st
      join public.products p on p.id = st.product_id
      left join shipped sh on sh.product_id = st.product_id
  ), flagged as (
    select r.*, case when r.idle_days >= p_weeks * 7 then 'idle'
                     when r.cover_weeks > p_cover_weeks then 'overstock' end as kind
      from product_rows r
  )
  select jsonb_build_object(
    'date', v_today, 'weeks', p_weeks, 'cover_weeks', p_cover_weeks, 'currency', 'KZT', 'amounts', v_amounts,
    'totals', jsonb_build_object(
      'stock', jsonb_build_object('products', count(*), 'pieces', coalesce(sum(f.pieces), 0)::text,
                                  'cost_kzt', case when v_amounts then coalesce(sum(f.cost_kzt), 0)::text end),
      'idle', jsonb_build_object('products', count(*) filter (where f.kind = 'idle'),
                                 'pieces', coalesce(sum(f.pieces) filter (where f.kind = 'idle'), 0)::text,
                                 'cost_kzt', case when v_amounts then coalesce(sum(f.cost_kzt) filter (where f.kind = 'idle'), 0)::text end,
                                 'incomplete', coalesce(sum(f.incomplete) filter (where f.kind = 'idle'), 0)),
      'overstock', jsonb_build_object('products', count(*) filter (where f.kind = 'overstock'),
                                      'pieces', coalesce(sum(f.pieces) filter (where f.kind = 'overstock'), 0)::text,
                                      'cost_kzt', case when v_amounts then coalesce(sum(f.cost_kzt) filter (where f.kind = 'overstock'), 0)::text end,
                                      'incomplete', coalesce(sum(f.incomplete) filter (where f.kind = 'overstock'), 0))),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'product_id', f.product_id, 'sku', f.sku, 'name', f.name, 'brand', f.brand, 'kind', f.kind,
      'pieces', f.pieces::text, 'cost_kzt', case when v_amounts then f.cost_kzt::text end, 'incomplete', f.incomplete,
      'last_sale', f.last_sale, 'stock_since', f.stock_since, 'idle_days', f.idle_days,
      'sold_13w', f.sold_13w::text, 'cover_weeks', f.cover_weeks::text,
      'nearest_expiry', f.nearest_expiry, 'warehouses', f.warehouses, 'held', f.held, 'in_program', f.in_program)
      order by case when v_amounts then f.cost_kzt end desc nulls last, f.idle_days desc, f.sku)
      filter (where f.kind is not null), '[]'::jsonb))
    into v_result
    from flagged f;
  return v_result;
end $$;
revoke all on function public.idle_stock(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.idle_stock(integer, integer) to authenticated;

commit;
