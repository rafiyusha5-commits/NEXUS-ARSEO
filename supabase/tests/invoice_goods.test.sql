-- 202612160500: goods from the invoice. A manual match is saved and remembers the supplier's article once; the confirmed
-- lines are applied in one transaction (add into the invoice's vehicle, update, remove) with the invoice quantity as the
-- confirmed quantity and its history; a stale line, a product already in the vehicle, another vehicle's invoice, a
-- closed shipment or a user without shipments.update stop everything. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('eb200000-0000-4000-8000-000000000003','DQ-003','{"ru":"Товар DQ 3"}','eb100000-0000-4000-8000-000000000002','active');
-- The shipment gets its supplier (the supplier's articles are remembered for it); invoice 1 belongs to vehicle 1.
set session_replication_role=replica;
update public.shipments set supplier_id='eb100000-0000-4000-8000-000000000002' where id='eb300000-0000-4000-8000-000000000001';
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
-- 1. A manual match: saved, the supplier's article remembered once and never moved to another product.
do $$declare r jsonb;begin
 r:=public.match_invoice_line('eb601000-0000-4000-8000-000000000001',3,'SUP-77|ТОВАРDQ3','eb200000-0000-4000-8000-000000000003','SUP-77');
 assert r=jsonb_build_object('matched',true,'remembered',true),r::text;
 r:=public.match_invoice_line('eb601000-0000-4000-8000-000000000001',4,'SUP77|ДРУГОЙ','eb200000-0000-4000-8000-000000000001',' sup-77 ');
 assert r=jsonb_build_object('matched',true,'remembered',false),'a known article is not re-pointed: '||r::text;
 r:=public.match_invoice_line('eb601000-0000-4000-8000-000000000001',4,'SUP77|ДРУГОЙ',null);
 assert r=jsonb_build_object('matched',false,'remembered',false),r::text;
end $$;
select pg_temp.fails($q$select public.match_invoice_line('eb602000-0000-4000-8000-000000000001',1,'X|Y','eb200000-0000-4000-8000-000000000001')$q$,'Инвойс не найден');
reset role;
do $$begin
 assert (select count(*) from public.shipment_invoice_line_matches)=1,'one match kept';
 assert (select product_id from public.product_identifiers where identifier_type='supplier_sku' and value='SUP-77')='eb200000-0000-4000-8000-000000000003';
end $$;
set role authenticated;
-- 2. A stale line stops everything: nothing added.
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":"eb310000-0000-4000-8000-000000000001","uom":"piece","quantity":10},
 {"kind":"update","extraction_id":"eb601000-0000-4000-8000-000000000001","item_id":"eb400000-0000-4000-8000-000000000001","seen_quantity":999,"quantity":900}]')$q$,'изменилась после просмотра');
reset role;
do $$begin assert not exists(select 1 from public.shipment_items where product_id='eb200000-0000-4000-8000-000000000003'),'nothing added'; end $$;
set role authenticated;
-- 3. The invoice of vehicle 1 speaks about vehicle 1 only; a product already in it is not added twice.
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000003","transport_id":null,"uom":"piece","quantity":10}]')$q$,'другому автомобилю');
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"update","extraction_id":"eb601000-0000-4000-8000-000000000001","item_id":"eb400000-0000-4000-8000-000000000002","seen_quantity":50,"quantity":60}]')$q$,'другому автомобилю');
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[
 {"kind":"add","extraction_id":"eb601000-0000-4000-8000-000000000001","product_id":"eb200000-0000-4000-8000-000000000001","transport_id":"eb310000-0000-4000-8000-000000000001","uom":"piece","quantity":10}]')$q$,'уже есть в поставке');
-- 4. The confirmed lines together: a new line into vehicle 1, a changed quantity, a removed line.
do $$declare r jsonb;begin
 r:=public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001',jsonb_build_array(
  jsonb_build_object('kind','add','extraction_id','eb601000-0000-4000-8000-000000000001','product_id','eb200000-0000-4000-8000-000000000003',
   'transport_id','eb310000-0000-4000-8000-000000000001','uom','piece','quantity',10,'price',1.5,'currency_id',(select id from public.currencies where code='EUR')),
  jsonb_build_object('kind','update','extraction_id','eb601000-0000-4000-8000-000000000001','item_id','eb400000-0000-4000-8000-000000000001',
   'seen_quantity',1000,'seen_price',null,'quantity',900,'price',2.25,'currency_id',(select id from public.currencies where code='EUR')),
  jsonb_build_object('kind','remove','item_id','eb400000-0000-4000-8000-000000000003','seen_quantity',20)));
 assert r=jsonb_build_object('added',1,'updated',1,'removed',1),r::text;
end $$;
reset role;
do $$begin
 assert (select shipment_transport_id='eb310000-0000-4000-8000-000000000001' and ordered_quantity=10 and confirmed_quantity=10 and unit_price=1.5
   from public.shipment_items where product_id='eb200000-0000-4000-8000-000000000003'),'added into the invoice vehicle with its price';
 assert (select ordered_quantity=900 and confirmed_quantity=900 and unit_price=2.25 from public.shipment_items where id='eb400000-0000-4000-8000-000000000001');
 assert not exists(select 1 from public.shipment_items where id='eb400000-0000-4000-8000-000000000003'),'removed';
 assert (select count(*) from public.shipment_item_quantity_confirmations where extraction_id='eb601000-0000-4000-8000-000000000001' and field='confirmed')=2,'history of both';
end $$;
-- 5. Confirming the same quantity again adds no history.
set role authenticated;
do $$begin
 perform public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001',jsonb_build_array(
  jsonb_build_object('kind','update','extraction_id','eb601000-0000-4000-8000-000000000001','item_id','eb400000-0000-4000-8000-000000000001',
   'seen_quantity',900,'seen_price',2.25,'quantity',900)));
end $$;
reset role;
do $$begin
 assert (select count(*) from public.shipment_item_quantity_confirmations where extraction_id='eb601000-0000-4000-8000-000000000001' and field='confirmed')=2,'no new history';
 assert (select unit_price=2.25 from public.shipment_items where id='eb400000-0000-4000-8000-000000000001'),'an empty price keeps the price';
end $$;
-- 6. Without shipments.update nothing is applied or matched; a closed shipment is not changed.
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[{"kind":"remove","item_id":"eb400000-0000-4000-8000-000000000002","seen_quantity":50}]')$q$,'Недостаточно прав');
select pg_temp.fails($q$select public.match_invoice_line('eb601000-0000-4000-8000-000000000001',5,'A|B','eb200000-0000-4000-8000-000000000001')$q$,'Недостаточно прав');
reset role;
set session_replication_role=replica;
update public.shipments set status='closed',is_locked=true where id='eb300000-0000-4000-8000-000000000001';
set session_replication_role=origin;
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
select pg_temp.fails($q$select public.apply_invoice_goods('eb300000-0000-4000-8000-000000000001','[{"kind":"remove","item_id":"eb400000-0000-4000-8000-000000000002","seen_quantity":50}]')$q$,'закрыта');
reset role;
do $$begin
 assert not has_function_privilege('anon','public.apply_invoice_goods(uuid,jsonb)','execute');
 assert not has_function_privilege('anon','public.match_invoice_line(uuid,integer,text,uuid,text)','execute');
 assert not has_table_privilege('authenticated','public.shipment_invoice_line_matches','insert');
end $$;
\echo invoice_goods: all checks passed
rollback;
