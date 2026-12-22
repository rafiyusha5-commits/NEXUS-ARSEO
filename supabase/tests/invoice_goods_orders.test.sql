-- 202612160600: two invoice lines of one product stay two lines of the shipment, each with its own order (one vehicle,
-- two clients). The order is checked against the shipment's project code; a second line of the same product, vehicle and
-- order stops the confirmation with a message. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('eb200000-0000-4000-8000-000000000003','DQ-003','{"ru":"Товар DQ 3"}','eb100000-0000-4000-8000-000000000002','active');
set session_replication_role=replica;
update public.shipments set supplier_id='eb100000-0000-4000-8000-000000000002',project_code='SYN-1, SYN-2' where id='eb300000-0000-4000-8000-000000000001';
update public.shipment_source_extractions set shipment_transport_id='eb310000-0000-4000-8000-000000000001' where id='eb601000-0000-4000-8000-000000000001';
set session_replication_role=origin;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
-- 1. Two lines of one product into one vehicle with two orders: two lines of the shipment.
do $$declare r jsonb;begin
 r:=public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-1","uom":"piece","quantity":7},
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-2","uom":"piece","quantity":7}]');
 assert r=jsonb_build_object('added',2,'updated',0,'removed',0),r::text;
end $$;
-- 2. The same order once more, and an order the project code does not have.
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-1","uom":"piece","quantity":3}]')$q$,'другой заказ');
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"ZZ-9","uom":"piece","quantity":3}]')$q$,'нет в коде проекта');
reset role;
do $$begin
 assert (select count(*) from public.shipment_items where product_id='eb200000-0000-4000-8000-000000000003'
   and shipment_transport_id='eb310000-0000-4000-8000-000000000001' and ordered_quantity=7 and confirmed_quantity=7)=2,'two lines in the vehicle';
 assert (select array_agg(order_code order by order_code) from public.shipment_items where product_id='eb200000-0000-4000-8000-000000000003')=array['SYN-1','SYN-2'],'each with its order';
 assert (select count(*) from public.shipment_item_quantity_confirmations where extraction_id='eb601000-0000-4000-8000-000000000001' and field='confirmed')=2,'history of both';
end $$;
\echo invoice_goods_orders: all checks passed
rollback;
