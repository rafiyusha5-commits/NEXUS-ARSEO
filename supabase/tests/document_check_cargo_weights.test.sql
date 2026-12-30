-- The check «Сверка» compares with the cargo only the documents that speak of the cargo, and explains a gross weight given
-- without cartons and pallets instead of calling it an error (202612300100).
\set ON_ERROR_STOP 1
begin;
\ir fixtures/cargo_weights.sql

do $$ begin
 -- the weights of the goods in their own packaging: by truck and for the shipment; an unknown line makes the total unknown
 assert (select goods_kg from private.document_check_goods_weight('cb300000-0000-4000-8000-000000000001') where transport_id='cb310000-0000-4000-8000-000000000001')=5000;
 assert (select goods_kg from private.document_check_goods_weight('cb300000-0000-4000-8000-000000000001') where transport_id='cb310000-0000-4000-8000-000000000002')=1750,'boxes are counted in pieces';
 assert (select goods_kg from private.document_check_goods_weight('cb300000-0000-4000-8000-000000000001') where is_total)=6750;
 assert (select gross_kg from private.document_check_load('cb300000-0000-4000-8000-000000000001') where transport_id='cb310000-0000-4000-8000-000000000001')=6250;
 assert (select gross_kg from private.document_check_load('cb300000-0000-4000-8000-000000000001') where transport_id='cb310000-0000-4000-8000-000000000002') is null,'half a pallet: the full weight is unknown';

 -- papers that do not speak of the cargo
 assert pg_temp.said(1)='error:document_expired:valid_until', format('a sticker: only the end of validity is watched: %s', pg_temp.said(1));
 assert pg_temp.said(2)='', format('a declaration of conformity is not read here: %s', pg_temp.said(2));
 assert pg_temp.said(3)='', format('an order of a customer has its own weights and its own contract: %s', pg_temp.said(3));

 -- the gross weight without cartons and pallets is explained, also when the full weight is unknown
 assert pg_temp.said(4)='info:weight_without_packaging:gross_weight_kg', pg_temp.said(4);
 assert pg_temp.said(6)='info:weight_without_packaging:gross_weight_kg', pg_temp.said(6);

 -- what agrees with neither is an error, also in a scan of the type «Прочий документ» read as a waybill
 assert pg_temp.said(5)='error:weight_mismatch:gross_weight_kg', pg_temp.said(5);
 assert pg_temp.said(8)='error:weight_mismatch:gross_weight_kg', pg_temp.said(8);
 assert pg_temp.said(7)='warning:load_not_calculated:gross_weight_kg', pg_temp.said(7);
 assert pg_temp.said(9)='', format('the full weight agrees: %s', pg_temp.said(9));
end $$;

-- What the employee sees: the numbers of the explanation, and explanations after the problems.
set role authenticated;
select set_config('request.jwt.claim.sub','cb000000-0000-4000-8000-000000000001',true);
do $$
declare v jsonb := public.shipment_document_check('cb300000-0000-4000-8000-000000000001')->'findings'; f jsonb;
begin
 select x into f from jsonb_array_elements(v) x where x->>'document_title'='CMR без коробов и паллет';
 assert f->>'message'='Вес брутто в документе указан без коробов и паллет, по товару он сходится', f::text;
 assert f->>'document_value'='5031 кг' and f->>'card_value'='5000 кг без коробов и паллет, 6250 кг с ними', f::text;
 select x into f from jsonb_array_elements(v) x where x->>'document_title'='CMR второй машины';
 assert f->>'card_value'='1750 кг без коробов и паллет', f::text;
 assert (select max(n) filter (where x->>'severity'<>'info') < min(n) filter (where x->>'severity'='info')
         from jsonb_array_elements(v) with ordinality e(x,n)),'explanations come last';
 perform public.run_shipment_document_check('cb300000-0000-4000-8000-000000000001','manual');
end $$;
reset role;

-- Explanations are not counted and nobody is notified of them.
do $$
declare v_check public.shipment_document_checks; v jsonb := private.document_check_findings('cb300000-0000-4000-8000-000000000001',current_date);
begin
 select * into v_check from public.shipment_document_checks where shipment_id='cb300000-0000-4000-8000-000000000001';
 assert v_check.status='error' and v_check.error_count=(select count(*) from jsonb_array_elements(v) f where f->>'severity'='error')
  and v_check.warning_count=(select count(*) from jsonb_array_elements(v) f where f->>'severity'='warning'), to_jsonb(v_check)::text;
 assert array_to_string(v_check.notified_keys,' ') not like '%weight_without_packaging%','an explanation is not reported';
end $$;
-- Only the explained CMR is left: the state is «ok» and no new notification is sent.
create temp table cw_sent as select count(*) n from public.notifications where shipment_id='cb300000-0000-4000-8000-000000000001';
set session_replication_role=replica;
update public.document_links set removed_at=now(),removed_by='cb000000-0000-4000-8000-000000000001'
 where document_id in (select id from public.documents where id::text like 'cb400000-%' and title<>'CMR без коробов и паллет');
update public.document_requirements set is_active=false;
set session_replication_role=origin;
do $$ begin
 assert (select n from cw_sent)>0,'the problems were reported';
 perform private.refresh_document_check('cb300000-0000-4000-8000-000000000001','manual',current_date);
 assert pg_temp.said(4)='info:weight_without_packaging:gross_weight_kg', pg_temp.said(4);
 assert (select status||'|'||error_count||'|'||warning_count||'|'||cardinality(notified_keys) from public.shipment_document_checks
         where shipment_id='cb300000-0000-4000-8000-000000000001')='ok|0|0|0', (select to_jsonb(c)::text from public.shipment_document_checks c where shipment_id='cb300000-0000-4000-8000-000000000001');
 assert (select count(*) from public.notifications where shipment_id='cb300000-0000-4000-8000-000000000001')=(select n from cw_sent),'an explanation sends nothing';
end $$;

-- The helpers belong to the check.
do $$ declare f text; r text; begin
 foreach f in array array['private.document_check_is_outside(text)','private.document_check_speaks_of_cargo(text,text)','private.document_check_goods_weight(uuid)','private.document_check_findings(uuid,date)','private.refresh_document_check(uuid,text,date)'] loop
  foreach r in array array['anon','authenticated','service_role'] loop
   assert not has_function_privilege(r,f,'execute'), format('%s may call %s',r,f);
  end loop;
 end loop;
end $$;
rollback;
\echo 'document_check_cargo_weights: all checks passed'
