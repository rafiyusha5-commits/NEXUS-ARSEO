-- 202612200100: a linked document moves the stages of its shipment (forward only, by vehicle, never the stages set by
-- hand, never a shipment on hold) and an upload never fails because of it. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('ec000000-0000-4000-8000-000000000001','sd-director@test.local','{"full_name":"SD Director"}');
insert into public.counterparties(id,roles,legal_name,country,tax_id,status) values
 ('ec100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'SD supplier','FI','SD-A','active');

set session_replication_role=replica;
-- Shipments: A two vehicles, B one vehicle, C whose stages refuse any change, D for the one-time pass.
insert into public.shipments(id,shipment_number,type,supplier_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by,status,leading_stage_id)
select s.id::uuid,s.num,'import',s.supplier::uuid,(select id from public.routes limit 1),pt.id,(select id from public.currencies where code='EUR'),
 (select id from public.warehouses where code='AKT'),'ec000000-0000-4000-8000-000000000001','ec000000-0000-4000-8000-000000000001','planning',
 (select st.id from public.shipment_stages st where st.process_template_id=pt.id and st.sequence_order=1)
from (values ('ec300000-0000-4000-8000-00000000000a','SD-A','ec100000-0000-4000-8000-000000000001'),
             ('ec300000-0000-4000-8000-00000000000b','SD-B','ec100000-0000-4000-8000-000000000001'),
             ('ec300000-0000-4000-8000-00000000000c','SD-C','ec100000-0000-4000-8000-000000000001'),
             ('ec300000-0000-4000-8000-00000000000d','SD-D','ec100000-0000-4000-8000-000000000001')) s(id,num,supplier)
cross join (select id from public.process_templates where code='import_eu_kz' order by version desc limit 1) pt;
insert into public.shipment_transports(id,shipment_id,sequence_no) values
 ('ec310000-0000-4000-8000-0000000000a1','ec300000-0000-4000-8000-00000000000a',1),
 ('ec310000-0000-4000-8000-0000000000a2','ec300000-0000-4000-8000-00000000000a',2),
 ('ec310000-0000-4000-8000-0000000000b1','ec300000-0000-4000-8000-00000000000b',1),
 ('ec310000-0000-4000-8000-0000000000c1','ec300000-0000-4000-8000-00000000000c',1),
 ('ec310000-0000-4000-8000-0000000000d1','ec300000-0000-4000-8000-00000000000d',1);
insert into public.shipment_stage_runs(shipment_id,stage_id,shipment_transport_id,is_required,status)
select sh.id,st.id,t.id,st.requirement='required',case when st.requirement='conditional' then 'not_applicable' else 'pending' end
from public.shipments sh join public.shipment_stages st on st.process_template_id=sh.process_template_id and st.is_active
left join public.shipment_transports t on st.scope='transport' and t.shipment_id=sh.id
where sh.id::text like 'ec300000%';
-- Documents by type; each has a current version.
insert into public.documents(id,document_type_id,title,document_number,status,source,uploaded_by,current_version)
select ('ec50000'||n||'-0000-4000-8000-000000000001')::uuid,(select id from public.document_types where code=c),'SD '||c,
 case when c='cmr' then 'SYN-77' end,'uploaded','manual_upload','ec000000-0000-4000-8000-000000000001',1
from (values (1,'invoice'),(2,'cmr'),(3,'customs_declaration'),(4,'other'),(5,'cmr'),(6,'invoice'),(7,'invoice'),(8,'cmr')) v(n,c);
insert into public.document_versions(id,document_id,version_number,storage_path,original_filename,mime_type,file_size_bytes,is_current,uploaded_by)
select ('ec51000'||n||'-0000-4000-8000-000000000001')::uuid,('ec50000'||n||'-0000-4000-8000-000000000001')::uuid,1,
 'documents/ec50000'||n||'-0000-4000-8000-000000000001/00000000000000000000000000000001-d.pdf','d.pdf','application/pdf',10,true,'ec000000-0000-4000-8000-000000000001'
from generate_series(1,8) n;
-- D: an invoice and a CMR linked before the migration (no trigger fired).
insert into public.document_links(document_id,entity_type,entity_id,created_by) values
 ('ec500008-0000-4000-8000-000000000001','shipment','ec300000-0000-4000-8000-00000000000d','ec000000-0000-4000-8000-000000000001'),
 ('ec500007-0000-4000-8000-000000000001','shipment','ec300000-0000-4000-8000-00000000000d','ec000000-0000-4000-8000-000000000001');
set session_replication_role=origin;

create function pg_temp.runs(p_shipment text) returns text[] language sql as $$
  select array_agg(st.sequence_order||coalesce('/'||t.sequence_no,'')||'='||r.status order by st.sequence_order,t.sequence_no)
  from public.shipment_stage_runs r join public.shipment_stages st on st.id=r.stage_id left join public.shipment_transports t on t.id=r.shipment_transport_id
  where r.shipment_id=p_shipment::uuid and st.sequence_order<=11 $$;
create function pg_temp.lead(p_shipment text) returns text language sql as $$
  select st.code||' '||s.status from public.shipments s join public.shipment_stages st on st.id=s.leading_stage_id where s.id=p_shipment::uuid $$;
create function pg_temp.link(p_document int,p_type text,p_entity text) returns void language sql as $$
  insert into public.document_links(document_id,entity_type,entity_id,created_by)
  values(('ec50000'||p_document||'-0000-4000-8000-000000000001')::uuid,p_type,p_entity::uuid,'ec000000-0000-4000-8000-000000000001') $$;
select set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000001',true);

-- 1. An invoice of the whole shipment: stages 1–4 completed, «documents_check» current, in the history by the employee.
select pg_temp.link(1,'shipment','ec300000-0000-4000-8000-00000000000a');
do $$begin
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000a')=array['1=completed','2=completed','3=completed','4=completed','5=in_progress','6=pending',
   '7/1=pending','7/2=pending','8/1=pending','8/2=pending','9=pending','10/1=pending','10/2=pending','11/1=pending','11/2=pending'],pg_temp.runs('ec300000-0000-4000-8000-00000000000a')::text;
 assert pg_temp.lead('ec300000-0000-4000-8000-00000000000a')='documents_check in_production',pg_temp.lead('ec300000-0000-4000-8000-00000000000a');
 assert (select count(*) from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000a'
          and changed_by='ec000000-0000-4000-8000-000000000001' and reason='Автоматически: загружен документ «Инвойс»')=5,'history of five stages';
end $$;
-- 2. A CMR of the whole shipment with two vehicles: only the shipment-wide stages before «in_transit» move.
--    A stage blocked by hand stays blocked.
update public.shipment_stage_runs r set status='blocked',status_reason='ждём перевозчика' from public.shipment_stages st
 where st.id=r.stage_id and r.shipment_id='ec300000-0000-4000-8000-00000000000a' and st.code='dispatched' and r.shipment_transport_id='ec310000-0000-4000-8000-0000000000a2';
select pg_temp.link(2,'shipment','ec300000-0000-4000-8000-00000000000a');
do $$begin
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000a')=array['1=completed','2=completed','3=completed','4=completed','5=completed','6=completed',
   '7/1=pending','7/2=blocked','8/1=pending','8/2=pending','9=pending','10/1=pending','10/2=pending','11/1=pending','11/2=pending'],pg_temp.runs('ec300000-0000-4000-8000-00000000000a')::text;
 assert pg_temp.lead('ec300000-0000-4000-8000-00000000000a')='dispatched in_transit',pg_temp.lead('ec300000-0000-4000-8000-00000000000a');
 assert exists(select 1 from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000a' and reason='Автоматически: загружен документ «CMR» № SYN-77'),'number in the reason';
end $$;
-- 3. The same CMR bound to vehicle 1: its «dispatched» completed, «in_transit» current; vehicle 2 untouched.
select pg_temp.link(2,'shipment_transport','ec310000-0000-4000-8000-0000000000a1');
do $$begin
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000a')=array['1=completed','2=completed','3=completed','4=completed','5=completed','6=completed',
   '7/1=completed','7/2=blocked','8/1=in_progress','8/2=pending','9=pending','10/1=pending','10/2=pending','11/1=pending','11/2=pending'],pg_temp.runs('ec300000-0000-4000-8000-00000000000a')::text;
end $$;
-- 4. A customs declaration of vehicle 2: the blocked stage stays, the rest before «customs_clearance» complete.
select pg_temp.link(3,'shipment_transport','ec310000-0000-4000-8000-0000000000a2');
do $$begin
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000a')=array['1=completed','2=completed','3=completed','4=completed','5=completed','6=completed',
   '7/1=completed','7/2=blocked','8/1=in_progress','8/2=completed','9=completed','10/1=pending','10/2=in_progress','11/1=pending','11/2=pending'],pg_temp.runs('ec300000-0000-4000-8000-00000000000a')::text;
 assert pg_temp.lead('ec300000-0000-4000-8000-00000000000a')='dispatched in_transit','the blocked stage leads';
end $$;
-- 5. Forward only: another invoice changes nothing, and removing a document moves nothing back.
do $$declare n bigint:=(select count(*) from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000a');begin
 perform pg_temp.link(6,'shipment','ec300000-0000-4000-8000-00000000000a');
 update public.document_links set removed_at=now(),removed_by='ec000000-0000-4000-8000-000000000001' where document_id='ec500002-0000-4000-8000-000000000001';
 assert (select count(*) from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000a')=n,'no new history';
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000a') @> array['7/1=completed','8/1=in_progress'],'nothing moved back';
end $$;
-- 6. One vehicle: a document of the whole shipment is that vehicle's. A type corrected in the card moves the stages too.
select pg_temp.link(4,'shipment','ec300000-0000-4000-8000-00000000000b');
do $$begin assert pg_temp.lead('ec300000-0000-4000-8000-00000000000b')='supplier_request planning','«other» moves nothing';end $$;
update public.documents set document_type_id=(select id from public.document_types where code='cmr') where id='ec500004-0000-4000-8000-000000000001';
do $$begin
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000b') @> array['6=completed','7/1=completed','8/1=in_progress','9=pending'],pg_temp.runs('ec300000-0000-4000-8000-00000000000b')::text;
 assert pg_temp.lead('ec300000-0000-4000-8000-00000000000b')='in_transit in_transit',pg_temp.lead('ec300000-0000-4000-8000-00000000000b');
end $$;
-- 7. A shipment on hold is not touched.
update public.shipments set status='on_hold' where id='ec300000-0000-4000-8000-00000000000b';
select pg_temp.link(3,'shipment','ec300000-0000-4000-8000-00000000000b');
do $$begin assert pg_temp.runs('ec300000-0000-4000-8000-00000000000b') @> array['9=pending','10/1=pending'],'on hold: unchanged';end $$;
-- 8. Stages that refuse a change (a synthetic failure, rolled back with the test): the document is still linked, the
--    stages stay as they were.
create function public.sd_refuse_c() returns trigger language plpgsql as $f$
begin if new.shipment_id='ec300000-0000-4000-8000-00000000000c' then raise exception 'SYNTHETIC_STAGE_FAILURE'; end if; return new; end $f$;
create trigger sd_refuse_c before update on public.shipment_stage_runs for each row execute function public.sd_refuse_c();
select pg_temp.link(5,'shipment','ec300000-0000-4000-8000-00000000000c');
do $$begin
 assert exists(select 1 from public.document_links where document_id='ec500005-0000-4000-8000-000000000001' and removed_at is null),'upload kept';
 assert pg_temp.runs('ec300000-0000-4000-8000-00000000000c') @> array['1=pending','7/1=pending'],'stages unchanged';
 assert not exists(select 1 from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000c'),'no history';
end $$;
-- 9. The one-time pass: documents linked earlier, by the employee who linked them.
select set_config('request.jwt.claim.sub','',true);
do $$begin
 assert private.advance_stages_by_shipment_documents('ec300000-0000-4000-8000-00000000000d') between 8 and 9,'eight or nine stage runs, by link order';
 assert pg_temp.lead('ec300000-0000-4000-8000-00000000000d')='in_transit in_transit',pg_temp.lead('ec300000-0000-4000-8000-00000000000d');
 assert (select count(distinct changed_by) from public.shipment_stage_history where shipment_id='ec300000-0000-4000-8000-00000000000d')=1;
 assert private.advance_stages_by_shipment_documents('ec300000-0000-4000-8000-00000000000d')=0,'a second pass changes nothing';
end $$;
-- 10. Employees cannot call the functions.
do $$begin
 assert not has_function_privilege('authenticated','private.advance_stages_by_document(uuid,text,uuid,uuid)','execute');
 assert not has_function_privilege('authenticated','private.advance_stages_by_shipment_documents(uuid)','execute');
end $$;
\echo stages_from_documents: all checks passed
rollback;
