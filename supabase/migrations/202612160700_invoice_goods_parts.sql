-- Goods from the invoice: one invoice line split between orders (owner decision 16.12.2026). In a shipment of several
-- orders a line may go to several orders at once — «Распределение заказов» of the folder says how much each takes.
-- Every part is an added line with its own order (as in 202612160600) and carries the invoice line's number
-- ("line_number"); apply_invoice_goods now checks that the parts of one line add up to that line's quantity as read
-- from the invoice. A change without "line_number", or a line sent as one part, is taken as before. Everything else is
-- as in 202612160600.
begin;

create or replace function public.apply_invoice_goods(p_shipment_id uuid, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.shipments%rowtype; e public.shipment_source_extractions%rowtype; v_item public.shipment_items%rowtype;
        c jsonb; v_kind text; v_qty numeric; v_price numeric; v_currency uuid; v_transport uuid; v_product uuid; v_id uuid; v_order text;
        v_can_price boolean := (select private.has_permission('prices.purchase.view')); v_user uuid := (select auth.uid());
        v_added integer := 0; v_updated integer := 0; v_removed integer := 0; v_part record; v_expected numeric;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  if not (select private.has_permission('documents.view')) then raise exception 'Нет доступа к документам поставки' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_changes, 'null')) <> 'array' or jsonb_array_length(p_changes) not between 1 and 500 then
    raise exception 'Некорректный список изменений' using errcode = 'P0001';
  end if;
  select * into s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Поставка недоступна' using errcode = 'P0001'; end if;
  if s.is_locked or s.status in ('closed', 'cancelled', 'on_hold') then raise exception 'Поставка закрыта для изменений' using errcode = 'P0001'; end if;
  -- A line split between orders: its parts together are the invoice line (as the reader gave it, line by number).
  for v_part in select p->>'extraction_id' as extraction_id, p->>'line_number' as line_number, sum((p->>'quantity')::numeric) as quantity
                  from jsonb_array_elements(p_changes) p
                 where p->>'kind' = 'add' and p ? 'line_number'
                 group by 1, 2 having count(*) > 1 loop
    if coalesce(v_part.line_number, '') !~ '^[0-9]{1,5}$' or coalesce(v_part.extraction_id, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Некорректный список изменений' using errcode = 'P0001';
    end if;
    v_expected := null;
    select l.quantity into v_expected from (
      select case when jsonb_typeof(i->'quantity') = 'number' then (i->>'quantity')::numeric
                  when (i->>'quantity') ~ '^\s*[0-9]+([.,][0-9]+)?\s*$' then replace(trim(i->>'quantity'), ',', '.')::numeric end as quantity,
             coalesce(case when jsonb_typeof(coalesce(i->'line_number', i->'number')) = 'number' then (coalesce(i->>'line_number', i->>'number'))::numeric
                           when coalesce(i->>'line_number', i->>'number') ~ '^\s*[0-9]{1,5}\s*$' then trim(coalesce(i->>'line_number', i->>'number'))::numeric end, t.o) as number
        from public.shipment_source_extractions x,
             jsonb_array_elements(case when jsonb_typeof(x.extracted_data->'invoice_items') = 'array' then x.extracted_data->'invoice_items'
                                       when jsonb_typeof(x.extracted_data->'commodity_invoice'->'items') = 'array' then x.extracted_data->'commodity_invoice'->'items'
                                       else '[]'::jsonb end) with ordinality t(i, o)
       where x.id = v_part.extraction_id::uuid and x.shipment_id = p_shipment_id and x.source_kind = 'invoice'
    ) l where l.number = v_part.line_number::numeric limit 1;
    if v_expected is null then
      raise exception 'Строка инвойса % не найдена. Обновите страницу', v_part.line_number using errcode = 'P0001';
    end if;
    if v_expected <> v_part.quantity then
      raise exception 'Строка инвойса %: части по заказам дают %, а в инвойсе % — исправьте количества',
        v_part.line_number, trim_scale(v_part.quantity), trim_scale(v_expected) using errcode = 'P0001';
    end if;
  end loop;
  for c in select * from jsonb_array_elements(p_changes) loop
    v_kind := c->>'kind';
    if v_kind = 'remove' then
      select * into v_item from public.shipment_items where id = (c->>'item_id')::uuid and shipment_id = p_shipment_id for update;
      if not found or v_item.ordered_quantity <> (c->>'seen_quantity')::numeric then
        raise exception 'Позиция поставки изменилась после просмотра. Обновите страницу и проверьте строки снова' using errcode = 'P0001';
      end if;
      perform public.delete_shipment_item(v_item.id);
      v_removed := v_removed + 1;
      continue;
    end if;
    if v_kind not in ('add', 'update') then raise exception 'Некорректный вид изменения' using errcode = 'P0001'; end if;
    select * into e from public.shipment_source_extractions where id = (c->>'extraction_id')::uuid and shipment_id = p_shipment_id;
    if not found or e.source_kind <> 'invoice' or e.status not in ('extracted', 'needs_review', 'confirmed') then
      raise exception 'Инвойс не найден или изменился. Обновите страницу' using errcode = 'P0001';
    end if;
    v_qty := (c->>'quantity')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > 1000000000 then raise exception 'Некорректное количество в строке инвойса' using errcode = 'P0001'; end if;
    -- Without the purchase price right the price is not taken; an empty price keeps the line's price.
    v_price := case when v_can_price then nullif(c->>'price', '')::numeric end;
    if v_price is not null and v_price < 0 then raise exception 'Цена не может быть отрицательной' using errcode = 'P0001'; end if;
    v_currency := case when v_price is not null then nullif(c->>'currency_id', '')::uuid end;
    if v_currency is not null and not exists (select 1 from public.currencies where id = v_currency) then
      raise exception 'Некорректная валюта' using errcode = 'P0001';
    end if;
    if v_kind = 'add' then
      v_product := (c->>'product_id')::uuid;
      v_transport := nullif(c->>'transport_id', '')::uuid;
      v_order := private.checked_order_code(p_shipment_id, c->>'order_code');
      if v_transport is distinct from e.shipment_transport_id then
        raise exception 'Строка инвойса относится к другому автомобилю. Обновите страницу' using errcode = 'P0001';
      end if;
      if v_transport is not null and not exists (select 1 from public.shipment_transports t where t.id = v_transport and t.shipment_id = p_shipment_id and t.status <> 'cancelled') then
        raise exception 'Автомобиль не относится к этой поставке или отменён' using errcode = 'P0001';
      end if;
      -- One line per product, vehicle and order: two invoice lines of one product are two orders (e.g. two clients).
      -- A line without a vehicle is checked too: the new line passes through it on its way into the vehicle.
      if exists (select 1 from public.shipment_items i where i.shipment_id = p_shipment_id and i.product_id = v_product
                 and i.order_code is not distinct from v_order
                 and (i.shipment_transport_id is not distinct from v_transport or i.shipment_transport_id is null)) then
        raise exception '%', case when v_order is null then 'Товар уже есть в поставке. Обновите страницу и проверьте строки снова'
          else format('Товар заказа «%s» уже есть в поставке: для второй строки товара выберите другой заказ', v_order) end using errcode = 'P0001';
      end if;
      v_id := public.create_shipment_item(p_shipment_id, v_product, coalesce(nullif(c->>'uom', ''), 'piece'), v_qty, v_price, v_currency, v_order);
      if v_transport is not null then v_id := public.allocate_shipment_item(v_id, v_transport, v_qty); end if;
      v_added := v_added + 1;
    else
      select * into v_item from public.shipment_items where id = (c->>'item_id')::uuid and shipment_id = p_shipment_id for update;
      if not found or v_item.ordered_quantity <> (c->>'seen_quantity')::numeric
         or (v_can_price and v_item.unit_price is distinct from nullif(c->>'seen_price', '')::numeric) then
        raise exception 'Позиция поставки изменилась после просмотра. Обновите страницу и проверьте строки снова' using errcode = 'P0001';
      end if;
      if e.shipment_transport_id is not null and v_item.shipment_transport_id is distinct from e.shipment_transport_id then
        raise exception 'Строка инвойса относится к другому автомобилю. Обновите страницу' using errcode = 'P0001';
      end if;
      perform public.update_shipment_item(v_item.id, v_qty, case when v_can_price then coalesce(v_price, v_item.unit_price) end);
      if v_currency is not null and v_item.currency_id is distinct from v_currency then
        update public.shipment_items set currency_id = v_currency, updated_at = now() where id = v_item.id;
      end if;
      v_id := v_item.id;
      v_updated := v_updated + 1;
    end if;
    -- The invoice's quantity is what the supplier agreed: the confirmed quantity, kept with its history.
    select * into v_item from public.shipment_items where id = v_id;
    if v_item.confirmed_quantity is distinct from v_qty then
      insert into public.shipment_item_quantity_confirmations(shipment_id, shipment_item_id, extraction_id, document_id, document_version_id,
        field, previous_quantity, quantity, confirmed_by)
      values (p_shipment_id, v_id, e.id, e.document_id, e.document_version_id, 'confirmed', v_item.confirmed_quantity, v_qty, v_user);
      update public.shipment_items set confirmed_quantity = v_qty, updated_at = now() where id = v_id;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed);
end $$;
revoke all on function public.apply_invoice_goods(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_invoice_goods(uuid, jsonb) to authenticated;

commit;
