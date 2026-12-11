-- Several orders in one shipment (owner decision 09.12.2026, variant 1А): one shipment with its trucks, and the code of
-- the order (one of the codes of the shipment's project code, «AB-50, Cd-12, EF-11») on each line. The same product
-- may come in two orders in one truck: the lines stay apart. «Вн расчеты» are kept per order (one table per order code)
-- and their new lines go straight into the truck of the table's folder. The invoice stays per truck.
-- A shipment of one order works as before: its lines have no order code.
begin;

alter table public.shipment_items add column if not exists order_code text;
alter table public.shipment_items drop constraint if exists shipment_items_order_code_check;
alter table public.shipment_items add constraint shipment_items_order_code_check
  check (order_code is null or (order_code = btrim(order_code) and length(order_code) between 1 and 40));
-- Employees read shipment_items column by column (the purchase price is hidden, 202609274100): the order is readable.
grant select (order_code) on public.shipment_items to authenticated;
-- One line per product, truck and order (was: per product and truck).
drop index if exists public.shipment_items_unique_transport_product;
create unique index if not exists shipment_items_unique_transport_order_product
  on public.shipment_items(shipment_id, coalesce(shipment_transport_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(order_code, ''), product_id);

-- The order codes of a project code: the parts between commas or semicolons («AB-50, Cd-12; EF-11»).
create or replace function private.shipment_order_codes(p_project_code text)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct code order by code), '{}')
  from (select btrim(part) code from regexp_split_to_table(coalesce(p_project_code, ''), '[,;]') part) parts
  where code <> '' and length(code) <= 40
$$;
revoke all on function private.shipment_order_codes(text) from public, anon, authenticated, service_role;

-- The order code given for a line of this shipment: empty means none; otherwise one of the shipment's codes.
create or replace function private.checked_order_code(p_shipment_id uuid, p_order_code text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_code text := nullif(btrim(coalesce(p_order_code, '')), '');
begin
  if v_code is null then return null; end if;
  if not exists (select 1 from public.shipments s where s.id = p_shipment_id and v_code = any(private.shipment_order_codes(s.project_code))) then
    raise exception 'Заказа «%» нет в коде проекта поставки. Добавьте его в код проекта или выберите другой', v_code using errcode = 'P0001';
  end if;
  return v_code;
end $$;
revoke all on function private.checked_order_code(uuid, text) from public, anon, authenticated, service_role;

-- A new line, now with its order.
drop function if exists public.create_shipment_item(uuid, uuid, text, numeric, numeric, uuid);
create or replace function public.create_shipment_item(
  p_shipment_id uuid, p_product_id uuid, p_uom text, p_quantity numeric, p_unit_price numeric default null, p_currency_id uuid default null,
  p_order_code text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для добавления товара' using errcode = '42501'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Количество должно быть больше нуля'; end if;
  if p_unit_price is not null and not (select private.has_permission('prices.purchase.view')) then raise exception 'Нет права указывать закупочную цену' using errcode = '42501'; end if;
  if p_unit_price is not null and p_unit_price < 0 then raise exception 'Цена не может быть отрицательной'; end if;
  begin
    insert into public.shipment_items(shipment_id, product_id, uom, ordered_quantity, unit_price, currency_id, order_code)
    values (p_shipment_id, p_product_id, coalesce(nullif(btrim(p_uom), ''), 'piece'), p_quantity, p_unit_price, p_currency_id,
            private.checked_order_code(p_shipment_id, p_order_code))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Этот товар уже есть в поставке без автомобиля в этом заказе: измените количество той позиции' using errcode = 'P0001';
  end;
  return v_id;
end $$;
revoke all on function public.create_shipment_item(uuid, uuid, text, numeric, numeric, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.create_shipment_item(uuid, uuid, text, numeric, numeric, uuid, text) to authenticated;

-- The order of a line. A line of a closed, held or cancelled shipment is not changed (also guarded by
-- protect_inactive_shipment_children); a received line keeps its stock and only gets its label.
create or replace function public.set_shipment_item_order(p_item_id uuid, p_order_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_shipment public.shipments%rowtype; v_item public.shipment_items%rowtype; v_code text;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  select * into v_item from public.shipment_items where id = p_item_id for update;
  if not found then raise exception 'Позиция поставки не найдена' using errcode = 'P0001'; end if;
  select * into v_shipment from public.shipments where id = v_item.shipment_id for update;
  if v_shipment.is_locked or v_shipment.status in ('closed', 'cancelled', 'on_hold') then
    raise exception 'Поставка закрыта для изменений' using errcode = 'P0001';
  end if;
  v_code := private.checked_order_code(v_item.shipment_id, p_order_code);
  if v_code is not distinct from v_item.order_code then return; end if;
  begin
    update public.shipment_items set order_code = v_code, updated_at = now() where id = p_item_id;
  exception when unique_violation then
    raise exception 'В этом автомобиле уже есть этот товар в заказе «%»: измените количество той позиции', coalesce(v_code, 'без заказа') using errcode = 'P0001';
  end;
end $$;
revoke all on function public.set_shipment_item_order(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_shipment_item_order(uuid, text) to authenticated;

-- Moving goods to another truck keeps the order: the part joins the line of the same product and order in that truck.
-- Otherwise as in 202609277700.
create or replace function public.allocate_shipment_item(p_item_id uuid, p_transport_id uuid, p_quantity numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_shipment_id uuid; v_current_transport_id uuid; v_product_id uuid; v_uom text; v_ordered_quantity numeric;
  v_unit_price numeric; v_currency_id uuid; v_order_code text; v_shipment_locked boolean; v_target_item_id uuid;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для распределения товара'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Количество должно быть больше нуля'; end if;
  select item.shipment_id, item.shipment_transport_id, item.product_id, item.uom, item.ordered_quantity, item.unit_price,
         item.currency_id, item.order_code, shipment.is_locked
    into v_shipment_id, v_current_transport_id, v_product_id, v_uom, v_ordered_quantity, v_unit_price,
         v_currency_id, v_order_code, v_shipment_locked
  from public.shipment_items item join public.shipments shipment on shipment.id = item.shipment_id
  where item.id = p_item_id for update of item, shipment;
  if not found then raise exception 'Позиция поставки не найдена'; end if;
  if v_shipment_locked then raise exception 'Закрытая поставка недоступна для изменений'; end if;
  if p_quantity > v_ordered_quantity then raise exception 'Нельзя распределить больше заказанного количества'; end if;
  if p_transport_id is not null and not exists (
    select 1 from public.shipment_transports transport
    where transport.id = p_transport_id and transport.shipment_id = v_shipment_id and transport.status <> 'cancelled'
  ) then raise exception 'Перевозка не относится к этой поставке или отменена'; end if;
  -- A received item is already in stock: moving it would make the other truck receive it again.
  if private.shipment_item_is_received(p_item_id) then
    raise exception 'Позиция уже принята на склад: перенести её в другой автомобиль нельзя';
  end if;
  -- A received truck is not received again, so goods moved into it would never reach the stock.
  if p_transport_id is not null and exists (
    select 1 from public.shipment_transport_receipts receipt where receipt.shipment_transport_id = p_transport_id
  ) then raise exception 'Автомобиль уже принят: добавить в него товар нельзя'; end if;
  if v_current_transport_id is not distinct from p_transport_id then raise exception 'Позиция уже распределена в выбранную перевозку'; end if;

  select id into v_target_item_id from public.shipment_items
  where shipment_id = v_shipment_id and product_id = v_product_id and shipment_transport_id is not distinct from p_transport_id
    and order_code is not distinct from v_order_code and id <> p_item_id
  for update;

  if p_quantity = v_ordered_quantity then
    if v_target_item_id is null then
      update public.shipment_items set shipment_transport_id = p_transport_id, updated_at = now() where id = p_item_id;
      return p_item_id;
    end if;
    update public.shipment_items set ordered_quantity = ordered_quantity + p_quantity, updated_at = now() where id = v_target_item_id;
    delete from public.shipment_items where id = p_item_id;
    return v_target_item_id;
  end if;

  update public.shipment_items set ordered_quantity = ordered_quantity - p_quantity, updated_at = now() where id = p_item_id;
  if v_target_item_id is not null then
    update public.shipment_items set ordered_quantity = ordered_quantity + p_quantity, updated_at = now() where id = v_target_item_id;
    return v_target_item_id;
  end if;
  insert into public.shipment_items(shipment_id, shipment_transport_id, product_id, uom, ordered_quantity, unit_price, currency_id, order_code)
  values (v_shipment_id, p_transport_id, v_product_id, v_uom, p_quantity, v_unit_price, v_currency_id, v_order_code)
  returning id into v_target_item_id;
  return v_target_item_id;
end $$;
revoke all on function public.allocate_shipment_item(uuid, uuid, numeric) from public, anon, authenticated, service_role;
grant execute on function public.allocate_shipment_item(uuid, uuid, numeric) to authenticated;

-- «Вн расчеты» of one order: lines of that order only; new lines get the order and, when given, the truck of the
-- table's folder. Without an order code as in 202611250400 (lines without an order).
drop function if exists public.apply_order_workbook(uuid, date, jsonb, jsonb);
create or replace function public.apply_order_workbook(p_shipment_id uuid, p_planned_ready_date date, p_add jsonb, p_update jsonb,
  p_order_code text default null, p_transport_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_shipment public.shipments%rowtype; v_item jsonb; v_row public.shipment_items%rowtype; v_price numeric;
        v_added integer := 0; v_updated integer := 0; v_eur uuid; v_can_price boolean; v_code text; v_new uuid;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_add, '[]')) <> 'array' or jsonb_typeof(coalesce(p_update, '[]')) <> 'array'
     or jsonb_array_length(coalesce(p_add, '[]')) + jsonb_array_length(coalesce(p_update, '[]')) > 500 then
    raise exception 'Некорректный список изменений' using errcode = 'P0001';
  end if;
  select * into v_shipment from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Поставка недоступна' using errcode = 'P0001'; end if;
  if v_shipment.is_locked or v_shipment.status in ('closed', 'cancelled') then raise exception 'Поставка закрыта для изменений' using errcode = 'P0001'; end if;
  v_code := private.checked_order_code(p_shipment_id, p_order_code);
  if p_transport_id is not null and not exists (select 1 from public.shipment_transports t where t.id = p_transport_id and t.shipment_id = p_shipment_id and t.status <> 'cancelled') then
    raise exception 'Автомобиль не относится к этой поставке или отменён' using errcode = 'P0001';
  end if;
  if p_planned_ready_date is not null then
    if p_planned_ready_date not between date '2000-01-01' and date '2100-12-31' then raise exception 'Некорректная дата готовности' using errcode = 'P0001'; end if;
    update public.shipments set planned_ready_date = p_planned_ready_date, updated_at = now() where id = p_shipment_id;
  end if;
  -- Workbook prices are in euro.
  select id into v_eur from public.currencies where code = 'EUR';
  v_can_price := (select private.has_permission('prices.purchase.view'));
  for v_item in select * from jsonb_array_elements(coalesce(p_add, '[]')) loop
    if exists (select 1 from public.shipment_items where shipment_id = p_shipment_id and product_id = (v_item->>'product_id')::uuid and order_code is not distinct from v_code) then
      raise exception 'Товар уже есть в поставке. Обновите страницу и проверьте изменения снова' using errcode = 'P0001';
    end if;
    v_new := public.create_shipment_item(p_shipment_id, (v_item->>'product_id')::uuid, 'piece', (v_item->>'quantity')::numeric,
      nullif(v_item->>'price', '')::numeric, case when nullif(v_item->>'price', '') is null then null else v_eur end, v_code);
    if p_transport_id is not null then perform public.allocate_shipment_item(v_new, p_transport_id, (v_item->>'quantity')::numeric); end if;
    v_added := v_added + 1;
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_update, '[]')) loop
    select i.* into v_row from public.shipment_items i
     where i.id = (v_item->>'item_id')::uuid and i.shipment_id = p_shipment_id and i.order_code is not distinct from v_code for update;
    if not found or v_row.ordered_quantity <> (v_item->>'seen_quantity')::numeric
       or v_row.unit_price is distinct from nullif(v_item->>'seen_price', '')::numeric
       or (select count(*) from public.shipment_items o where o.shipment_id = p_shipment_id and o.product_id = v_row.product_id and o.order_code is not distinct from v_code) <> 1 then
      raise exception 'Позиция поставки изменилась после просмотра. Обновите страницу и проверьте изменения снова' using errcode = 'P0001';
    end if;
    -- An empty workbook price keeps the item's price.
    v_price := coalesce(nullif(v_item->>'price', '')::numeric, v_row.unit_price);
    if v_price is distinct from v_row.unit_price and v_row.currency_id <> v_eur then
      raise exception 'Цена позиции указана в другой валюте: «Вн расчеты» (евро) меняют у неё только количество' using errcode = 'P0001';
    end if;
    -- Without the purchase price right an unchanged price is not passed on: update_shipment_item keeps it.
    perform public.update_shipment_item(v_row.id, (v_item->>'quantity')::numeric,
      case when not v_can_price and v_price is not distinct from v_row.unit_price then null else v_price end);
    if v_price is distinct from v_row.unit_price and v_row.currency_id is null then
      update public.shipment_items set currency_id = v_eur, updated_at = now() where id = v_row.id;
    end if;
    v_updated := v_updated + 1;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'ready_date', p_planned_ready_date is not null);
end $$;
revoke all on function public.apply_order_workbook(uuid, date, jsonb, jsonb, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.apply_order_workbook(uuid, date, jsonb, jsonb, text, uuid) to authenticated;

-- The «Вн расчеты» chosen per order ('' — the shipment's only table, as before).
alter table public.shipment_workbook_choices add column if not exists order_code text not null default '';
alter table public.shipment_workbook_choices drop constraint if exists shipment_workbook_choices_order_code_check;
alter table public.shipment_workbook_choices add constraint shipment_workbook_choices_order_code_check
  check (order_code = btrim(order_code) and length(order_code) <= 40);
do $$begin
  if exists (select 1 from pg_constraint where conname = 'shipment_workbook_choices_pkey'
             and pg_get_constraintdef(oid) = 'PRIMARY KEY (shipment_id)') then
    alter table public.shipment_workbook_choices drop constraint shipment_workbook_choices_pkey;
    alter table public.shipment_workbook_choices add constraint shipment_workbook_choices_pkey primary key (shipment_id, order_code);
  end if;
end $$;

drop function if exists public.choose_shipment_workbook(uuid, text);
create or replace function public.choose_shipment_workbook(p_shipment_id uuid, p_file_id text, p_order_code text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  if not exists (select 1 from public.shipment_drive_files f where f.shipment_id = p_shipment_id and f.file_id = p_file_id and f.present
                 and f.mime_type = 'application/vnd.google-apps.spreadsheet') then
    raise exception 'Таблица не найдена в папке поставки. Обновите папку из Drive' using errcode = 'P0001';
  end if;
  v_code := coalesce(private.checked_order_code(p_shipment_id, p_order_code), '');
  insert into public.shipment_workbook_choices as c (shipment_id, file_id, order_code) values (p_shipment_id, p_file_id, v_code)
  on conflict (shipment_id, order_code) do update set file_id = excluded.file_id, chosen_by = auth.uid(), chosen_at = clock_timestamp();
end $$;
revoke all on function public.choose_shipment_workbook(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.choose_shipment_workbook(uuid, text, text) to authenticated;

commit;
