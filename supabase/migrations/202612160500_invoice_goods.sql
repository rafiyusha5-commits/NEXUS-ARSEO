-- The goods of a shipment from the supplier's invoice (owner decision 16.12.2026): the invoice lines read by the
-- recognition are matched with the catalog on the «Товары» tab; the invoice replaces the shipment's lines and shows the
-- difference. An employee confirms each line, or all of them at once. «Вн расчеты» stay a reconciliation only.
--
--   * shipment_invoice_line_matches — an invoice line matched with a product by hand. It holds while the line still
--     reads the same (line_key: its article and name); a re-read invoice with other lines drops it in the application;
--   * match_invoice_line — saves such a match; with the right to edit products it also remembers the supplier's article
--     on the product, so the next invoice of this supplier finds it by itself (never re-pointing a known article);
--   * apply_invoice_goods — the confirmed lines in one transaction through the existing item functions
--     (create_shipment_item, allocate_shipment_item, update_shipment_item, delete_shipment_item): a line changed since
--     the page was read, a product already in the vehicle, a received line, another vehicle's invoice, a closed
--     shipment or a user without shipments.update stop the whole confirmation. The quantity from the invoice is also the
--     confirmed quantity, with its history in shipment_item_quantity_confirmations (202609277200).
begin;

create table if not exists public.shipment_invoice_line_matches (
  extraction_id uuid not null references public.shipment_source_extractions(id) on delete cascade,
  line_number integer not null check (line_number between 1 and 10000),
  line_key text not null check (length(line_key) between 1 and 400),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  matched_by uuid references public.profiles(id) on delete set null,
  matched_at timestamptz not null default now(),
  primary key (extraction_id, line_number)
);
create index if not exists shipment_invoice_line_matches_shipment_idx on public.shipment_invoice_line_matches(shipment_id);
create index if not exists shipment_invoice_line_matches_product_idx on public.shipment_invoice_line_matches(product_id);
create index if not exists shipment_invoice_line_matches_matched_by_idx on public.shipment_invoice_line_matches(matched_by);
alter table public.shipment_invoice_line_matches enable row level security;
revoke all on public.shipment_invoice_line_matches from anon, authenticated, service_role;
grant select on public.shipment_invoice_line_matches to authenticated;
drop policy if exists "shipment users view invoice line matches" on public.shipment_invoice_line_matches;
create policy "shipment users view invoice line matches" on public.shipment_invoice_line_matches
  for select to authenticated using ((select private.has_permission('shipments.view')));
comment on table public.shipment_invoice_line_matches is
  'Invoice lines matched with a product by an employee; written only by match_invoice_line';

-- p_product_id null forgets the match. Returns {"matched": bool, "remembered": bool}.
create or replace function public.match_invoice_line(p_extraction_id uuid, p_line_number integer, p_line_key text,
  p_product_id uuid, p_supplier_sku text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.shipment_source_extractions%rowtype; s public.shipments%rowtype;
        v_sku text := nullif(btrim(coalesce(p_supplier_sku, '')), ''); v_remembered boolean := false;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  if p_line_number is null or p_line_number not between 1 and 10000 or length(coalesce(p_line_key, '')) not between 1 and 400 then
    raise exception 'Некорректная строка инвойса' using errcode = 'P0001';
  end if;
  select * into e from public.shipment_source_extractions where id = p_extraction_id;
  if not found or e.source_kind <> 'invoice' or e.status not in ('extracted', 'needs_review', 'confirmed') then
    raise exception 'Инвойс не найден или ещё не прочитан. Обновите страницу' using errcode = 'P0001';
  end if;
  select * into s from public.shipments where id = e.shipment_id for update;
  if s.is_locked or s.status in ('closed', 'cancelled') then raise exception 'Поставка закрыта для изменений' using errcode = 'P0001'; end if;
  if p_product_id is null then
    delete from public.shipment_invoice_line_matches where extraction_id = p_extraction_id and line_number = p_line_number;
    return jsonb_build_object('matched', false, 'remembered', false);
  end if;
  if not exists (select 1 from public.products p where p.id = p_product_id and p.status = 'active') then
    raise exception 'Товар не найден или не активен' using errcode = 'P0001';
  end if;
  insert into public.shipment_invoice_line_matches as m (extraction_id, line_number, line_key, shipment_id, product_id, matched_by)
  values (p_extraction_id, p_line_number, p_line_key, e.shipment_id, p_product_id, (select auth.uid()))
  on conflict (extraction_id, line_number) do update
    set line_key = excluded.line_key, product_id = excluded.product_id, matched_by = excluded.matched_by, matched_at = clock_timestamp();
  -- The supplier's article is remembered on the product for this supplier only, and never moved from another product.
  if v_sku is not null and length(v_sku) <= 100 and s.supplier_id is not null and (select private.has_permission('products.update'))
     and not exists (select 1 from public.product_identifiers i where i.identifier_type = 'supplier_sku'
                     and i.counterparty_id = s.supplier_id and upper(regexp_replace(i.value, '\s', '', 'g')) = upper(regexp_replace(v_sku, '\s', '', 'g'))) then
    insert into public.product_identifiers(product_id, identifier_type, value, counterparty_id) values (p_product_id, 'supplier_sku', v_sku, s.supplier_id);
    v_remembered := true;
  end if;
  return jsonb_build_object('matched', true, 'remembered', v_remembered);
end $$;
revoke all on function public.match_invoice_line(uuid, integer, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.match_invoice_line(uuid, integer, text, uuid, text) to authenticated;

-- p_changes: [{"kind":"add","extraction_id":…,"product_id":…,"transport_id":…|null,"uom":"piece","quantity":240,
--              "price":1.2|null,"currency_id":…|null},
--             {"kind":"update","extraction_id":…,"item_id":…,"seen_quantity":200,"seen_price":1.1|null,"quantity":240,
--              "price":1.2|null,"currency_id":…|null},
--             {"kind":"remove","item_id":…,"seen_quantity":50}]
-- Returns {"added": n, "updated": n, "removed": n}.
create or replace function public.apply_invoice_goods(p_shipment_id uuid, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.shipments%rowtype; e public.shipment_source_extractions%rowtype; v_item public.shipment_items%rowtype;
        c jsonb; v_kind text; v_qty numeric; v_price numeric; v_currency uuid; v_transport uuid; v_product uuid; v_id uuid;
        v_can_price boolean := (select private.has_permission('prices.purchase.view')); v_user uuid := (select auth.uid());
        v_added integer := 0; v_updated integer := 0; v_removed integer := 0;
begin
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения поставки' using errcode = '42501'; end if;
  if not (select private.has_permission('documents.view')) then raise exception 'Нет доступа к документам поставки' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_changes, 'null')) <> 'array' or jsonb_array_length(p_changes) not between 1 and 500 then
    raise exception 'Некорректный список изменений' using errcode = 'P0001';
  end if;
  select * into s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Поставка недоступна' using errcode = 'P0001'; end if;
  if s.is_locked or s.status in ('closed', 'cancelled', 'on_hold') then raise exception 'Поставка закрыта для изменений' using errcode = 'P0001'; end if;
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
      if v_transport is distinct from e.shipment_transport_id then
        raise exception 'Строка инвойса относится к другому автомобилю. Обновите страницу' using errcode = 'P0001';
      end if;
      if v_transport is not null and not exists (select 1 from public.shipment_transports t where t.id = v_transport and t.shipment_id = p_shipment_id and t.status <> 'cancelled') then
        raise exception 'Автомобиль не относится к этой поставке или отменён' using errcode = 'P0001';
      end if;
      -- Read since the page was shown: the product is already a line of this vehicle (or without a vehicle).
      if exists (select 1 from public.shipment_items i where i.shipment_id = p_shipment_id and i.product_id = v_product
                 and i.shipment_transport_id is not distinct from v_transport) then
        raise exception 'Товар уже есть в поставке. Обновите страницу и проверьте строки снова' using errcode = 'P0001';
      end if;
      v_id := public.create_shipment_item(p_shipment_id, v_product, coalesce(nullif(c->>'uom', ''), 'piece'), v_qty, v_price, v_currency, null);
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
