-- What must hold in the books whatever was done and in whatever order. Each line of the answer is one broken rule.
-- Used by operations_walk.test.sql after every random operation; a new rule belongs here when a defect shows that the
-- books can disagree with themselves (docs/regression-guards.md).
create schema if not exists guards;
create or replace function guards.broken_rules() returns text[] language sql stable set search_path='' as $$
  select coalesce(array_agg(x order by x),'{}') from (
    select 'остаток не равен движениям: партия '||b.batch_id||', склад '||b.warehouse_id x from (
      select batch_id, warehouse_id, uom, sum(quantity_on_hand) q from public.inventory_balances group by 1,2,3) b
      where b.q is distinct from coalesce((select sum(case when m.to_warehouse_id=b.warehouse_id then m.quantity else 0 end - case when m.from_warehouse_id=b.warehouse_id then m.quantity else 0 end)
        from public.inventory_movements m where m.batch_id=b.batch_id and m.uom=b.uom and b.warehouse_id in (m.to_warehouse_id,m.from_warehouse_id)),0)
    union all
    select 'резерв остатка не равен бронированиям: '||b.id from public.inventory_balances b
      where b.quantity_reserved is distinct from coalesce((select sum(r.quantity) from public.inventory_reservations r where r.inventory_balance_id=b.id and r.status='active'),0)
    union all
    select 'в израсходованной партии есть товар: '||p.id from public.inventory_batches p
      where p.status='depleted' and exists(select 1 from public.inventory_balances b where b.batch_id=p.id and b.quantity_on_hand>0)
    union all
    select 'принятое по строке поставки не равно приходам: '||i.id from public.shipment_items i
      where coalesce(i.received_quantity,0) is distinct from coalesce((select sum(m.quantity) from public.inventory_movements m
        where m.shipment_item_id=i.id and m.movement_type='receipt' and m.shipment_transport_id is not null and not coalesce(m.is_reversal,false) and m.uom=i.uom),0)
    union all
    -- with its truck or by hand («Зарегистрировать партию»), never both: the goods came once
    select 'товар строки поставки принят и с машиной, и вручную: '||i.id from public.shipment_items i
      where exists(select 1 from public.inventory_movements m where m.shipment_item_id=i.id and m.movement_type='receipt' and not coalesce(m.is_reversal,false) and m.shipment_transport_id is not null)
        and exists(select 1 from public.inventory_movements m where m.shipment_item_id=i.id and m.movement_type='receipt' and not coalesce(m.is_reversal,false) and m.shipment_transport_id is null)
    union all
    select 'принятая строка числится на другой машине, чем её приход: '||i.id from public.inventory_movements m join public.shipment_items i on i.id=m.shipment_item_id
      where m.movement_type='receipt' and m.shipment_transport_id is not null and i.shipment_transport_id is distinct from m.shipment_transport_id
    union all
    select 'весь груз машины принят, а её статус '||t.status||': '||t.id from public.shipment_transports t
      where t.status not in ('unloaded','cancelled') and exists(select 1 from public.shipment_items i where i.shipment_transport_id=t.id)
        and not exists(select 1 from public.shipment_items i where i.shipment_transport_id=t.id and i.received_quantity is null)
    union all
    select 'расход распределён не на свою сумму: '||e.id from public.expenses e join public.expense_allocations a on a.expense_id=e.id
      group by e.id, e.amount, e.currency_id having bool_and(a.currency_id=e.currency_id) and abs(sum(a.allocated_amount)-e.amount)>0.01
    union all
    select 'бронь заказа в статусе «'||s.status||'»: '||r.id from public.inventory_reservations r
      join public.sale_items i on i.id=r.sale_item_id join public.sales s on s.id=i.sale_id where r.status='active' and s.status in ('cancelled','shipped')
    union all
    select 'подтверждённый заказ забронирован не на своё количество: '||i.id from public.sale_items i join public.sales s on s.id=i.sale_id
      where s.status='confirmed' and i.quantity is distinct from (select sum(r.sale_quantity) from public.inventory_reservations r where r.sale_item_id=i.id and r.status='active')
    union all
    select 'отгружено не то количество, что в заказе: '||i.id from public.sale_items i join public.sales s on s.id=i.sale_id
      where s.status='shipped' and i.quantity*private.uom_pieces(i.product_id,i.uom) is distinct from (
        select sum(m.quantity*private.uom_pieces(i.product_id,m.uom)) from public.inventory_movements m where m.sale_item_id=i.id and m.movement_type='issue')
    union all
    select 'возвращено больше отгруженного: '||i.id from public.sale_items i join public.customer_return_items q on q.sale_item_id=i.id join public.customer_returns h on h.id=q.return_id
      where h.status<>'cancelled' group by i.id, i.product_id, i.quantity, i.uom
      having sum(q.quantity*private.uom_pieces(i.product_id,q.uom))>i.quantity*private.uom_pieces(i.product_id,i.uom)
    union all
    select 'себестоимость не равна товару и расходам: '||c.id from public.cost_calculations c
      where abs(c.landed_total-c.goods_total-c.expenses_total)>0.05
        or abs(c.expenses_total-(select coalesce(sum(i.allocated_expenses),0) from public.cost_calculation_items i where i.calculation_id=c.id))>0.05
    union all
    select 'цена единицы не равна сумме, делённой на количество: '||i.id from public.cost_calculation_items i
      where abs(i.unit_landed_cost*coalesce(i.cost_quantity,i.quantity)-i.landed_amount)>0.0001*coalesce(i.cost_quantity,i.quantity)+0.01
    union all
    -- only while nothing changed after the calculation
    select 'в себестоимости не те расходы: '||c.id from public.cost_calculations c
      where c.status<>'superseded' and c.version_number=(select max(v.version_number) from public.cost_calculations v where v.shipment_id=c.shipment_id)
        and coalesce(c.inputs_digest=private.shipment_cost_inputs_digest(c.shipment_id),true)
        and abs(c.expenses_total-(select coalesce(sum(a.allocated_amount),0) from public.expense_allocations a join public.expenses e on e.id=a.expense_id
          where e.shipment_id=c.shipment_id and not e.is_planned and e.status in ('allocated','paid') and a.currency_id=c.currency_id))>0.05
    union all
    select 'себестоимость партии не равна средней по её приходам: '||b.id from public.inventory_batches b cross join lateral (
      select sum(m.quantity*k.unit_landed_cost) amount, sum(m.quantity*private.uom_pieces(b.product_id,m.uom)) pieces, bool_and(k.unit_landed_cost is not null) and count(distinct k.currency_id)=1 whole
      from public.inventory_movements m left join lateral (select i.unit_landed_cost,i.currency_id from public.cost_calculation_items i join public.cost_calculations c on c.id=i.calculation_id and c.status='approved'
        where i.shipment_item_id=m.shipment_item_id) k on true where m.batch_id=b.id and m.movement_type='receipt') x
      where x.whole and b.unit_landed_cost is not null
        and abs(b.unit_landed_cost*x.pieces/private.uom_pieces(b.product_id,coalesce(b.cost_uom,(select i.uom from public.shipment_items i where i.id=b.source_shipment_item_id)))-x.amount)>0.0001*x.pieces+0.01
  ) q $$;
