-- Goods of one shipment line reach the stock once.
--
-- receive_inventory_batch («Зарегистрировать партию» on /inventory) knew nothing of the receipt of trucks: a line already
-- received with its truck could be registered again, and a line registered by hand could then be received with a truck.
-- Either way the stock doubled for one delivery (found 28.12.2026). Now:
--   * a line received with its truck is not registered by hand;
--   * a line that is in a truck not received yet is received with that truck (a cancelled truck brings nothing, so its
--     lines may be registered by hand);
--   * a line without a truck may be registered in several batches, but not again once its whole quantity is registered;
--   * a line registered by hand is a received line: it is not moved to a truck, deleted or changed in quantity.
--   * a truck does not receive a line registered by hand: a cancelled truck may be brought back, and lines registered
--     before this migration may still be in a truck on its way.
-- Rows already in the stock are not touched. Needs 202609277700 and 202612090300.

create or replace function private.shipment_item_is_received(p_item_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shipment_transport_receipt_items line where line.shipment_item_id = p_item_id)
      or exists (select 1 from public.inventory_movements m
                  where m.shipment_item_id = p_item_id and m.movement_type = 'receipt' and not m.is_reversal)
$$;
revoke all on function private.shipment_item_is_received(uuid) from public, anon, authenticated, service_role;

create or replace function public.receive_inventory_batch(p_shipment_item_id uuid, p_warehouse_id uuid, p_location_id uuid, p_batch_number text,
                                                          p_manufacture_date date, p_expiry_date date, p_quantity numeric, p_notes text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_item record;
  v_truck record;
  v_registered numeric;
  v_batch_id uuid;
  v_balance_id uuid;
begin
  if not ((select private.has_permission('inventory.receive')) and (select private.has_permission('shipments.view'))) then
    raise exception 'Недостаточно прав для регистрации партии';
  end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Количество должно быть больше нуля'; end if;
  if nullif(trim(p_batch_number),'') is null then raise exception 'Укажите номер партии'; end if;
  if p_expiry_date is null then raise exception 'Укажите срок годности'; end if;
  if p_manufacture_date is not null and p_manufacture_date > p_expiry_date then raise exception 'Дата производства позже срока годности'; end if;

  -- The lock makes a second press of the button wait for the first and see its movement.
  select item.product_id,item.uom,item.shipment_id,item.shipment_transport_id,shipment.destination_warehouse_id,
         coalesce(item.shipped_quantity,item.confirmed_quantity,item.ordered_quantity) as quantity
  into v_item
  from public.shipment_items item
  join public.shipments shipment on shipment.id=item.shipment_id
  where item.id=p_shipment_item_id
  for update of item;
  if not found then raise exception 'Позиция поставки не найдена'; end if;
  if v_item.destination_warehouse_id <> p_warehouse_id then raise exception 'Выбранный склад не совпадает со складом поставки'; end if;
  if p_location_id is not null and not exists(
    select 1 from public.warehouse_locations where id=p_location_id and warehouse_id=p_warehouse_id and status='active'
  ) then raise exception 'Зона не относится к выбранному складу'; end if;

  select transport.sequence_no,transport.status,
         exists(select 1 from public.shipment_transport_receipts receipt where receipt.shipment_transport_id=transport.id) as received
  into v_truck
  from public.shipment_transports transport where transport.id=v_item.shipment_transport_id;
  if found and v_truck.received then
    raise exception 'Товар уже принят на склад с автомобилем №%: повторная регистрация удвоит остаток',v_truck.sequence_no;
  end if;
  if found and v_truck.status <> 'cancelled' then
    raise exception 'Товар едет в автомобиле №%: отметьте автомобиль «Прибыл» и примите товар в поставке',v_truck.sequence_no;
  end if;

  select sum(movement.quantity) into v_registered
  from public.inventory_movements movement
  where movement.shipment_item_id=p_shipment_item_id and movement.movement_type='receipt' and not movement.is_reversal;
  if v_registered >= v_item.quantity then
    raise exception 'Товар этой позиции уже зарегистрирован на складе: % из %. Излишек оформите инвентаризацией',
      trim_scale(v_registered),trim_scale(v_item.quantity);
  end if;

  insert into public.inventory_batches(product_id,source_shipment_item_id,batch_number,manufacture_date,expiry_date,notes)
  values(v_item.product_id,p_shipment_item_id,trim(p_batch_number),p_manufacture_date,p_expiry_date,nullif(trim(p_notes),''))
  on conflict(product_id,batch_number,expiry_date) do update set
    source_shipment_item_id=coalesce(public.inventory_batches.source_shipment_item_id,excluded.source_shipment_item_id),
    manufacture_date=coalesce(public.inventory_batches.manufacture_date,excluded.manufacture_date),
    updated_at=now()
  returning id into v_batch_id;

  select id into v_balance_id from public.inventory_balances
  where batch_id=v_batch_id and warehouse_id=p_warehouse_id
    and warehouse_location_id is not distinct from p_location_id and uom=v_item.uom
  for update;
  if v_balance_id is null then
    insert into public.inventory_balances(batch_id,warehouse_id,warehouse_location_id,uom,quantity_on_hand)
    values(v_batch_id,p_warehouse_id,p_location_id,v_item.uom,p_quantity);
  else
    update public.inventory_balances set quantity_on_hand=quantity_on_hand+p_quantity,updated_at=now() where id=v_balance_id;
  end if;

  insert into public.inventory_movements(batch_id,movement_type,quantity,uom,to_warehouse_id,to_location_id,shipment_id,shipment_item_id,reference,reason)
  values(v_batch_id,'receipt',p_quantity,v_item.uom,p_warehouse_id,p_location_id,v_item.shipment_id,p_shipment_item_id,'Приёмка поставки',nullif(trim(p_notes),''));
  return v_batch_id;
end $$;
revoke all on function public.receive_inventory_batch(uuid,uuid,uuid,text,date,date,numeric,text) from public, anon, authenticated, service_role;
grant execute on function public.receive_inventory_batch(uuid,uuid,uuid,text,date,date,numeric,text) to authenticated;

-- A trigger, so that receive_shipment_transport keeps its single definition (202611010100).
create or replace function private.refuse_second_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_sku text;
begin
  select product.internal_sku into v_sku
  from public.inventory_movements movement
  join public.inventory_batches batch on batch.id = movement.batch_id
  join public.products product on product.id = batch.product_id
  where movement.shipment_item_id = new.shipment_item_id and movement.movement_type = 'receipt'
    and movement.shipment_transport_id is null and not movement.is_reversal
  limit 1;
  if found then
    raise exception 'Товар % уже зарегистрирован на складе вручную: приёмка автомобиля удвоит остаток. Перенесите остальные позиции в другой автомобиль, а этот отмените', v_sku;
  end if;
  return new;
end $$;
revoke all on function private.refuse_second_receipt() from public, anon, authenticated, service_role;
drop trigger if exists refuse_second_receipt on public.shipment_transport_receipt_items;
create trigger refuse_second_receipt before insert on public.shipment_transport_receipt_items
  for each row execute function private.refuse_second_receipt();
