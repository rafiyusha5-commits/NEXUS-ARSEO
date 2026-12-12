-- «В план закупок» (2026-12-11), step 3 of the replenishment: the order of «Заказ поставщику» (202612110200) becomes a
-- draft purchase plan directly, without a forecast. Decision of the owner damirator1-afk on 11.12.2026 («второй
-- вариант»): the order is already calculated from the actual sales; the plan then goes through the usual approval —
-- logistics check, approval by a director — and a shipment is created from the approved plan as before.
--   * purchase_plans.source: 'forecast' (as until now, the forecast is required) or 'supplier_order' (no forecast).
--     Plans of an order are numbered per supplier (version); a new version of such a plan supersedes, when approved,
--     the plan it was made from (a forecast plan supersedes the approved plan of its forecast, as before).
--   * The lines keep what the order showed: the need of the period (forecast_demand), the stock, the reserve, what is on
--     the way, the safety stock, what would spoil, the recommendation and the quantity ordered, in the product's box or
--     pallet. Editing a line of such a plan keeps its need (there is no forecast to take it from).
--   * One request, one plan: a repeated request (a double click, a lost response) returns the same plan; the same
--     request with other lines is refused. An unfinished plan (draft, on review, approved without a shipment) of the
--     supplier with the same products refuses a new one — the goods are already being ordered.
-- Access: «Планы закупок: создание» and «изменение», and the rights of «Хватит ли товара».
begin;

alter table public.purchase_plans add column if not exists source text not null default 'forecast';
alter table public.purchase_plans alter column forecast_id drop not null;
alter table public.purchase_plans drop constraint if exists purchase_plans_source_check;
alter table public.purchase_plans add constraint purchase_plans_source_check
  check (source in ('forecast', 'supplier_order') and (source = 'forecast') = (forecast_id is not null));
create unique index if not exists purchase_plans_order_version on public.purchase_plans(supplier_id, version) where forecast_id is null;

-- The decision that made a plan from an order: the request, the lines as the employee sent them, the reason.
create table if not exists public.supplier_order_plans (
  request_id uuid primary key,
  purchase_plan_id uuid not null unique references public.purchase_plans(id) on delete restrict,
  supplier_id uuid not null references public.counterparties(id) on delete restrict,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists supplier_order_plans_supplier_idx on public.supplier_order_plans(supplier_id, created_at desc);
create index if not exists supplier_order_plans_actor_idx on public.supplier_order_plans(created_by);
alter table public.supplier_order_plans enable row level security;
revoke all on public.supplier_order_plans from public, anon, authenticated, service_role;

-- The order of one supplier → a draft purchase plan. p_lines: [{productId, unit: box|pallet, units (ordered),
-- recommendedUnits, need, stock, reserved, inbound, safety, spoiled}] in pieces except the units; p_horizon_days — the
-- period the order covers from today (the longest horizon of the calculation).
create or replace function public.create_purchase_plan_from_order(p_request_id uuid, p_supplier_id uuid, p_name text, p_horizon_days integer,
  p_lines jsonb, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.supplier_order_plans; v_payload jsonb; v_line jsonb; v_pieces numeric; v_units numeric; v_recommended numeric;
  v_plan uuid; v_version integer; v_today date := private.business_today(); v_busy text; v_count integer := 0;
  v_number numeric; v_key text;
begin
  if not (select private.can_view_stock_cover()) or not (select private.has_permission('purchase_plans.create'))
     or not (select private.has_permission('purchase_plans.update')) then
    raise exception 'План закупок из заказа создаёт сотрудник с правами создавать и изменять планы закупок' using errcode = '42501';
  end if;
  if p_request_id is null then raise exception 'Повторите отправку со страницы заказа'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 1000 then
    raise exception 'В заказе нет строк';
  end if;
  v_payload := jsonb_build_object('supplierId', p_supplier_id, 'name', btrim(coalesce(p_name, '')), 'horizonDays', p_horizon_days, 'lines', p_lines);
  perform pg_advisory_xact_lock(hashtext('public.create_purchase_plan_from_order:' || p_request_id::text));
  select * into v_existing from public.supplier_order_plans where request_id = p_request_id;
  if v_existing.request_id is not null then
    if v_existing.payload = v_payload and v_existing.reason = btrim(coalesce(p_reason, '')) then return v_existing.purchase_plan_id; end if;
    raise exception 'Этот заказ уже отправлен с другими строками: обновите страницу';
  end if;
  if not exists (select 1 from public.counterparties c where c.id = p_supplier_id and c.status = 'active' and c.roles && array['supplier', 'manufacturer']) then
    raise exception 'Активный поставщик не найден';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 160 then raise exception 'Укажите название плана: от 2 до 160 символов'; end if;
  if p_horizon_days is null or p_horizon_days not between 1 and 730 then raise exception 'Период заказа — от 1 до 730 дней'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 1000 then raise exception 'Укажите основание: от 3 до 1000 символов'; end if;
  -- Every line: a product of the supplier, once; whole boxes or pallets; numbers that are not negative.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_line) <> 'object' then raise exception 'Проверьте строки заказа'; end if;
    if (v_line - array['productId', 'unit', 'units', 'recommendedUnits', 'need', 'stock', 'reserved', 'inbound', 'safety', 'spoiled']) <> '{}'::jsonb then
      raise exception 'Проверьте строки заказа';
    end if;
    -- Two checks: the order of an OR is not defined, a text that is not an id must not reach the cast.
    if coalesce(v_line ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'В заказе товар не этого поставщика';
    end if;
    if (v_line ->> 'productId')::uuid not in (select private.supplier_order_products(p_supplier_id)) then
      raise exception 'В заказе товар не этого поставщика';
    end if;
    if (select count(*) from jsonb_array_elements(p_lines) x where lower(x ->> 'productId') = lower(v_line ->> 'productId')) > 1 then
      raise exception 'Товар повторяется в заказе';
    end if;
    if v_line ->> 'unit' is null or v_line ->> 'unit' not in ('box', 'pallet') then raise exception 'Кратность — короб или паллета'; end if;
    foreach v_key in array array['need', 'stock', 'reserved', 'inbound', 'safety', 'spoiled'] loop
      if not private.order_number(v_line -> v_key, 0, 1e9) then raise exception 'Проверьте числа в строках заказа'; end if;
    end loop;
    if not private.order_number(v_line -> 'units', 0, 1e6, true) or not private.order_number(v_line -> 'recommendedUnits', 0, 1e6, true) then
      raise exception 'Заказ — целыми коробами или паллетами';
    end if;
    v_number := (v_line ->> 'units')::numeric;
    if (v_line ->> 'reserved')::numeric > (v_line ->> 'stock')::numeric then raise exception 'Резерв больше запаса'; end if;
    if v_number > 0 then
      if private.uom_pieces((v_line ->> 'productId')::uuid, v_line ->> 'unit') is null then
        raise exception 'Не задано, сколько штук в коробе или на паллете товара в заказе';
      end if;
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count = 0 then raise exception 'В заказе нет ни одного товара с количеством'; end if;
  perform pg_advisory_xact_lock(hashtextextended('order:' || p_supplier_id::text, 0));
  -- Goods already being ordered: an unfinished plan of this supplier with the same products.
  select string_agg(distinct pp.name || ' (' || case pp.status when 'draft' then 'черновик' when 'in_review' then 'на согласовании' else 'утверждён, поставка не создана' end || ')', ', ')
    into v_busy
    from public.purchase_plans pp
    join public.purchase_plan_lines pl on pl.purchase_plan_id = pp.id
   where pp.supplier_id = p_supplier_id and pp.status in ('draft', 'in_review', 'approved') and pl.shipment_id is null
     and pl.product_id in (select (x ->> 'productId')::uuid from jsonb_array_elements(p_lines) x where (x ->> 'units')::numeric > 0);
  if v_busy is not null then raise exception 'Эти товары уже в незавершённом плане закупок: %. Завершите или отправьте в архив его, затем повторите', v_busy; end if;
  select coalesce(max(version), 0) + 1 into v_version from public.purchase_plans where supplier_id = p_supplier_id and forecast_id is null;
  insert into public.purchase_plans(name, forecast_id, source, supplier_id, version, horizon_start, horizon_end, created_by)
  values (btrim(p_name), null, 'supplier_order', p_supplier_id, v_version, v_today, v_today + p_horizon_days - 1, auth.uid())
  returning id into v_plan;
  for v_line in select value from jsonb_array_elements(p_lines) where (value ->> 'units')::numeric > 0 loop
    v_pieces := private.uom_pieces((v_line ->> 'productId')::uuid, v_line ->> 'unit');
    v_units := (v_line ->> 'units')::numeric; v_recommended := (v_line ->> 'recommendedUnits')::numeric;
    insert into public.purchase_plan_lines(purchase_plan_id, product_id, forecast_demand, stock_on_hand, stock_in_transit, stock_reserved,
      safety_stock, expiring_before_sale, suggested_quantity, rounding_uom, pack_multiple, approved_quantity, comment)
    values (v_plan, (v_line ->> 'productId')::uuid, round((v_line ->> 'need')::numeric, 3), round((v_line ->> 'stock')::numeric, 3),
      round((v_line ->> 'inbound')::numeric, 3), least(round((v_line ->> 'reserved')::numeric, 3), round((v_line ->> 'stock')::numeric, 3)),
      round((v_line ->> 'safety')::numeric, 3), round((v_line ->> 'spoiled')::numeric, 3), v_recommended * v_pieces, v_line ->> 'unit', v_pieces,
      v_units * v_pieces,
      case when v_units <> v_recommended then format('Рекомендовано %s, заказано %s (%s)', trim_scale(v_recommended), trim_scale(v_units),
        case v_line ->> 'unit' when 'pallet' then 'паллет' else 'коробов' end) end);
  end loop;
  insert into public.supplier_order_plans(request_id, purchase_plan_id, supplier_id, payload, reason)
  values (p_request_id, v_plan, p_supplier_id, v_payload, btrim(p_reason));
  return v_plan;
end $$;
revoke all on function public.create_purchase_plan_from_order(uuid, uuid, text, integer, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.create_purchase_plan_from_order(uuid, uuid, text, integer, jsonb, text) to authenticated;

-- A new version of an approved plan: as before; for a plan of an order the number is the next of the supplier's
-- plans without a forecast.
create or replace function public.create_purchase_plan_version(p_source_id uuid) returns uuid language plpgsql security definer set search_path='' as $$declare s public.purchase_plans;v_id uuid;v_version integer;begin
 if not private.has_permission('purchase_plans.create') then raise exception 'Нет права создавать версию';end if;s:=private.lock_purchase_plan(p_source_id);if s.status not in ('approved','ordered','superseded') then raise exception 'Новую версию можно создать только из утверждённого плана';end if;
 perform pg_advisory_xact_lock(hashtextextended(coalesce(s.forecast_id::text,'order')||':'||s.supplier_id::text,0));select max(version)+1 into v_version from public.purchase_plans where forecast_id is not distinct from s.forecast_id and supplier_id=s.supplier_id;
 insert into public.purchase_plans(name,forecast_id,source,supplier_id,version,based_on_id,horizon_start,horizon_end,created_by) values(s.name,s.forecast_id,s.source,s.supplier_id,v_version,s.id,s.horizon_start,s.horizon_end,auth.uid()) returning id into v_id;
 insert into public.purchase_plan_lines(purchase_plan_id,product_id,forecast_demand,stock_on_hand,stock_in_transit,stock_reserved,safety_stock,expiring_before_sale,suggested_quantity,rounding_uom,pack_multiple,approved_quantity,planned_order_date,comment)
 select v_id,product_id,forecast_demand,stock_on_hand,stock_in_transit,stock_reserved,safety_stock,expiring_before_sale,suggested_quantity,rounding_uom,pack_multiple,approved_quantity,planned_order_date,comment from public.purchase_plan_lines where purchase_plan_id=s.id;return v_id;
end$$;

-- Approval: a forecast plan supersedes the approved plan of its forecast and supplier, as before; a plan of an order
-- supersedes the approved plan it was made from — orders of a supplier do not replace each other.
create or replace function public.approve_purchase_plan(p_plan_id uuid) returns void language plpgsql security definer set search_path='' as $$declare p public.purchase_plans;begin if not private.has_permission('purchase_plans.approve') then raise exception 'Нет права утверждать план';end if;p:=private.lock_purchase_plan(p_plan_id);if p.status<>'in_review' or p.logistic_reviewed_at is null then raise exception 'Сначала требуется логистическая проверка';end if;
 update public.purchase_plans set status='superseded',updated_at=now() where id<>p.id and supplier_id=p.supplier_id and status='approved'
   and ((p.forecast_id is not null and forecast_id=p.forecast_id) or (p.forecast_id is null and id=p.based_on_id));
 update public.purchase_plans set status='approved',approved_by=auth.uid(),approved_at=now(),updated_at=now() where id=p.id;end$$;

-- A line of a plan: as in 202609273900; the need of a plan without a forecast is the one the order recorded.
create or replace function public.upsert_purchase_plan_line(p_plan_id uuid,p_product_id uuid,p_stock_on_hand numeric,p_stock_in_transit numeric,p_stock_reserved numeric,p_safety_stock numeric,p_expiring_before_sale numeric,p_suggested_quantity numeric,p_rounding_uom text,p_pack_multiple numeric,p_approved_quantity numeric,p_planned_order_date date default null,p_comment text default null) returns uuid language plpgsql security definer set search_path='' as $$declare p public.purchase_plans;v_demand numeric;v_id uuid;begin
 if not private.has_permission('purchase_plans.update') then raise exception 'Нет права изменять план закупок';end if;p:=private.lock_purchase_plan(p_plan_id);if p.status<>'draft' then raise exception 'Изменять можно только черновик';end if;
 if not exists(select 1 from public.products x join public.product_suppliers ps on ps.product_id=x.id and ps.supplier_id=p.supplier_id and ps.status='active' where x.id=p_product_id and x.status='active') then raise exception 'Товар не входит в ассортимент выбранного поставщика';end if;
 if p.forecast_id is null then select coalesce((select forecast_demand from public.purchase_plan_lines where purchase_plan_id=p_plan_id and product_id=p_product_id),0) into v_demand;
 else select coalesce(sum(final_quantity),0) into v_demand from public.forecast_lines where forecast_id=p.forecast_id and product_id=p_product_id;end if;
 p_stock_on_hand:=coalesce(p_stock_on_hand,0);p_stock_in_transit:=coalesce(p_stock_in_transit,0);p_stock_reserved:=coalesce(p_stock_reserved,0);p_safety_stock:=coalesce(p_safety_stock,0);p_expiring_before_sale:=coalesce(p_expiring_before_sale,0);
 if least(p_stock_on_hand,p_stock_in_transit,p_stock_reserved,p_safety_stock,p_expiring_before_sale,p_suggested_quantity)<0 or p_stock_reserved>p_stock_on_hand or p_pack_multiple<=0 or p_approved_quantity<=0 or p_rounding_uom not in ('piece','box','layer','pallet','truck') then raise exception 'Проверьте количества и кратность';end if;
 if mod(p_approved_quantity,p_pack_multiple)<>0 then raise exception 'Утверждаемое количество должно быть кратно упаковке';end if;
 select id into v_id from public.purchase_plan_lines where purchase_plan_id=p_plan_id and product_id=p_product_id for update;
 if found then update public.purchase_plan_lines set forecast_demand=v_demand,stock_on_hand=p_stock_on_hand,stock_in_transit=p_stock_in_transit,stock_reserved=p_stock_reserved,safety_stock=p_safety_stock,expiring_before_sale=p_expiring_before_sale,suggested_quantity=p_suggested_quantity,rounding_uom=p_rounding_uom,pack_multiple=p_pack_multiple,approved_quantity=p_approved_quantity,planned_order_date=p_planned_order_date,comment=nullif(btrim(p_comment),''),updated_at=now() where id=v_id;
 else insert into public.purchase_plan_lines(purchase_plan_id,product_id,forecast_demand,stock_on_hand,stock_in_transit,stock_reserved,safety_stock,expiring_before_sale,suggested_quantity,rounding_uom,pack_multiple,approved_quantity,planned_order_date,comment) values(p_plan_id,p_product_id,v_demand,p_stock_on_hand,p_stock_in_transit,p_stock_reserved,p_safety_stock,p_expiring_before_sale,p_suggested_quantity,p_rounding_uom,p_pack_multiple,p_approved_quantity,p_planned_order_date,nullif(btrim(p_comment),'')) returning id into v_id;end if;return v_id;
end$$;

do $$declare f text;begin foreach f in array array[
 'public.create_purchase_plan_version(uuid)','public.approve_purchase_plan(uuid)',
 'public.upsert_purchase_plan_line(uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,numeric,date,text)'
] loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f);execute format('grant execute on function %s to authenticated',f);end loop;end$$;

comment on table public.purchase_plans is 'Versioned purchase plans: from one approved forecast (source forecast) or from the order of one supplier (source supplier_order, no forecast).';

commit;
