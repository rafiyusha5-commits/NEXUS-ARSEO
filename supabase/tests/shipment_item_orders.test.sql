-- 202612090300: several orders in one shipment (owner decision 09.12.2026, variant 1А). A line carries one of the codes
-- of the project code; the same product of two orders stays apart in one truck, also when moved between trucks; «Вн
-- расчеты» of an order see only its lines and put new lines into the given truck; the table is chosen per order.
-- Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
insert into private.drive_gateway_config(id,secret_sha256) values(true,encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'))
on conflict(id) do update set secret_sha256=excluded.secret_sha256;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
-- Shipment 1: two orders. Its lines: 01 product 1 in truck 1, 02 product 2 in truck 2, 03 product 2 without a truck.
update public.shipments set project_code='AB-50, Cd-12' where id='eb300000-0000-4000-8000-000000000001';

do $$begin
 assert private.shipment_order_codes('AB-50, Cd-12; Cd-13 ,,') = array['AB-50','Cd-12','Cd-13'],'codes of a project code';
 assert private.shipment_order_codes(null) = '{}'::text[];
 assert not exists(select 1 from pg_proc where proname='apply_order_workbook' and pronargs=4),'the old signature is gone';
 assert not exists(select 1 from pg_proc where proname='create_shipment_item' and pronargs=6),'the old signature is gone';
 assert not exists(select 1 from pg_proc where proname='choose_shipment_workbook' and pronargs=2),'the old signature is gone';
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
-- 1. The order of a line: one of the project codes; empty clears it.
select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000003','AB-50');
do $$begin assert (select order_code from public.shipment_items where id='eb400000-0000-4000-8000-000000000003')='AB-50','the employee reads the order'; end $$;
select pg_temp.fails($q$select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000003','ZZ-1')$q$,'нет в коде проекта');
select pg_temp.fails($q$select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000009','AB-50')$q$,'нет в коде проекта');
-- 2. The same product in another order is a line of its own; twice in one order without a truck is refused.
do $$declare v uuid;begin
 v := public.create_shipment_item('eb300000-0000-4000-8000-000000000001','eb200000-0000-4000-8000-000000000002','box',5,null,null,'Cd-12');
 assert (select order_code from public.shipment_items where id=v)='Cd-12';
 perform set_config('tests.cd_line',v::text,true);
end $$;
select pg_temp.fails($q$select public.create_shipment_item('eb300000-0000-4000-8000-000000000001','eb200000-0000-4000-8000-000000000002','box',1,null,null,'Cd-12')$q$,'уже есть');
select pg_temp.fails($q$select public.create_shipment_item('eb300000-0000-4000-8000-000000000001','eb200000-0000-4000-8000-000000000002','box',1,null,null,'ZZ-1')$q$,'нет в коде проекта');
-- 3. Into truck 2, which has product 2 without an order: the lines do not merge.
select public.allocate_shipment_item(current_setting('tests.cd_line')::uuid,'eb310000-0000-4000-8000-000000000002',5);
select public.allocate_shipment_item('eb400000-0000-4000-8000-000000000003','eb310000-0000-4000-8000-000000000002',5);
do $$begin
 assert (select count(*) from public.shipment_items where shipment_transport_id='eb310000-0000-4000-8000-000000000002' and product_id='eb200000-0000-4000-8000-000000000002')=3,
  'one line per order in the truck';
 assert (select ordered_quantity from public.shipment_items where shipment_transport_id='eb310000-0000-4000-8000-000000000002' and order_code='AB-50')=5,'the moved part keeps its order';
 assert (select ordered_quantity from public.shipment_items where id='eb400000-0000-4000-8000-000000000003')=15;
end $$;
-- A part moved again joins the line of its order in that truck.
select public.allocate_shipment_item('eb400000-0000-4000-8000-000000000003','eb310000-0000-4000-8000-000000000002',5);
do $$begin
 assert (select ordered_quantity from public.shipment_items where shipment_transport_id='eb310000-0000-4000-8000-000000000002' and order_code='AB-50')=10;
end $$;
-- Giving the line without an order the order AB-50 would make two AB-50 lines of the product in truck 2.
select pg_temp.fails($q$select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000002','AB-50')$q$,'уже есть этот товар');
-- 4. «Вн расчеты» of order Cd-12 into truck 1: product 1 is there without an order, so it is a new Cd-12 line.
do $$declare r jsonb;begin
 r := public.apply_order_workbook('eb300000-0000-4000-8000-000000000001',null,'[{"product_id":"eb200000-0000-4000-8000-000000000001","quantity":7,"price":""}]','[]','Cd-12','eb310000-0000-4000-8000-000000000001');
 assert (r->>'added')::int=1;
 assert (select ordered_quantity from public.shipment_items where shipment_transport_id='eb310000-0000-4000-8000-000000000001' and order_code='Cd-12' and product_id='eb200000-0000-4000-8000-000000000001')=7;
 assert (select ordered_quantity from public.shipment_items where id='eb400000-0000-4000-8000-000000000001')=1000,'the line without an order is untouched';
end $$;
-- A line of another order is not changed by this order's table; an unknown order or a foreign truck is refused.
select pg_temp.fails($q$select public.apply_order_workbook('eb300000-0000-4000-8000-000000000001',null,'[]','[{"item_id":"eb400000-0000-4000-8000-000000000001","seen_quantity":1000,"seen_price":"","quantity":900,"price":""}]','Cd-12',null)$q$,'изменилась');
select pg_temp.fails($q$select public.apply_order_workbook('eb300000-0000-4000-8000-000000000001',null,'[]','[]','ZZ-1',null)$q$,'нет в коде проекта');
select pg_temp.fails($q$select public.apply_order_workbook('eb300000-0000-4000-8000-000000000001',null,'[]','[]','Cd-12','eb310000-0000-4000-8000-0000000000ff')$q$,'не относится');
-- Without an order code the table sees the lines without an order, as before.
do $$declare r jsonb;begin
 r := public.apply_order_workbook('eb300000-0000-4000-8000-000000000001',null,'[]','[{"item_id":"eb400000-0000-4000-8000-000000000001","seen_quantity":1000,"seen_price":"","quantity":900,"price":""}]');
 assert (r->>'updated')::int=1;
 assert (select ordered_quantity from public.shipment_items where id='eb400000-0000-4000-8000-000000000001')=900;
end $$;

-- 5. The table is chosen per order; the shipment-wide choice stays.
select set_config('request.headers',jsonb_build_object('x-nexus-drive-gateway',repeat('a',64))::text,true);
select public.bind_shipment_drive_folder('eb300000-0000-4000-8000-000000000001','Folder_123456789','Shipment');
select public.scan_shipment_drive_folder(shipment_id,generation,
 '[{"file_id":"Workbook_ab_1234","name":"Вн расчеты AB-50","path":"1 машина / Вн расчеты AB-50","mime_type":"application/vnd.google-apps.spreadsheet","revision":"1","size":null},
   {"file_id":"Workbook_cd_1234","name":"Вн расчеты Cd12-x","path":"2 машина / Вн расчеты Cd12-x","mime_type":"application/vnd.google-apps.spreadsheet","revision":"1","size":null}]')
 from public.shipment_drive_folders where shipment_id='eb300000-0000-4000-8000-000000000001';
select public.choose_shipment_workbook('eb300000-0000-4000-8000-000000000001','Workbook_ab_1234','AB-50');
select public.choose_shipment_workbook('eb300000-0000-4000-8000-000000000001','Workbook_cd_1234','Cd-12');
select public.choose_shipment_workbook('eb300000-0000-4000-8000-000000000001','Workbook_ab_1234','Cd-12');
select public.choose_shipment_workbook('eb300000-0000-4000-8000-000000000001','Workbook_cd_1234');
select pg_temp.fails($q$select public.choose_shipment_workbook('eb300000-0000-4000-8000-000000000001','Workbook_cd_1234','ZZ-1')$q$,'нет в коде проекта');
do $$begin
 assert (select count(*) from public.shipment_workbook_choices where shipment_id='eb300000-0000-4000-8000-000000000001')=3,'one choice per order and one for the shipment';
 assert (select file_id from public.shipment_workbook_choices where order_code='Cd-12')='Workbook_ab_1234','the last choice of the order wins';
 assert (select file_id from public.shipment_workbook_choices where order_code='')='Workbook_cd_1234';
end $$;

-- 6. Without shipments.update nothing changes.
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000001','AB-50')$q$,'Недостаточно прав');
reset role;
-- 7. A closed shipment's lines keep their order.
update public.shipments set status='cancelled' where id='eb300000-0000-4000-8000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
select pg_temp.fails($q$select public.set_shipment_item_order('eb400000-0000-4000-8000-000000000001','AB-50')$q$,'закрыта');
reset role;
do $$begin
 assert not has_function_privilege('anon','public.set_shipment_item_order(uuid,text)','execute');
 assert has_column_privilege('authenticated','public.shipment_items','order_code','select'),'employees read the order of a line';
 assert not has_column_privilege('authenticated','public.shipment_items','unit_price','select'),'the purchase price stays hidden';
 assert not has_column_privilege('authenticated','public.shipment_items','order_code','update'),'the order changes only through the RPC';
 assert not has_function_privilege('authenticated','private.checked_order_code(uuid,text)','execute');
 assert not has_function_privilege('authenticated','private.shipment_order_codes(text)','execute');
 assert (select count(*) from pg_indexes where indexname='shipment_items_unique_transport_order_product')=1;
 assert (select count(*) from pg_indexes where indexname='shipment_items_unique_transport_product')=0;
end $$;
\echo shipment_item_orders: all checks passed
rollback;
