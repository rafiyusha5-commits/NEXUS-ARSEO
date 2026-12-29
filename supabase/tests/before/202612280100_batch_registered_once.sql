-- Runs on the schema just before 202612280100: goods received with a truck could be registered once more by hand, and
-- goods registered by hand could be received once more with a truck. Rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('d7000000-0000-4000-8000-000000000013','twice-director@test.local','{"full_name":"Twice Director"}');
insert into public.user_roles(user_id,role_id) select 'd7000000-0000-4000-8000-000000000013',id from public.app_roles where code='director';
insert into public.counterparties(id,roles,legal_name,country,tax_id)
values('d7100000-0000-4000-8000-000000000013',array['manufacturer','supplier'],'Twice supplier','FI','TWICE-FI');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('d7200000-0000-4000-8000-000000000021','TWICE-001','{"ru":"Товар машины"}','d7100000-0000-4000-8000-000000000013','active'),
 ('d7200000-0000-4000-8000-000000000022','TWICE-002','{"ru":"Товар без машины"}','d7100000-0000-4000-8000-000000000013','active');
create temporary table w(shipment_id uuid,warehouse_id uuid,t1 uuid,t2 uuid,i1 uuid,i2 uuid);
select set_config('request.jwt.claim.sub','d7000000-0000-4000-8000-000000000013',true);
insert into w(shipment_id,warehouse_id) select public.create_shipment_with_stages('TWICE','import','d7100000-0000-4000-8000-000000000013',null,
 (select id from public.routes where status='active' order by created_at limit 1),(select id from public.currencies where code='EUR'),
 x.id,'d7000000-0000-4000-8000-000000000013',current_date,current_date+14),x.id
from (select id from public.warehouses where status='active' and not is_virtual order by code limit 1) x;
select public.add_shipment_transport(shipment_id) from w;
select public.add_shipment_transport(shipment_id) from w;
update w set t1=(select id from public.shipment_transports where shipment_id=w.shipment_id and sequence_no=1),
             t2=(select id from public.shipment_transports where shipment_id=w.shipment_id and sequence_no=2),
 i1=public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000021','piece',100,1,(select id from public.currencies where code='EUR')),
 i2=public.create_shipment_item(shipment_id,'d7200000-0000-4000-8000-000000000022','piece',100,1,(select id from public.currencies where code='EUR'));
select public.allocate_shipment_item(i1,t1,100) from w;
select public.change_shipment_transport_status(t1,'arrived') from w;
select public.receive_shipment_transport(t1,null,jsonb_build_array(jsonb_build_object('item_id',i1,'accepted_quantity',100,
 'batch_number','TWICE-LOT','expiry_date',(current_date+300)::text)),'Receiver') from w;
select public.receive_inventory_batch(i1,warehouse_id,null,'TWICE-LOT',null,current_date+300,100) from w;
select public.receive_inventory_batch(i2,warehouse_id,null,'TWICE-LOT',null,current_date+300,100) from w;
select public.allocate_shipment_item(i2,t2,100) from w;
select public.change_shipment_transport_status(t2,'arrived') from w;
select public.receive_shipment_transport(t2,null,jsonb_build_array(jsonb_build_object('item_id',i2,'accepted_quantity',100,
 'batch_number','TWICE-LOT','expiry_date',(current_date+300)::text)),'Receiver') from w;
do $$ begin
 assert (select count(*) filter (where b.quantity_on_hand=200)=2 from public.inventory_balances b join public.inventory_batches x on x.id=b.batch_id
          where x.batch_number='TWICE-LOT'),'100 of each product were delivered, and 200 of each are in stock';
end $$;
rollback;
