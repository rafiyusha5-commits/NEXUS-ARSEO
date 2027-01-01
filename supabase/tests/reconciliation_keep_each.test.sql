-- 202612040600: «у каждого своё» is stored with the decision and replaced with it; the carrier's contract is a decision of
-- its own; a wrong flag is refused. Synthetic data; rolled back.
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
select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001',
 '[{"field":"contract_number","value":"C-1","basis":{"eb601000-0000-4000-8000-000000000001":"C-1","eb603000-0000-4000-8000-000000000001":"C-2"},"keep_each":true},
   {"field":"transport_contract_number","value":"T-9","basis":{}}]');
do $$begin
 assert (select keep_each from public.shipment_reconciliation_decisions where field='contract_number'),'keep_each stored';
 assert (select not keep_each from public.shipment_reconciliation_decisions where field='transport_contract_number'),'default is false';
end $$;
select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"contract_number","value":"C-1"}]');
do $$begin assert (select not keep_each from public.shipment_reconciliation_decisions where field='contract_number'),'a new decision replaces the flag';end $$;
-- «Кому платим за перевозку» of a transport order (202701010100) is accepted like its other requisites
select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"freight_payee","value":"ТОО Экспедитор Тест"}]');
do $$begin assert (select value from public.shipment_reconciliation_decisions where field='freight_payee')='ТОО Экспедитор Тест','the payee is stored';end $$;
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"contract_number","value":"C-1","keep_each":"yes"}]')$q$,'признак');
select pg_temp.fails($q$select public.decide_shipment_reconciliation('eb300000-0000-4000-8000-000000000001','[{"field":"customs_contract_number","value":"C-1"}]')$q$,'Недопустимое поле');
reset role;
\echo reconciliation_keep_each: all checks passed
rollback;
