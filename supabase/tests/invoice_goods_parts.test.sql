-- 202612160700: one invoice line split between orders. Its parts carry the line's number; together they must be the
-- invoice line's quantity as read. A line sent as one part, or changes without a line number, are taken as before.
-- Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('eb200000-0000-4000-8000-000000000003','DQ-003','{"ru":"Товар DQ 3"}','eb100000-0000-4000-8000-000000000002','active'),
 ('eb200000-0000-4000-8000-000000000004','DQ-004','{"ru":"Товар DQ 4"}','eb100000-0000-4000-8000-000000000002','active');
set session_replication_role=replica;
update public.shipments set supplier_id='eb100000-0000-4000-8000-000000000002',project_code='SYN-1, SYN-2, SYN-3' where id='eb300000-0000-4000-8000-000000000001';
update public.shipment_source_extractions set shipment_transport_id='eb310000-0000-4000-8000-000000000001',
  extracted_data='{"invoice_items":[{"line_number":1,"sku":"S-1","product_name":"Синтетика 1","quantity":10,"uom":"pcs"},
                                    {"line_number":2,"sku":"S-2","product_name":"Синтетика 2","quantity":"7,5","uom":"pcs"}]}'
 where id='eb601000-0000-4000-8000-000000000001';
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
-- 1. Parts that do not add up to the line, and a line the invoice does not have: nothing is written.
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-1","uom":"piece","quantity":6},
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-2","uom":"piece","quantity":3}]')$q$,
 'Строка инвойса 1: части по заказам дают 9, а в инвойсе 10');
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":9,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-1","uom":"piece","quantity":6},
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":9,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-2","uom":"piece","quantity":4}]')$q$,
 'Строка инвойса 9 не найдена');
-- 2. Line 1 split 6 + 4, line 2 («7,5» as read) split 5 + 2.5, each part its own order: four lines of the shipment.
do $$declare r jsonb;begin
 r:=public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-1","uom":"piece","quantity":6},
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-2","uom":"piece","quantity":4},
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":2,"product_id":"eb200000-0000-4000-8000-000000000004","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-2","uom":"piece","quantity":5},
  {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":2,"product_id":"eb200000-0000-4000-8000-000000000004","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-3","uom":"piece","quantity":2.5}]');
 assert r=jsonb_build_object('added',4,'updated',0,'removed',0),r::text;
end $$;
-- 3. Two parts of one line in the same order: refused as a second line of the product and order.
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-3","uom":"piece","quantity":5},
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","line_number":1,"product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","order_code":"SYN-3","uom":"piece","quantity":5}]')$q$,
 'другой заказ');
reset role;
do $$begin
 assert (select array_agg(order_code||'='||trim_scale(ordered_quantity) order by order_code) from public.shipment_items
   where product_id='eb200000-0000-4000-8000-000000000003' and shipment_transport_id='eb310000-0000-4000-8000-000000000001')=array['SYN-1=6','SYN-2=4'],'line 1 in two orders';
 assert (select array_agg(order_code||'='||trim_scale(confirmed_quantity) order by order_code) from public.shipment_items
   where product_id='eb200000-0000-4000-8000-000000000004')=array['SYN-2=5','SYN-3=2.5'],'line 2 in two orders, confirmed by part';
end $$;
\echo invoice_goods_parts: all checks passed
rollback;
