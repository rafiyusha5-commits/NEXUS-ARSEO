-- 202612040500: decisions of «Сверка поставки» — written in a batch, a repeated field replaces the earlier decision,
-- vehicle and shipment scopes are separate, foreign vehicles and documents and unknown fields are refused, the
-- permission to review documents is required, reading needs shipments.view. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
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
-- 1. A batch: a shipment-wide number accepted by Nexus, a vehicle weight chosen by the employee.
do $$begin assert public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001',
 '[{"transport_id":null,"field":"invoice_number","value":"INV-TEST-1","basis":{"eb601000-0000-4000-8000-000000000001":"INV-TEST-1","eb603000-0000-4000-8000-000000000001":"INV-TEST-1"},"auto":true},
   {"transport_id":"eb310000-0000-4000-8000-000000000001","field":"gross_weight_kg","value":"1200","basis":{"eb602000-0000-4000-8000-000000000001":"1250"},"auto":false}]')=2;end $$;
-- 2. The same field again replaces the decision; the same field of another vehicle is a separate decision.
select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001',
 '[{"transport_id":"eb310000-0000-4000-8000-000000000001","field":"gross_weight_kg","value":"1250","basis":{}},
   {"transport_id":"eb310000-0000-4000-8000-000000000002","field":"gross_weight_kg","value":800}]');
do $$begin
 assert (select count(*) from public.shipment_reconciliation_decisions)=3,'one row per scope and field';
 assert (select value from public.shipment_reconciliation_decisions where transport_id='eb310000-0000-4000-8000-000000000001')='1250','the later decision wins';
 assert (select not auto and basis='{}'::jsonb from public.shipment_reconciliation_decisions where transport_id='eb310000-0000-4000-8000-000000000001'),'auto and basis replaced';
 assert (select value from public.shipment_reconciliation_decisions where transport_id='eb310000-0000-4000-8000-000000000002')='800','numbers are kept as text';
 assert (select auto and decided_by='eb000000-0000-4000-8000-000000000001' from public.shipment_reconciliation_decisions where field='invoice_number');
end $$;
-- 3. Refused: unknown field, empty value, foreign vehicle or document, wrong shape, too many, direct writes.
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"price","value":"1"}]')$q$,'Недопустимое поле');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":"  "}]')$q$,'пустое');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":{"a":1}}]')$q$,'Некорректное значение');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000002','[{"transport_id":"eb310000-0000-4000-8000-000000000001","field":"seals","value":"S-1"}]')$q$,'не относится');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000002','[{"field":"seals","value":"S-1","basis":{"eb601000-0000-4000-8000-000000000001":"S-1"}}]')$q$,'другой поставки');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":"S-1","auto":"yes"}]')$q$,'признак');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[]')$q$,'от 1 до 300');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001',(select jsonb_agg(jsonb_build_object('field','seals','value','S')) from generate_series(1,301)))$q$,'от 1 до 300');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-00000000ffff','[{"field":"seals","value":"S-1"}]')$q$,'не найдена');
select pg_temp.fails($q$insert into public.shipment_reconciliation_decisions(shipment_id,field,value) values('eb300000-0000-4000-8000-000000000001','seals','S-1')$q$,'permission denied');
select pg_temp.fails($q$update public.shipment_reconciliation_decisions set value='x'$q$,'permission denied');
-- 4. Without source_documents.review the decisions are readable but not written; shipments.update is not needed.
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000002',true);
do $$begin assert (select count(*) from public.shipment_reconciliation_decisions)=3,'readable without the review permission';end $$;
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":"S-1"}]')$q$,'Нет права');
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
do $$begin assert public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":"S-1"}]')=1;end $$;
reset role;
-- 5. Without shipments.view nothing is visible.
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
select 'eb000000-0000-4000-8000-000000000003',id,'deny','reconciliation test','eb000000-0000-4000-8000-000000000001' from public.permissions where code='shipments.view';
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
do $$begin assert (select count(*) from public.shipment_reconciliation_decisions)=0,'hidden without shipments.view';end $$;
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"seals","value":"S-2"}]')$q$,'Нет доступа');
reset role;
do $$begin
 assert not has_table_privilege('anon','public.shipment_reconciliation_decisions','select');
 assert not has_function_privilege('anon','public.decide_shipment_reconciliation(uuid,jsonb)','execute');
end $$;
\echo shipment_reconciliation: all checks passed
rollback;
