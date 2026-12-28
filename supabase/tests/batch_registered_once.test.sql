-- Goods of one shipment line reach the stock once (202612280100). «Зарегистрировать партию» (receive_inventory_batch) is for
-- goods that came without a truck in Nexus:
--   * a line received with its truck is not registered again, and a line on its way in a truck is received with the truck;
--   * a line without a truck may be registered in several batches, but not once more after its whole quantity is in stock;
--   * a line registered by hand is not put on a truck, which would receive it again, and is not deleted.
\set ON_ERROR_STOP 1
begin;

insert into auth.users(id,email,raw_user_meta_data) values
 ('d7000000-0000-4000-8000-000000000012','once-director@test.local','{"full_name":"Once Director"}');
insert into public.user_roles(user_id,role_id) select 'd7000000-0000-4000-8000-000000000012',id from public.app_roles where code='director';
insert into public.counterparties(id,roles,legal_name,country,tax_id)
values('d7100000-0000-4000-8000-000000000012',array['manufacturer','supplier'],'Once supplier','FI','ONCE-FI');
insert into public.products(id,internal_sku,name,manufacturer_id,status)
select ('d7200000-0000-4000-8000-00000000001'||n)::uuid,'ONCE-00'||n,jsonb_build_object('ru','Товар '||n),'d7100000-0000-4000-8000-000000000012','active'
from generate_series(1,5) n;

create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm; end if;
  return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
grant execute on function pg_temp.fails(text,text) to authenticated;
create temporary table o(shipment_id uuid,warehouse_id uuid,t1 uuid,t2 uuid,t3 uuid,received uuid,coming uuid,cancelled uuid,loose uuid,whole uuid);
grant select,insert,update on o to authenticated;
-- The stock of a product, read past row security.
create function pg_temp.stock(p_sku text) returns numeric language sql security definer as $$
 select coalesce(sum(b.quantity_on_hand),0) from public.inventory_balances b
 join public.inventory_batches x on x.id=b.batch_id join public.products p on p.id=x.product_id where p.internal_sku=p_sku
$$;
grant execute on function pg_temp.stock(text) to authenticated;
create function pg_temp.register(p_item uuid,p_batch text,p_quantity numeric) returns uuid language sql as $$
 select public.receive_inventory_batch(p_item,(select warehouse_id from o),null,p_batch,null,current_date+300,p_quantity)
$$;
grant execute on function pg_temp.register(uuid,text,numeric) to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000012',false);
insert into o(shipment_id,warehouse_id) select public.create_shipment_with_stages('ONCE','import','d7100000-0000-4000-8000-000000000012',null,
 (select id from public.routes where status='active' order by created_at limit 1),(select id from public.currencies where code='EUR'),
 w.id,'d7000000-0000-4000-8000-000000000012',current_date,current_date+14),w.id
from (select id from public.warehouses where status='active' and not is_virtual order by code limit 1) w;
select public.add_shipment_transport(shipment_id) from o;
select public.add_shipment_transport(shipment_id) from o;
select public.add_shipment_transport(shipment_id) from o;
update o set t1=(select id from public.shipment_transports where shipment_id=o.shipment_id and sequence_no=1),
             t2=(select id from public.shipment_transports where shipment_id=o.shipment_id and sequence_no=2),
             t3=(select id from public.shipment_transports where shipment_id=o.shipment_id and sequence_no=3),
 received =public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000011','piece',100,1,(select id from public.currencies where code='EUR')),
 coming   =public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000012','piece',100,1,(select id from public.currencies where code='EUR')),
 cancelled=public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000013','piece',100,1,(select id from public.currencies where code='EUR')),
 loose    =public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000014','piece',100,1,(select id from public.currencies where code='EUR')),
 whole    =public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000015','piece',100,1,(select id from public.currencies where code='EUR'));
select public.allocate_shipment_item(received,t1,100) from o;
select public.allocate_shipment_item(coming,t2,100) from o;
select public.allocate_shipment_item(cancelled,t3,100) from o;
select public.change_shipment_transport_status(t1,'arrived') from o;
select public.receive_shipment_transport(t1,null,jsonb_build_array(jsonb_build_object('item_id',received,'accepted_quantity',100,
 'batch_number','ONCE-LOT','expiry_date',(current_date+300)::text)),'Receiver') from o;

-- ---------- received with the truck: not again by hand, in the same batch or in another ----------
select pg_temp.fails($$select pg_temp.register((select received from o),'ONCE-LOT',100)$$,'уже принят.* с автомобилем №1');
select pg_temp.fails($$select pg_temp.register((select received from o),'ONCE-OTHER',1)$$,'уже принят.* с автомобилем №1');
do $$ begin assert pg_temp.stock('ONCE-001')=100,'the truck''s goods are in stock once'; end $$;

-- ---------- on its way in a truck: received with the truck only, and once ----------
select pg_temp.fails($$select pg_temp.register((select coming from o),'ONCE-LOT',100)$$,'автомобиле №2: отметьте');
select public.change_shipment_transport_status(t2,'arrived') from o;
select public.receive_shipment_transport(t2,null,jsonb_build_array(jsonb_build_object('item_id',coming,'accepted_quantity',100,
 'batch_number','ONCE-LOT','expiry_date',(current_date+300)::text)),'Receiver') from o;
do $$ begin assert pg_temp.stock('ONCE-002')=100,'the second truck is received as before'; end $$;

-- ---------- a cancelled truck brings nothing: its line may be registered by hand ----------
select public.change_shipment_transport_status(t3,'cancelled') from o;
select pg_temp.register((select cancelled from o),'ONCE-LOT',100);
do $$ begin assert pg_temp.stock('ONCE-003')=100,'the goods of a cancelled truck are registered by hand'; end $$;
-- ... and the truck, brought back, does not receive them again.
select public.change_shipment_transport_status(t3,'arrived') from o;
select pg_temp.fails($$select public.receive_shipment_transport((select t3 from o),null,jsonb_build_array(jsonb_build_object(
 'item_id',(select cancelled from o),'accepted_quantity',100,'batch_number','ONCE-LOT','expiry_date',(current_date+300)::text)),'Receiver')$$,
 'ONCE-003 уже зарегистрирован на складе вручную');
do $$ begin assert pg_temp.stock('ONCE-003')=100,'the refused receipt changed nothing'; end $$;

-- ---------- without a truck: several batches of one line, but the whole quantity only once ----------
select pg_temp.register((select loose from o),'ONCE-A',60);
select pg_temp.register((select loose from o),'ONCE-B',45);
select pg_temp.fails($$select pg_temp.register((select loose from o),'ONCE-B',45)$$,'зарегистрирован.* 105 из 100');
do $$ begin assert pg_temp.stock('ONCE-004')=105,'two batches of one line, with the surplus of the last one'; end $$;
select pg_temp.register((select whole from o),'ONCE-LOT',100);
select pg_temp.fails($$select pg_temp.register((select whole from o),'ONCE-LOT',100)$$,'зарегистрирован.* 100 из 100');
do $$ begin assert pg_temp.stock('ONCE-005')=100,'a second press of the button adds nothing'; end $$;

-- ---------- registered by hand: no truck receives the line again, and it is not deleted ----------
select public.add_shipment_transport(shipment_id) from o;
select pg_temp.fails($$select public.allocate_shipment_item((select whole from o),
 (select id from public.shipment_transports where shipment_id=(select shipment_id from o) and sequence_no=4),100)$$,'уже принята на склад');
select pg_temp.fails($$select public.delete_shipment_item((select whole from o))$$,'удалить её нельзя');
select pg_temp.fails($$select public.update_shipment_item((select whole from o),300,1)$$,'менять количество нельзя, только цену');
select public.update_shipment_item(whole,100,1.25) from o;
reset role;
rollback;
