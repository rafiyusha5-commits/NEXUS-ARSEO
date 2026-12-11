-- «Хватит ли товара» (2026-12-11), step 1 of the replenishment from the Odoo comparison: for every product and real
-- warehouse — the stock, the reserve, what is on the way, the open orders and the shipped sales of the last weeks. The
-- page projects from these when the product runs out (src/lib/replenishment/stock-cover.ts). Request of the owner
-- damirator1-afk on 11.12.2026: a list filtered by the article and a card of one product; the principle of the
-- «Автозаказ Казахстан» (202611080300), nothing new is calculated or stored except the date below.
--   * Stock: batches «available» whose expiry is today or later; quarantine, blocked and expired stock is shown apart
--     and is not counted. Pieces through private.uom_pieces; a balance without the conversion is flagged, not guessed.
--   * On the way: import lines not received yet, of shipments that are not cancelled, closed or on hold, by vehicles
--     that are not cancelled or unloaded — the shipped quantity, else the confirmed one (as the Автозаказ). A vehicle
--     that arrived is available today; a planned arrival in the past or no date is shown apart and is not counted. A
--     line ordered but not confirmed by the supplier is shown apart and is not counted either.
--   * Open orders: reserved and confirmed customer orders of the warehouse, on their planned date (today if it passed).
--   * Sales: shipped orders, by the business date of the shipment, as the Автозаказ — returns do not reduce them.
--   * Since Nexus does not have all sales yet (from 01.01.2027 it will), the employee states from which date the sales
--     in Nexus are complete (sales_history_coverage). The window of the average starts no earlier than that date; until
--     the date is stated the page says that the history is not confirmed.
-- Access: purchase plans (detail), products, stock, orders and shipments — the people who plan the purchases. Names of
-- the customers need «Покупатели: просмотр», of the suppliers «Поставщики: просмотр». No prices are read or returned.
begin;

create or replace function private.can_view_stock_cover() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and private.has_permission('purchase_plans.detail') and private.has_permission('products.view')
     and private.has_permission('inventory.view') and private.has_permission('sales.view')
     and private.has_permission('shipments.view')
$$;
revoke all on function private.can_view_stock_cover() from public, anon, authenticated, service_role;

-- From which date all the shipped sales are in Nexus. The latest row applies; earlier rows are the history of decisions.
create table if not exists public.sales_history_coverage (
  id uuid primary key default gen_random_uuid(),
  complete_from date not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists sales_history_coverage_latest_idx on public.sales_history_coverage(created_at desc, id desc);
create index if not exists sales_history_coverage_actor_idx on public.sales_history_coverage(created_by);
alter table public.sales_history_coverage enable row level security;
revoke all on public.sales_history_coverage from public, anon, authenticated, service_role;
-- Read and written only through the functions below.

create or replace function public.set_sales_history_start(p_complete_from date, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_latest public.sales_history_coverage; v_id uuid;
begin
  if not (select private.can_view_stock_cover()) or not (select private.has_permission('purchase_plans.create')) then
    raise exception 'Дату полной истории продаж указывает сотрудник с правом создавать планы закупок' using errcode = '42501';
  end if;
  if p_complete_from is null or p_complete_from > private.business_today() then raise exception 'Укажите дату не позже сегодняшней'; end if;
  if p_complete_from < date '2000-01-01' then raise exception 'Проверьте дату'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 1000 then raise exception 'Укажите основание: от 3 до 1000 символов'; end if;
  perform pg_advisory_xact_lock(hashtext('public.sales_history_coverage'));
  select * into v_latest from public.sales_history_coverage order by created_at desc, id desc limit 1;
  -- The same decision again (a double click, a retry) does not add a row.
  if v_latest.id is not null and v_latest.complete_from = p_complete_from and v_latest.reason = btrim(p_reason) then return v_latest.id; end if;
  insert into public.sales_history_coverage(complete_from, reason) values (p_complete_from, btrim(p_reason)) returning id into v_id;
  insert into public.audit_log(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  values (auth.uid(), 'sales_history_start_set', 'sales_history_coverage', v_id::text,
          case when v_latest.id is not null then jsonb_build_object('complete_from', v_latest.complete_from, 'reason', v_latest.reason) end,
          jsonb_build_object('complete_from', p_complete_from, 'reason', btrim(p_reason)));
  return v_id;
end $$;
revoke all on function public.set_sales_history_start(date, text) from public, anon, authenticated, service_role;
grant execute on function public.set_sales_history_start(date, text) to authenticated;

-- The window of the average sales: p_weeks whole weeks up to yesterday, not before the date of the complete history.
create or replace function private.stock_cover_window(p_weeks integer)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with today as (select private.business_today() as d),
  latest as (select c.*, p.full_name as by_name
               from public.sales_history_coverage c left join public.profiles p on p.id = c.created_by
              order by c.created_at desc, c.id desc limit 1),
  w as (select t.d, greatest(t.d - p_weeks * 7, coalesce((select l.complete_from from latest l), t.d - p_weeks * 7)) as f, t.d - 1 as e from today t)
  select jsonb_build_object(
    'as_of', w.d, 'weeks', p_weeks, 'from', w.f, 'to', w.e, 'days', greatest(0, w.e - w.f + 1),
    'confirmed', exists (select 1 from latest),
    'complete_from', (select l.complete_from from latest l), 'reason', (select l.reason from latest l),
    'set_by', (select l.by_name from latest l), 'set_at', (select l.created_at from latest l),
    'shortened', exists (select 1 from latest l where l.complete_from > w.d - p_weeks * 7))
  from w
$$;
revoke all on function private.stock_cover_window(integer) from public, anon, authenticated, service_role;

-- One row per product and real warehouse that has anything: stock, stock that cannot be sold, something on the way,
-- open orders or sales in the window. p_product narrows to one product (the card of the product).
create or replace function private.stock_cover_rows(p_from date, p_to date, p_product uuid default null)
returns table(product_id uuid, warehouse_id uuid, data jsonb)
language sql stable security definer set search_path = '' set jit = off as $$
  with today as (select private.business_today() as d),
  wh as (select w.id from public.warehouses w where w.status = 'active' and not w.is_virtual),
  stock as (
    select ib.product_id, b.warehouse_id,
           (ib.status = 'available' and ib.expiry_date >= (select d from today)) as usable,
           (b.quantity_on_hand * private.uom_pieces(ib.product_id, b.uom)) as on_hand,
           (b.quantity_reserved * private.uom_pieces(ib.product_id, b.uom)) as reserved,
           ib.expiry_date, private.uom_pieces(ib.product_id, b.uom) is null as unknown
      from public.inventory_balances b
      join public.inventory_batches ib on ib.id = b.batch_id
     where b.quantity_on_hand > 0 and b.warehouse_id in (select id from wh)
       and (p_product is null or ib.product_id = p_product)
  ), stock_agg as (
    select s.product_id, s.warehouse_id,
           coalesce(sum(s.on_hand) filter (where s.usable), 0) as on_hand,
           coalesce(sum(s.reserved) filter (where s.usable), 0) as reserved,
           coalesce(sum(s.on_hand) filter (where not s.usable), 0) as unusable,
           min(s.expiry_date) filter (where s.usable) as nearest_expiry,
           bool_or(s.unknown) as unknown
      from stock s group by s.product_id, s.warehouse_id
  ), inbound as (
    select i.product_id, s.destination_warehouse_id as warehouse_id,
           coalesce(i.shipped_quantity, i.confirmed_quantity) * private.uom_pieces(i.product_id, i.uom) as quantity,
           i.ordered_quantity * private.uom_pieces(i.product_id, i.uom) as ordered,
           case when t.status = 'arrived' then (select d from today) else coalesce(t.planned_arrival_date, s.planned_arrival_date) end as arrival,
           private.uom_pieces(i.product_id, i.uom) is null as unknown
      from public.shipment_items i
      join public.shipments s on s.id = i.shipment_id
      left join public.shipment_transports t on t.id = i.shipment_transport_id
     where s.type = 'import' and s.status not in ('cancelled', 'closed', 'on_hold')
       and coalesce(t.status, 'planned') not in ('cancelled', 'unloaded')
       and i.received_quantity is null and s.destination_warehouse_id in (select id from wh)
       and (p_product is null or i.product_id = p_product)
  ), inbound_agg as (
    select x.product_id, x.warehouse_id,
           coalesce(jsonb_agg(jsonb_build_object('date', x.arrival, 'quantity', x.quantity) order by x.arrival)
             filter (where x.quantity > 0 and x.arrival >= (select d from today)), '[]'::jsonb) as dated,
           coalesce(sum(x.quantity) filter (where x.quantity > 0 and x.arrival < (select d from today)), 0) as overdue,
           coalesce(sum(x.quantity) filter (where x.quantity > 0 and x.arrival is null), 0) as undated,
           coalesce(sum(x.ordered) filter (where x.quantity is null), 0) as unconfirmed,
           bool_or(x.unknown) as unknown
      from inbound x group by x.product_id, x.warehouse_id
  ), orders as (
    select i.product_id, s.warehouse_id, greatest(s.planned_shipment_date, (select d from today)) as due,
           i.quantity * private.uom_pieces(i.product_id, i.uom) as quantity,
           private.uom_pieces(i.product_id, i.uom) is null as unknown
      from public.sale_items i join public.sales s on s.id = i.sale_id
     where s.status in ('reserved', 'confirmed') and s.warehouse_id in (select id from wh)
       and (p_product is null or i.product_id = p_product)
  ), orders_agg as (
    select o.product_id, o.warehouse_id,
           coalesce(jsonb_agg(jsonb_build_object('date', o.due, 'quantity', o.quantity) order by o.due) filter (where o.quantity is not null), '[]'::jsonb) as due,
           bool_or(o.unknown) as unknown
      from orders o group by o.product_id, o.warehouse_id
  ), sold as (
    select i.product_id, s.warehouse_id, private.business_date(s.shipped_at) as day,
           i.quantity * private.uom_pieces(i.product_id, i.uom) as quantity,
           private.uom_pieces(i.product_id, i.uom) is null as unknown
      from public.sale_items i join public.sales s on s.id = i.sale_id
     where s.status = 'shipped' and s.shipped_at is not null and s.warehouse_id in (select id from wh)
       and private.business_date(s.shipped_at) between p_from and p_to
       and (p_product is null or i.product_id = p_product)
  ), sold_agg as (
    select x.product_id, x.warehouse_id, coalesce(sum(x.quantity), 0) as quantity, count(distinct x.day)::integer as days,
           bool_or(x.unknown) as unknown
      from sold x group by x.product_id, x.warehouse_id
  ), keys as (
    select k.product_id, k.warehouse_id from stock_agg k
    union select k.product_id, k.warehouse_id from inbound_agg k
    union select k.product_id, k.warehouse_id from orders_agg k
    union select k.product_id, k.warehouse_id from sold_agg k
  )
  select k.product_id, k.warehouse_id, jsonb_build_object(
           'warehouse_id', k.warehouse_id,
           'on_hand', coalesce(st.on_hand, 0)::text, 'reserved', coalesce(st.reserved, 0)::text,
           'unusable', coalesce(st.unusable, 0)::text, 'nearest_expiry', st.nearest_expiry,
           'inbound', coalesce(ia.dated, '[]'::jsonb), 'inbound_overdue', coalesce(ia.overdue, 0)::text,
           'inbound_undated', coalesce(ia.undated, 0)::text, 'unconfirmed', coalesce(ia.unconfirmed, 0)::text,
           'orders', coalesce(oa.due, '[]'::jsonb), 'sold', coalesce(sa.quantity, 0)::text, 'sale_days', coalesce(sa.days, 0),
           'uom_unknown', coalesce(st.unknown, false) or coalesce(ia.unknown, false) or coalesce(oa.unknown, false) or coalesce(sa.unknown, false))
    from keys k
    left join stock_agg st on st.product_id = k.product_id and st.warehouse_id = k.warehouse_id
    left join inbound_agg ia on ia.product_id = k.product_id and ia.warehouse_id = k.warehouse_id
    left join orders_agg oa on oa.product_id = k.product_id and oa.warehouse_id = k.warehouse_id
    left join sold_agg sa on sa.product_id = k.product_id and sa.warehouse_id = k.warehouse_id
$$;
revoke all on function private.stock_cover_rows(date, date, uuid) from public, anon, authenticated, service_role;

-- Name, supplier and articles of a product, for the list and the card. The supplier's name needs suppliers.view.
create or replace function private.stock_cover_product_info(p_product_id uuid, p_suppliers boolean)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'product_id', p.id, 'sku', p.internal_sku, 'name', coalesce(p.name ->> 'ru', p.name ->> 'en', p.internal_sku),
    'brand', p.brand, 'status', p.status, 'shelf_life_days', p.shelf_life_days,
    'box_pieces', trim_scale(private.uom_pieces(p.id, 'box'))::text,
    'supplier_id', ps.supplier_id, 'supplier', case when p_suppliers then c.legal_name end,
    'articles', coalesce((select jsonb_agg(distinct i.value) from public.product_identifiers i
                           where i.product_id = p.id and i.identifier_type = 'supplier_sku'), '[]'::jsonb),
    'barcodes', coalesce((select jsonb_agg(distinct i.value) from public.product_identifiers i
                           where i.product_id = p.id and i.identifier_type in ('gtin', 'unit_barcode', 'box_barcode')), '[]'::jsonb))
    from public.products p
    left join public.product_suppliers ps on ps.product_id = p.id and ps.status = 'active'
    left join public.counterparties c on c.id = ps.supplier_id
   where p.id = p_product_id
$$;
revoke all on function private.stock_cover_product_info(uuid, boolean) from public, anon, authenticated, service_role;

-- The list: every product and warehouse with anything, the warehouses and the suppliers for the filters.
create or replace function public.stock_cover(p_weeks integer default 8)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare v_window jsonb; v_suppliers boolean;
begin
  if not (select private.can_view_stock_cover()) then
    raise exception 'Нужны права на планы закупок, товары, остатки, заказы и поставки' using errcode = '42501';
  end if;
  if p_weeks is null or p_weeks not between 1 and 52 then raise exception 'Период продаж — от 1 до 52 недель'; end if;
  v_suppliers := (select private.has_permission('suppliers.view'));
  v_window := private.stock_cover_window(p_weeks);
  return v_window || jsonb_build_object(
    'can_set_history', (select private.has_permission('purchase_plans.create')),
    'warehouses', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', coalesce(w.name ->> 'ru', w.code)) order by w.code), '[]'::jsonb)
                     from public.warehouses w where w.status = 'active' and not w.is_virtual),
    'suppliers', case when v_suppliers then (
                   select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name), '[]'::jsonb)
                     from public.counterparties c
                    where exists (select 1 from public.product_suppliers ps where ps.supplier_id = c.id and ps.status = 'active')) else '[]'::jsonb end,
    'rows', (select coalesce(jsonb_agg(private.stock_cover_product_info(r.product_id, v_suppliers) || r.data
                                       order by p.internal_sku, r.warehouse_id), '[]'::jsonb)
               from private.stock_cover_rows((v_window ->> 'from')::date, (v_window ->> 'to')::date) r
               join public.products p on p.id = r.product_id));
end $$;
revoke all on function public.stock_cover(integer) from public, anon, authenticated, service_role;
grant execute on function public.stock_cover(integer) to authenticated;

-- The card of one product: the same numbers for every real warehouse, and what they are made of — batches, lines on
-- the way, open orders and the sales by week (13 weeks up to yesterday; weeks before the complete history are marked).
create or replace function public.stock_cover_product(p_product_id uuid, p_weeks integer default 8)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare v_window jsonb; v_suppliers boolean; v_customers boolean; v_today date := private.business_today(); v_weeks_from date;
begin
  if not (select private.can_view_stock_cover()) then
    raise exception 'Нужны права на планы закупок, товары, остатки, заказы и поставки' using errcode = '42501';
  end if;
  if p_weeks is null or p_weeks not between 1 and 52 then raise exception 'Период продаж — от 1 до 52 недель'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'Товар не найден'; end if;
  v_suppliers := (select private.has_permission('suppliers.view'));
  v_customers := (select private.has_permission('customers.view'));
  v_window := private.stock_cover_window(p_weeks);
  v_weeks_from := date_trunc('week', ((v_today - 1) - 12 * 7)::timestamp)::date;
  return v_window || jsonb_build_object(
    'product', private.stock_cover_product_info(p_product_id, v_suppliers),
    'can_set_history', (select private.has_permission('purchase_plans.create')),
    'warehouses', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', coalesce(w.name ->> 'ru', w.code)) order by w.code), '[]'::jsonb)
                     from public.warehouses w where w.status = 'active' and not w.is_virtual),
    'rows', (select coalesce(jsonb_agg(r.data order by r.warehouse_id), '[]'::jsonb)
               from private.stock_cover_rows((v_window ->> 'from')::date, (v_window ->> 'to')::date, p_product_id) r),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object(
                  'warehouse_id', b.warehouse_id, 'batch', ib.batch_number, 'status', ib.status,
                  'expired', ib.expiry_date < v_today, 'expiry', ib.expiry_date, 'manufactured', ib.manufacture_date,
                  'on_hand', (b.quantity_on_hand * private.uom_pieces(ib.product_id, b.uom))::text,
                  'reserved', (b.quantity_reserved * private.uom_pieces(ib.product_id, b.uom))::text,
                  'shelf_pct', private.sale_shelf_life_pct(ib.expiry_date, ib.manufacture_date, p.shelf_life_days, v_today)::text)
                  order by ib.expiry_date, ib.batch_number, b.warehouse_id), '[]'::jsonb)
                  from public.inventory_balances b
                  join public.inventory_batches ib on ib.id = b.batch_id
                  join public.products p on p.id = ib.product_id
                  join public.warehouses w on w.id = b.warehouse_id
                 where ib.product_id = p_product_id and b.quantity_on_hand > 0 and w.status = 'active' and not w.is_virtual),
    'inbound', (select coalesce(jsonb_agg(jsonb_build_object(
                  'shipment_id', s.id, 'shipment_number', s.shipment_number, 'vehicle', t.sequence_no,
                  'warehouse_id', s.destination_warehouse_id, 'shipment_status', s.status, 'vehicle_status', t.status,
                  'quantity', (coalesce(i.shipped_quantity, i.confirmed_quantity) * private.uom_pieces(i.product_id, i.uom))::text,
                  'ordered', (i.ordered_quantity * private.uom_pieces(i.product_id, i.uom))::text,
                  'arrival', case when t.status = 'arrived' then coalesce(t.actual_arrival_date, v_today) else coalesce(t.planned_arrival_date, s.planned_arrival_date) end,
                  'arrived', t.status = 'arrived')
                  order by coalesce(t.planned_arrival_date, s.planned_arrival_date) nulls last, s.shipment_number, t.sequence_no), '[]'::jsonb)
                  from public.shipment_items i
                  join public.shipments s on s.id = i.shipment_id
                  join public.warehouses w on w.id = s.destination_warehouse_id
                  left join public.shipment_transports t on t.id = i.shipment_transport_id
                 where i.product_id = p_product_id and s.type = 'import' and s.status not in ('cancelled', 'closed', 'on_hold')
                   and coalesce(t.status, 'planned') not in ('cancelled', 'unloaded') and i.received_quantity is null
                   and w.status = 'active' and not w.is_virtual),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
                  'sale_id', s.id, 'sale_number', s.sale_number, 'status', s.status, 'warehouse_id', s.warehouse_id,
                  'customer', case when v_customers then coalesce(c.short_name, c.legal_name) end,
                  'planned', s.planned_shipment_date,
                  'quantity', (i.quantity * private.uom_pieces(i.product_id, i.uom))::text,
                  'reserved', (select coalesce(sum(rv.quantity * private.uom_pieces(i.product_id, bl.uom)), 0)
                                 from public.inventory_reservations rv join public.inventory_balances bl on bl.id = rv.inventory_balance_id
                                where rv.sale_item_id = i.id and rv.status = 'active')::text)
                  order by s.planned_shipment_date, s.sale_number), '[]'::jsonb)
                  from public.sale_items i
                  join public.sales s on s.id = i.sale_id
                  join public.counterparties c on c.id = s.customer_id
                  join public.warehouses w on w.id = s.warehouse_id
                 where i.product_id = p_product_id and s.status in ('reserved', 'confirmed') and w.status = 'active' and not w.is_virtual),
    'weekly_from', v_weeks_from,
    'weekly', (select coalesce(jsonb_agg(jsonb_build_object('week', x.week, 'warehouse_id', x.warehouse_id, 'quantity', x.quantity::text)
                                         order by x.week, x.warehouse_id), '[]'::jsonb)
                 from (select date_trunc('week', private.business_date(s.shipped_at)::timestamp)::date as week, s.warehouse_id,
                              sum(i.quantity * private.uom_pieces(i.product_id, i.uom)) as quantity
                         from public.sale_items i
                         join public.sales s on s.id = i.sale_id
                         join public.warehouses w on w.id = s.warehouse_id
                        where i.product_id = p_product_id and s.status = 'shipped' and s.shipped_at is not null
                          and w.status = 'active' and not w.is_virtual
                          and private.business_date(s.shipped_at) between v_weeks_from and v_today - 1
                        group by 1, 2) x));
end $$;
revoke all on function public.stock_cover_product(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.stock_cover_product(uuid, integer) to authenticated;

commit;
