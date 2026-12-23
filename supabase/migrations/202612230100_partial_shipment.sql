-- Partial shipment (owner 23.12.2026). The buyer ordered 100, the warehouse has 80: the order keeps what leaves now, and
-- the rest is either brought later — a linked order of its own — or closed with a reason. Shipping itself does not
-- change: an order still ships whole, so sales, debt, margin and returns count what really left. The shortage is stored
-- apart and never edited.

alter table public.sales add column if not exists remainder_of_sale_id uuid references public.sales(id) on delete restrict;
comment on column public.sales.remainder_of_sale_id is 'The order this one is the undelivered rest of (202612230100)';
create index if not exists sales_remainder_of_idx on public.sales(remainder_of_sale_id) where remainder_of_sale_id is not null;

create table if not exists public.sale_shortages (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete restrict,
  -- A line of which nothing leaves moves to the linked order with its history, so the line may belong to another order now.
  sale_item_id uuid not null references public.sale_items(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  uom text not null,
  quantity_before numeric(14,3) not null check (quantity_before > 0),
  quantity_left numeric(14,3) not null check (quantity_left >= 0),
  decision text not null check (decision in ('later', 'closed')),
  reason text check (reason in ('out_of_stock', 'shelf_life', 'customer_refused', 'other')),
  note text check (length(btrim(note)) between 1 and 500),
  -- The linked order: open for «довезти позже», cancelled for a line closed whole, empty for a part that was closed.
  remainder_sale_id uuid references public.sales(id) on delete restrict,
  remainder_item_id uuid references public.sale_items(id) on delete restrict,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint sale_shortages_less check (quantity_left < quantity_before),
  constraint sale_shortages_reason check ((decision = 'closed') = (reason is not null) and (reason is distinct from 'other' or note is not null)),
  constraint sale_shortages_remainder check ((remainder_sale_id is null) = (remainder_item_id is null)
    and (remainder_sale_id is not null or (decision = 'closed' and quantity_left > 0)))
);
create index if not exists sale_shortages_sale_idx on public.sale_shortages(sale_id, created_at);
create index if not exists sale_shortages_item_idx on public.sale_shortages(sale_item_id);
create index if not exists sale_shortages_product_idx on public.sale_shortages(product_id);
create index if not exists sale_shortages_remainder_sale_idx on public.sale_shortages(remainder_sale_id);
create index if not exists sale_shortages_remainder_item_idx on public.sale_shortages(remainder_item_id);
create index if not exists sale_shortages_created_by_idx on public.sale_shortages(created_by);
create index if not exists sale_shortages_created_at_idx on public.sale_shortages(created_at);
alter table public.sale_shortages enable row level security;
revoke all on public.sale_shortages from public, anon, authenticated, service_role;
grant select on public.sale_shortages to authenticated;
drop policy if exists "employees view order shortages" on public.sale_shortages;
create policy "employees view order shortages" on public.sale_shortages for select to authenticated
  using ((select private.has_permission('sales.view')));

create or replace function private.guard_sale_shortage_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'История недопоставок неизменяема' using errcode = '42501';
end $$;
revoke all on function private.guard_sale_shortage_history() from public, anon, authenticated, service_role;
drop trigger if exists sale_shortages_immutable on public.sale_shortages;
create trigger sale_shortages_immutable before update or delete on public.sale_shortages
  for each row execute function private.guard_sale_shortage_history();

-- A linked order: the same buyer, warehouse, currency, contract and terms. It keeps the date of the first order: the
-- prices were agreed on that day, and the rest of an order is not another order day in the rhythm of the buyer.
create or replace function private.create_remainder_order(p_sale public.sales, p_planned date)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.sales(sale_number, customer_id, contract_id, warehouse_id, sale_date, planned_shipment_date, currency_id, notes, remainder_of_sale_id)
  values (format('SO-%s-%s', extract(year from private.business_today())::int, lpad(nextval('public.sale_number_seq')::text, 6, '0')),
          p_sale.customer_id, p_sale.contract_id, p_sale.warehouse_id, p_sale.sale_date, p_planned, p_sale.currency_id, p_sale.notes, p_sale.id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.create_remainder_order(public.sales, date) from public, anon, authenticated, service_role;

-- p_lines: [{item_id, quantity (what the employee saw), left (what leaves now), decision: later|closed, reason}].
create or replace function public.split_customer_order_shortage(p_sale_id uuid, p_lines jsonb, p_remainder_date date, p_note text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.sales; v_item public.sale_items; l record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_later uuid; v_closed uuid; v_target uuid; v_new uuid;
  v_unreserved jsonb := '[]'::jsonb;
begin
  if not ((select private.has_permission('sales.view')) and (select private.has_permission('sales.manage'))
      and (select private.has_permission('sales.reserve'))) then
    raise exception 'Нет права менять состав заказа' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Укажите, по каким товарам уходит не всё количество';
  end if;
  if jsonb_array_length(p_lines) > 500 then raise exception 'Слишком много строк за один раз'; end if;
  if length(v_note) > 500 then raise exception 'Комментарий — до 500 символов'; end if;

  perform private.lock_order_reservation_inputs(p_sale_id);
  select * into s from public.sales where id = p_sale_id;
  if not found then raise exception 'Заказ не найден'; end if;
  if s.historical_shipment_date is not null then raise exception 'Историческая продажа проводится целиком'; end if;
  if s.status = 'confirmed' then raise exception 'Заказ подтверждён: сначала верните его к подготовке'; end if;
  if s.status not in ('draft', 'reserved') then raise exception 'Заказ уже отгружен или отменён'; end if;
  if exists (select 1 from public.guarantee_letters where sale_id = s.id and status in ('approved', 'sent', 'accepted')) then
    raise exception 'По заказу действует гарантийное письмо: отмените его, затем измените состав заказа';
  end if;

  if (select count(distinct x.item_id) <> count(*) or bool_or(x.item_id is null or x.quantity is null or x."left" is null)
        from jsonb_to_recordset(p_lines) as x(item_id uuid, quantity numeric, "left" numeric)) then
    raise exception 'Строки заказа указаны неверно: обновите страницу и повторите';
  end if;
  for l in
    select x.*, i.id as found_id, i.quantity as current_quantity
      from jsonb_to_recordset(p_lines) as x(item_id uuid, quantity numeric, "left" numeric, decision text, reason text)
      left join public.sale_items i on i.id = x.item_id and i.sale_id = s.id
  loop
    if l.found_id is null or l.current_quantity <> l.quantity then
      raise exception 'Заказ изменился: обновите страницу и повторите';
    end if;
    if l."left" < 0 or l."left" >= l.quantity or l."left" <> round(l."left", 3) then
      raise exception 'Количество «отгрузить сейчас» должно быть от нуля и меньше заказанного';
    end if;
    if l.decision is null or l.decision not in ('later', 'closed') then raise exception 'Выберите, что делать с остатком: довезти позже или закрыть'; end if;
    if l.decision = 'closed' and (l.reason is null or l.reason not in ('out_of_stock', 'shelf_life', 'customer_refused', 'other')) then
      raise exception 'Укажите причину закрытия остатка';
    end if;
    if l.decision = 'closed' and l.reason = 'other' and v_note is null then raise exception 'Для причины «другое» напишите комментарий'; end if;
  end loop;
  if not exists (select 1 from public.sale_items i where i.sale_id = s.id and not exists (
      select 1 from jsonb_to_recordset(p_lines) as x(item_id uuid, "left" numeric) where x.item_id = i.id and x."left" = 0)) then
    raise exception 'Отгружать нечего: перенесите дату отгрузки или отмените заказ';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(decision text) where x.decision = 'later') then
    if p_remainder_date is null then raise exception 'Укажите, когда планируете довезти остаток'; end if;
    if p_remainder_date < private.business_today() then raise exception 'Дата отгрузки остатка не может быть в прошлом'; end if;
    v_later := private.create_remainder_order(s, p_remainder_date);
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x("left" numeric, decision text) where x.decision = 'closed' and x."left" = 0) then
    v_closed := private.create_remainder_order(s, s.planned_shipment_date);
  end if;

  -- As in the reservation itself: a draft letter names batches that are about to change.
  delete from public.guarantee_letter_items where guarantee_letter_id in (select id from public.guarantee_letters where sale_id = s.id and status = 'draft');
  for l in
    select x.*, case when x.decision = 'closed' then x.reason end as closed_reason
      from jsonb_to_recordset(p_lines) as x(item_id uuid, quantity numeric, "left" numeric, decision text, reason text) order by x.item_id
  loop
    select * into v_item from public.sale_items where id = l.item_id;
    perform private.release_sale_item_reservations(v_item.id);
    v_target := null; v_new := null;
    if l."left" = 0 then
      v_target := case when l.decision = 'later' then v_later else v_closed end;
      v_new := v_item.id;
      update public.sale_items set sale_id = v_target, updated_at = now() where id = v_item.id;
    else
      update public.sale_items set quantity = l."left", updated_at = now() where id = v_item.id;
      if l.decision = 'later' then
        v_target := v_later;
        insert into public.sale_items(sale_id, product_id, quantity, uom, unit_price, required_shelf_life_pct, price_source, price_snapshot,
                                      price_reason, price_set_by, commercial_program_line_id, program_quantity)
        values (v_target, v_item.product_id, l.quantity - l."left", v_item.uom, v_item.unit_price, v_item.required_shelf_life_pct, v_item.price_source,
                v_item.price_snapshot, v_item.price_reason, v_item.price_set_by, v_item.commercial_program_line_id, v_item.program_quantity)
        returning id into v_new;
      end if;
    end if;
    insert into public.sale_shortages(sale_id, sale_item_id, product_id, uom, quantity_before, quantity_left, decision, reason, note, remainder_sale_id, remainder_item_id)
    values (s.id, v_item.id, v_item.product_id, v_item.uom, l.quantity, l."left", l.decision, l.closed_reason, v_note, v_target, v_new);
  end loop;
  if v_closed is not null then
    update public.sales set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), updated_at = now(),
      cancellation_reason = format('Остаток заказа %s закрыт', s.sale_number) || coalesce(': ' || v_note, '')
     where id = v_closed;
  end if;

  -- What leaves now is reserved at once, so the employee sees whether it is really there. A refusal does not undo the
  -- decision: the goods may still be on the way.
  for l in
    select x.item_id, p.internal_sku from jsonb_to_recordset(p_lines) as x(item_id uuid, "left" numeric)
      join public.sale_items i on i.id = x.item_id join public.products p on p.id = i.product_id where x."left" > 0 order by x.item_id
  loop
    begin
      perform public.reserve_customer_order_item_fefo(l.item_id);
    exception when raise_exception then
      v_unreserved := v_unreserved || jsonb_build_array(jsonb_build_object('sku', l.internal_sku, 'message', sqlerrm));
    end;
  end loop;
  update public.sales o set updated_at = now(), status = case when not exists (select 1 from public.sale_items i where i.sale_id = o.id and i.quantity <>
      (select coalesce(sum(r.sale_quantity), 0) from public.inventory_reservations r where r.sale_item_id = i.id and r.status = 'active')) then 'reserved' else 'draft' end
   where o.id = s.id;
  return jsonb_build_object('remainder_id', v_later, 'remainder_number', (select sale_number from public.sales where id = v_later), 'unreserved', v_unreserved);
end $$;
revoke all on function public.split_customer_order_shortage(uuid, jsonb, date, text) from public, anon, authenticated, service_role;
grant execute on function public.split_customer_order_shortage(uuid, jsonb, date, text) to authenticated;

-- «Недопоставки»: what was ordered and did not leave on time, by the day of the decision, and what became of it. The
-- rest of a rest is not a new shortage of the buyer, it only changes the outcome of the first one. Cancelled orders are
-- not counted.
create or replace function public.order_shortage_report(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if not (select private.has_permission('sales.view')) then raise exception 'Нет доступа к недопоставкам' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then raise exception 'Укажите период до трёх лет'; end if;
  with recursive roots as (
    select h.*, s.sale_number, s.status as sale_status, s.customer_id, s.currency_id
      from public.sale_shortages h join public.sales s on s.id = h.sale_id
     where s.remainder_of_sale_id is null and s.status <> 'cancelled'
       and private.business_date(h.created_at) between p_from and p_to
  ), chain as (
    select r.id as root, r.remainder_sale_id as sale_id, r.remainder_item_id as item_id from roots r where r.remainder_sale_id is not null
    union all
    select c.root, n.remainder_sale_id, n.remainder_item_id
      from chain c join public.sale_shortages n on n.sale_id = c.sale_id and n.sale_item_id = c.item_id and n.remainder_sale_id is not null
  ), outcome as (
    select c.root, coalesce(sum(i.quantity) filter (where s.status = 'shipped'), 0) as delivered,
           coalesce(sum(i.quantity) filter (where s.status in ('draft', 'reserved', 'confirmed')), 0) as waiting
      from chain c join public.sales s on s.id = c.sale_id
      -- The line may have moved on to the next order of the chain; then it is counted there.
      join public.sale_items i on i.id = c.item_id and i.sale_id = c.sale_id
     group by c.root
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'date', private.business_date(r.created_at), 'sale_id', r.sale_id, 'sale_number', r.sale_number, 'sale_status', r.sale_status,
      'customer_id', r.customer_id, 'customer', coalesce(nullif(btrim(c.short_name), ''), c.legal_name),
      'product_id', r.product_id, 'sku', p.internal_sku, 'product', coalesce(p.name ->> 'ru', p.name ->> 'en', p.internal_sku), 'uom', r.uom,
      'ordered', r.quantity_before::text, 'left', r.quantity_left::text, 'short', (r.quantity_before - r.quantity_left)::text,
      'amount', round((r.quantity_before - r.quantity_left) * i.unit_price, 2)::text, 'currency', k.code,
      'decision', r.decision, 'reason', r.reason, 'note', r.note,
      'delivered', coalesce(o.delivered, 0)::text, 'waiting', coalesce(o.waiting, 0)::text,
      'remainder_id', r.remainder_sale_id, 'remainder_number', m.sale_number, 'remainder_status', m.status, 'remainder_date', m.planned_shipment_date,
      'employee', a.full_name) order by r.created_at desc, r.id), '[]'::jsonb)
    into v_rows
    from roots r
    join public.counterparties c on c.id = r.customer_id
    join public.products p on p.id = r.product_id
    join public.sale_items i on i.id = r.sale_item_id
    left join outcome o on o.root = r.id
    left join public.sales m on m.id = r.remainder_sale_id
    left join public.currencies k on k.id = r.currency_id
    left join public.profiles a on a.id = r.created_by;
  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows);
end $$;
revoke all on function public.order_shortage_report(date, date) from public, anon, authenticated, service_role;
grant execute on function public.order_shortage_report(date, date) to authenticated;

-- The price of the rest was agreed in the first order. Whoever splits the order does not set it, so the margin is not
-- asked again here; confirming the linked order checks it as for any order.
create or replace function private.sale_item_margin_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_check jsonb;
begin
  if new.price_source is distinct from 'manual' then return new; end if;
  if tg_op = 'UPDATE' and old.price_source = 'manual' and old.unit_price is not distinct from new.unit_price then return new; end if;
  if (select private.has_permission('sales.price_below_margin')) then return new; end if;
  if tg_op = 'INSERT' and exists (
      select 1 from public.sales s join public.sale_items i on i.sale_id = s.remainder_of_sale_id
       where s.id = new.sale_id and i.product_id = new.product_id and i.uom = new.uom and i.price_source = 'manual'
         and i.unit_price = new.unit_price and i.price_set_by is not distinct from new.price_set_by) then
    return new;
  end if;
  v_check := private.sale_line_margin_check(new.sale_id, case when tg_op = 'UPDATE' then new.id end, new.product_id,
                                            new.quantity, new.uom, new.unit_price);
  if (v_check->>'below')::boolean then
    raise exception '%', private.margin_guard_message(v_check) using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.sale_item_margin_guard() from public, anon, authenticated, service_role;

-- Planning: the rest waiting for goods is a promise to the buyer, so it is demand although it is still a draft («Хватит
-- ли товара», «Заказ поставщику», «Автозаказ»). An ordinary draft stays out. In the rhythm of the buyer the rest is not
-- a new order being prepared.
do $migration$
declare v record; v_definition text;
begin
  for v in select * from (values
    ('private.stock_cover_rows(date,date,uuid)',
     $q$where s.status in ('reserved', 'confirmed') and s.warehouse_id in (select id from wh)$q$,
     $q$where (s.status in ('reserved', 'confirmed') or (s.status = 'draft' and s.remainder_of_sale_id is not null)) and s.warehouse_id in (select id from wh)$q$),
    ('public.stock_cover_product(uuid,integer)',
     $q$and s.status in ('reserved', 'confirmed') and w.status = 'active'$q$,
     $q$and (s.status in ('reserved', 'confirmed') or (s.status = 'draft' and s.remainder_of_sale_id is not null)) and w.status = 'active'$q$),
    ('private.replenishment_snapshot(public.replenishment_profiles)',
     $q$where s.status in('confirmed','reserved') and c.country='KZ'$q$,
     $q$where (s.status in('confirmed','reserved') or (s.status='draft' and s.remainder_of_sale_id is not null)) and c.country='KZ'$q$),
    ('public.customer_order_rhythm()',
     $q$where s.status = 'draft' and s.created_at >= now() - interval '30 days'$q$,
     $q$where s.status = 'draft' and s.remainder_of_sale_id is null and s.created_at >= now() - interval '30 days'$q$)
  ) t(fn, old_text, new_text) loop
    v_definition := pg_get_functiondef(v.fn::regprocedure);
    if position(v.new_text in v_definition) = 0 then
      if (length(v_definition) - length(replace(v_definition, v.old_text, ''))) / length(v.old_text) <> 1 then
        raise exception 'Unknown definition of %', v.fn;
      end if;
      execute replace(v_definition, v.old_text, v.new_text);
    end if;
  end loop;
end $migration$;
