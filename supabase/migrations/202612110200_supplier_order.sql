-- «Заказ поставщику» (2026-12-11), step 2 of the replenishment: what to order from one supplier. Answers of the owner
-- damirator1-afk on 11.12.2026: imports always arrive in Aktobe (the main hub) and are then taken to the warehouses;
-- orders go by trucks, the multiple of a product is a box or a pallet (pieces in them are in the packaging from the
-- calculator); how often a supplier is ordered from varies — the days the order covers are chosen per calculation.
-- The calculation is in src/lib/replenishment/supplier-order.ts, by the principle of the «Автозаказ Казахстан»
-- (202611080300): the demand of the horizon is the larger of the average sales and the open orders, plus a safety
-- stock of serviceZ × the deviation of the daily sales × √horizon; stock that spoils before it sells does not count.
-- The database keeps the settings of a supplier (every decision with its reason) and returns the facts: the numbers of
-- «Хватит ли товара» (202612110100) for the supplier's products, the squares of the daily sales and the usable batches.
-- Nothing is ordered, reserved or changed. Access: as «Хватит ли товара»; settings — «Планы закупок: создание».
begin;

create table if not exists public.supplier_order_settings (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.counterparties(id) on delete restrict,
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists supplier_order_settings_latest_idx on public.supplier_order_settings(supplier_id, created_at desc, id desc);
create index if not exists supplier_order_settings_actor_idx on public.supplier_order_settings(created_by);
alter table public.supplier_order_settings enable row level security;
revoke all on public.supplier_order_settings from public, anon, authenticated, service_role;
-- Read and written only through the functions below.

-- The supplier's products: an active link to the supplier and an active product.
create or replace function private.supplier_order_products(p_supplier_id uuid)
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.products p
   where p.status = 'active'
     and exists (select 1 from public.product_suppliers ps where ps.product_id = p.id and ps.supplier_id = p_supplier_id and ps.status = 'active')
$$;
revoke all on function private.supplier_order_products(uuid) from public, anon, authenticated, service_role;

-- A JSON value is a number between p_min and p_max (a whole one when p_whole). CASE keeps the cast behind the type check:
-- the order of the operands of AND/OR is not defined, a text must not reach the cast.
create or replace function private.order_number(p_value jsonb, p_min numeric, p_max numeric, p_whole boolean default false)
returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'number'
              then (p_value #>> '{}')::numeric between p_min and p_max
                   and (not p_whole or (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric))
              else false end
$$;
revoke all on function private.order_number(jsonb, numeric, numeric, boolean) from public, anon, authenticated, service_role;

-- Settings of a supplier, checked and written in one canonical form:
--   productionDays, transitDays — from the order to the arrival in Aktobe; distributionDays — from Aktobe to the other
--   warehouses; coverDays — how many days of sales the order covers (the page may choose other days for one
--   calculation); serviceZ — the safety factor (0 — none, 1.65 ≈ 95 %); minShelfPct — below this remaining shelf life a
--   batch does not sell; defaultUnit and units — the multiple of the order: box or pallet, per product.
create or replace function public.set_supplier_order_settings(p_supplier_id uuid, p_settings jsonb, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_clean jsonb; v_units jsonb := '{}'::jsonb; v_key text; v_value jsonb; v_latest public.supplier_order_settings; v_id uuid;
begin
  if not (select private.can_view_stock_cover()) or not (select private.has_permission('purchase_plans.create')) then
    raise exception 'Настройки заказа поставщику меняет сотрудник с правом создавать планы закупок' using errcode = '42501';
  end if;
  if not exists (select 1 from public.counterparties c where c.id = p_supplier_id and c.roles && array['supplier', 'manufacturer']) then
    raise exception 'Поставщик не найден';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or length(p_settings::text) > 200000 then raise exception 'Проверьте настройки'; end if;
  if (p_settings - array['productionDays', 'transitDays', 'distributionDays', 'coverDays', 'serviceZ', 'minShelfPct', 'defaultUnit', 'units']) <> '{}'::jsonb then
    raise exception 'Неизвестные настройки';
  end if;
  foreach v_key in array array['productionDays', 'transitDays', 'distributionDays', 'coverDays'] loop
    if not private.order_number(p_settings -> v_key, (v_key = 'coverDays')::int, 365, true) then
      raise exception 'Сроки — целые числа дней от 0 до 365, период заказа — от 1 до 365';
    end if;
  end loop;
  if not private.order_number(p_settings -> 'serviceZ', 0, 3) then
    raise exception 'Коэффициент страхового запаса — от 0 до 3';
  end if;
  if not private.order_number(p_settings -> 'minShelfPct', 0, 100) then
    raise exception 'ОСГ — от 0 до 100 %%';
  end if;
  if p_settings ->> 'defaultUnit' is null or p_settings ->> 'defaultUnit' not in ('box', 'pallet') then raise exception 'Кратность — короб или паллета'; end if;
  if p_settings ? 'units' then
    if jsonb_typeof(p_settings -> 'units') <> 'object' then raise exception 'Проверьте кратность товаров'; end if;
    for v_key, v_value in select * from jsonb_each(p_settings -> 'units') loop
      -- Two checks: the order of an OR is not defined, a text that is not an id must not reach the cast.
      if v_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Кратность задана для товара не этого поставщика';
      end if;
      if v_key::uuid not in (select private.supplier_order_products(p_supplier_id)) then
        raise exception 'Кратность задана для товара не этого поставщика';
      end if;
      if v_value #>> '{}' not in ('box', 'pallet') then raise exception 'Кратность — короб или паллета'; end if;
      -- Only what differs from the supplier's default is kept.
      if v_value #>> '{}' <> p_settings ->> 'defaultUnit' then v_units := v_units || jsonb_build_object(lower(v_key), v_value #>> '{}'); end if;
    end loop;
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 1000 then raise exception 'Укажите основание: от 3 до 1000 символов'; end if;
  v_clean := jsonb_build_object(
    'productionDays', (p_settings ->> 'productionDays')::int, 'transitDays', (p_settings ->> 'transitDays')::int,
    'distributionDays', (p_settings ->> 'distributionDays')::int, 'coverDays', (p_settings ->> 'coverDays')::int,
    'serviceZ', (p_settings ->> 'serviceZ')::numeric, 'minShelfPct', (p_settings ->> 'minShelfPct')::numeric,
    'defaultUnit', p_settings ->> 'defaultUnit', 'units', v_units);
  perform pg_advisory_xact_lock(hashtext('public.supplier_order_settings:' || p_supplier_id::text));
  select * into v_latest from public.supplier_order_settings where supplier_id = p_supplier_id order by created_at desc, id desc limit 1;
  -- The same decision again (a double click, a retry) does not add a row.
  if v_latest.id is not null and v_latest.settings = v_clean and v_latest.reason = btrim(p_reason) then return v_latest.id; end if;
  insert into public.supplier_order_settings(supplier_id, settings, reason) values (p_supplier_id, v_clean, btrim(p_reason)) returning id into v_id;
  insert into public.audit_log(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  values (auth.uid(), 'supplier_order_settings_set', 'supplier_order_settings', v_id::text,
          case when v_latest.id is not null then jsonb_build_object('settings', v_latest.settings, 'reason', v_latest.reason) end,
          jsonb_build_object('supplier_id', p_supplier_id, 'settings', v_clean, 'reason', btrim(p_reason)));
  return v_id;
end $$;
revoke all on function public.set_supplier_order_settings(uuid, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.set_supplier_order_settings(uuid, jsonb, text) to authenticated;

-- The sum of the squares of the daily shipped pieces per product and warehouse in the window: with the sum and the
-- number of days it gives the deviation of the daily sales (days without sales are zeros), as in the Автозаказ.
create or replace function private.supplier_order_daily_squares(p_from date, p_to date, p_products uuid[])
returns table(product_id uuid, warehouse_id uuid, squares numeric)
language sql stable security definer set search_path = '' set jit = off as $$
  select d.product_id, d.warehouse_id, sum(d.quantity * d.quantity)
    from (select i.product_id, s.warehouse_id, private.business_date(s.shipped_at) as day,
                 sum(i.quantity * private.uom_pieces(i.product_id, i.uom)) as quantity
            from public.sale_items i
            join public.sales s on s.id = i.sale_id
            join public.warehouses w on w.id = s.warehouse_id
           where i.product_id = any(p_products) and s.status = 'shipped' and s.shipped_at is not null
             and w.status = 'active' and not w.is_virtual
             and private.business_date(s.shipped_at) between p_from and p_to
           group by 1, 2, 3) d
   group by d.product_id, d.warehouse_id
$$;
revoke all on function private.supplier_order_daily_squares(date, date, uuid[]) from public, anon, authenticated, service_role;

-- What the page needs to suggest an order from one supplier; without a supplier — the list of suppliers to choose.
create or replace function public.supplier_order(p_supplier_id uuid default null, p_weeks integer default 8)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare v_window jsonb; v_suppliers boolean; v_products uuid[]; v_latest public.supplier_order_settings; v_by text; v_today date := private.business_today();
begin
  if not (select private.can_view_stock_cover()) then
    raise exception 'Нужны права на планы закупок, товары, остатки, заказы и поставки' using errcode = '42501';
  end if;
  if p_weeks is null or p_weeks not between 1 and 52 then raise exception 'Период продаж — от 1 до 52 недель'; end if;
  v_suppliers := (select private.has_permission('suppliers.view'));
  v_window := private.stock_cover_window(p_weeks) || jsonb_build_object('can_set_history', (select private.has_permission('purchase_plans.create')));
  if p_supplier_id is null then
    return v_window || jsonb_build_object(
      'suppliers', case when v_suppliers then (
        select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name,
                 'products', (select count(*) from private.supplier_order_products(c.id))) order by c.legal_name), '[]'::jsonb)
          from public.counterparties c
         where exists (select 1 from private.supplier_order_products(c.id))) else '[]'::jsonb end);
  end if;
  if not exists (select 1 from public.counterparties c where c.id = p_supplier_id and c.roles && array['supplier', 'manufacturer']) then
    raise exception 'Поставщик не найден';
  end if;
  v_products := array(select private.supplier_order_products(p_supplier_id));
  if cardinality(v_products) > 1000 then raise exception 'У поставщика больше 1000 товаров: расчёт не выполняется'; end if;
  select * into v_latest from public.supplier_order_settings where supplier_id = p_supplier_id order by created_at desc, id desc limit 1;
  select full_name into v_by from public.profiles where id = v_latest.created_by;
  return v_window || jsonb_build_object(
    'can_edit', (select private.has_permission('purchase_plans.create')),
    'supplier', jsonb_build_object('id', p_supplier_id, 'name', case when v_suppliers then (select legal_name from public.counterparties where id = p_supplier_id) end),
    'hub', (select jsonb_build_object('id', w.id, 'code', w.code, 'name', coalesce(w.name ->> 'ru', w.code))
              from public.warehouses w where w.status = 'active' and not w.is_virtual and w.is_main_hub order by w.code limit 1),
    'warehouses', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', coalesce(w.name ->> 'ru', w.code)) order by w.code), '[]'::jsonb)
                     from public.warehouses w where w.status = 'active' and not w.is_virtual),
    'settings', v_latest.settings, 'settings_reason', v_latest.reason, 'settings_by', v_by, 'settings_at', v_latest.created_at,
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                   'product_id', p.id, 'sku', p.internal_sku, 'name', coalesce(p.name ->> 'ru', p.name ->> 'en', p.internal_sku), 'brand', p.brand,
                   'shelf_life_days', p.shelf_life_days,
                   'box_pieces', trim_scale(private.uom_pieces(p.id, 'box'))::text,
                   'pallet_pieces', trim_scale(private.uom_pieces(p.id, 'pallet'))::text,
                   'truck_pieces', trim_scale(private.uom_pieces(p.id, 'truck'))::text) order by p.internal_sku), '[]'::jsonb)
                   from public.products p where p.id = any(v_products)),
    'rows', (select coalesce(jsonb_agg(r.data || jsonb_build_object('product_id', r.product_id, 'sold_sq', coalesce(q.squares, 0)::text)
                                       order by r.product_id, r.warehouse_id), '[]'::jsonb)
               from private.stock_cover_rows((v_window ->> 'from')::date, (v_window ->> 'to')::date) r
               left join private.supplier_order_daily_squares((v_window ->> 'from')::date, (v_window ->> 'to')::date, v_products) q
                 on q.product_id = r.product_id and q.warehouse_id = r.warehouse_id
              where r.product_id = any(v_products)),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object(
                  'product_id', ib.product_id, 'warehouse_id', b.warehouse_id,
                  'quantity', (b.quantity_on_hand * private.uom_pieces(ib.product_id, b.uom))::text,
                  'expiry', ib.expiry_date, 'manufactured', ib.manufacture_date) order by ib.expiry_date, b.warehouse_id), '[]'::jsonb)
                  from public.inventory_balances b
                  join public.inventory_batches ib on ib.id = b.batch_id
                  join public.warehouses w on w.id = b.warehouse_id
                 where ib.product_id = any(v_products) and b.quantity_on_hand > 0 and ib.status = 'available' and ib.expiry_date >= v_today
                   and w.status = 'active' and not w.is_virtual));
end $$;
revoke all on function public.supplier_order(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.supplier_order(uuid, integer) to authenticated;

commit;
