-- Shelf life of a batch without a production date in the stock view (owner request 01.01.2027: «почему нет осг у некоторых
-- позиций», «да, делай исправление»). Packing lists and warehouse receipts often give only the expiry date. The orders
-- (private.sale_shelf_life_pct), «Контроль ОСГ» and the outcome of a shipment then take the full shelf life from the product
-- card, as docs/data-model.md says, but the view of 202609278300 left the percent empty, and the pages showed a dash.
--   * inventory_fifo_status.shelf_life_percent: without a production date the full term is products.shelf_life_days; when the
--     card has no term either, the percent stays empty.
-- Nothing else in the view changes: the same columns, states, FIFO order, security_invoker and rights. No rows change.
-- Safe to repeat.
begin;

create or replace view public.inventory_fifo_status with (security_invoker = true) as
select balance.id as balance_id,
  batch.id as batch_id,
  batch.batch_number,
  batch.manufacture_date,
  batch.expiry_date,
  batch.received_at,
  batch.status as batch_status,
  batch.status_reason,
  batch.status_changed_at,
  product.id as product_id,
  product.internal_sku,
  product.name as product_name,
  product.brand,
  warehouse.id as warehouse_id,
  warehouse.code as warehouse_code,
  warehouse.name as warehouse_name,
  location.id as location_id,
  location.code as location_code,
  balance.uom,
  balance.quantity_on_hand,
  balance.quantity_reserved,
  balance.quantity_on_hand - balance.quantity_reserved as quantity_available,
  batch.expiry_date - business.today as days_remaining,
  -- greatest() skips nulls, so an unknown full term is excluded first: otherwise it would count as one day.
  case when batch.manufacture_date is null and product.shelf_life_days is null then null::numeric
    else round(least(100::numeric, greatest(0::numeric, 100::numeric * (batch.expiry_date - business.today)::numeric
      / greatest(1, coalesce(batch.expiry_date - batch.manufacture_date, product.shelf_life_days))::numeric)), 1) end as shelf_life_percent,
  case when batch.status in ('quarantine','blocked') then batch.status
    when batch.expiry_date < business.today then 'expired'
    when batch.expiry_date <= business.today + 30 then 'critical'
    when batch.expiry_date <= business.today + 90 then 'warning'
    else 'normal' end as shelf_life_state,
  case when batch.status = 'available' and batch.expiry_date >= business.today and balance.quantity_on_hand > balance.quantity_reserved
    then sum(case when batch.status = 'available' and batch.expiry_date >= business.today and balance.quantity_on_hand > balance.quantity_reserved then 1 else 0 end)
      over (partition by product.id, warehouse.id, balance.uom order by batch.expiry_date, batch.received_at, batch.id)
    else null::bigint end as fifo_rank
from public.inventory_balances balance
join public.inventory_batches batch on batch.id = balance.batch_id
join public.products product on product.id = batch.product_id
join public.warehouses warehouse on warehouse.id = balance.warehouse_id
left join public.warehouse_locations location on location.id = balance.warehouse_location_id
cross join lateral (select (now() at time zone 'Asia/Almaty')::date as today) business
where balance.quantity_on_hand > 0;

commit;
