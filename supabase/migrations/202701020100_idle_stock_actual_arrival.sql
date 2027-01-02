-- «Ассортимент → Не продаётся» counts from the actual arrival of the stock (owner request 02.01.2027: the assistant said
-- «последняя отгрузка … , N дн. без продаж» with fewer days than the calendar). The days without sales count from the later
-- of two dates: the last shipment and the first arrival of the oldest batch in stock. The arrival was the moment the receipt
-- was typed in (inventory_movements.created_at); for a receipt entered after the fact that is later than the goods came, and
-- later than an order of that time shipped from the same batch, so the days without sales were too few.
--   * private.assortment_free_stock().stock_since: the earliest of the actual dates of the receipts of the batch
--     (shipment_transport_receipts.received_at), the actual date of the batch (inventory_batches.received_at, corrected by
--     «Исправить даты») and the moment of the first receipt movement. A batch is never in stock before its first receipt:
--     what the packing list promises is kept apart (expected_batches).
-- The same columns and rights; the rules of the reports, other functions and rows do not change. Safe to repeat.
begin;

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
  ), arrived as (
    -- The first arrival of the batch: a batch may come in several trucks, and a receipt may be entered days later.
    select a.batch_id, min(a.at) as first_arrival
      from (select m.batch_id, m.created_at as at
              from public.inventory_movements m
             where m.movement_type = 'receipt' and m.batch_id in (select x.batch_id from bal x)
            union all
            select ri.inventory_batch_id, tr.received_at
              from public.shipment_transport_receipt_items ri
              join public.shipment_transport_receipts tr on tr.id = ri.receipt_id
             where ri.inventory_batch_id in (select x.batch_id from bal x)) a
     group by a.batch_id
  )
  select x.id, x.product_id, x.batch_id, x.warehouse_id, x.status, x.expiry_date,
         x.free_qty * pq.pieces, x.quantity_reserved * pq.pieces, x.unit_landed_cost, x.cost_currency_id, pc.pieces,
         (least(r.first_arrival, x.received_at) at time zone 'Asia/Almaty')::date
    from bal x
    left join packs pq on pq.product_id = x.product_id and pq.uom = x.uom
    left join packs pc on pc.product_id = x.product_id and pc.uom = coalesce(x.cost_uom, 'piece')
    left join arrived r on r.batch_id = x.batch_id
$$;
revoke all on function private.assortment_free_stock() from public, anon, authenticated, service_role;

commit;
