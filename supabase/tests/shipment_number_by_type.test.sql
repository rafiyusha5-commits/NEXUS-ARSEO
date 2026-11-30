-- 202611300100: shipment numbers by type (IMP-/EXP-/TRF-, own yearly counter each) and the renaming of NAR-… numbers
-- with the former number kept for search. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
-- Two shipments with the former numbers, as before the migration.
set session_replication_role=replica;
update public.shipments set shipment_number='NAR-2026-0041', type='import', supplier_id='eb100000-0000-4000-8000-000000000002' where id='eb300000-0000-4000-8000-000000000001';
update public.shipments set shipment_number='NAR-2026-0042' where id='eb300000-0000-4000-8000-000000000002';
set session_replication_role=origin;
-- 1. Renaming keeps the year and serial under the prefix of the type and remembers the former number; again it is a no-op.
do $$begin
 assert private.rename_nar_shipment_numbers()=2,'two renamed';
 assert (select shipment_number||'|'||previous_number from public.shipments where id='eb300000-0000-4000-8000-000000000001')='IMP-2026-0041|NAR-2026-0041';
 assert (select shipment_number||'|'||previous_number from public.shipments where id='eb300000-0000-4000-8000-000000000002')='EXP-2026-0042|NAR-2026-0042';
 assert private.rename_nar_shipment_numbers()=0,'nothing left to rename';
end $$;
-- Process templates for an export and a move inside Kazakhstan (only the import template is seeded).
insert into public.process_templates(code,version,name,shipment_type,enforcement_mode,is_default,status) values
 ('test_export',1,'{"ru":"Экспорт (тест)"}','export','advisory',true,'active'),
 ('test_transfer',1,'{"ru":"Перемещение (тест)"}','domestic_transfer','advisory',true,'active');
-- 2. New numbers: the prefix of the type and its own counter for the current year.
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
do $$declare a uuid; b uuid; c uuid; y text := to_char((now() at time zone 'Asia/Almaty')::date,'YYYY');
 route uuid := (select id from public.routes limit 1); cur uuid := (select id from public.currencies where code='EUR');
 wh uuid := (select id from public.warehouses where code='AKT');
begin
 a:=public.create_shipment_with_stages('AB-1','export',null,'eb100000-0000-4000-8000-000000000001',route,cur,wh,'eb000000-0000-4000-8000-000000000001');
 b:=public.create_shipment_with_stages('AB-2','export',null,'eb100000-0000-4000-8000-000000000001',route,cur,wh,'eb000000-0000-4000-8000-000000000001');
 c:=public.create_shipment_with_stages(null,'domestic_transfer',null,null,route,cur,wh,'eb000000-0000-4000-8000-000000000001');
 assert (select shipment_number from public.shipments where id=a)=case when y='2026' then 'EXP-2026-0043' else 'EXP-'||y||'-0001' end,'export continues its own counter';
 assert (select shipment_number from public.shipments where id=b)=case when y='2026' then 'EXP-2026-0044' else 'EXP-'||y||'-0002' end;
 assert (select shipment_number from public.shipments where id=c)='TRF-'||y||'-0001','transfers count separately';
 assert (select previous_number from public.shipments where id=a) is null;
end $$;
reset role;
do $$begin
 assert has_column_privilege('authenticated','public.shipments','previous_number','select'),'employees read the former number';
 assert not has_function_privilege('authenticated','private.rename_nar_shipment_numbers()','execute');
end $$;
\echo shipment_number_by_type: all checks passed
rollback;
