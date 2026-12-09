-- 202612090200: one scan split into its documents (owner decision 09.12.2026, variant 3Б). The parts are recorded in
-- page order, the original's unconfirmed readings give way, a confirmed or already split original is refused, parts
-- must be the employee's own documents of this shipment, the permissions are required. Synthetic data; rolled back.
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

-- A second scan without readings, three parts of shipment 1 and one part of the other shipment, all by the director.
set session_replication_role=replica;
insert into public.documents(id,document_type_id,title,status,source,uploaded_by,current_version)
select v.id::uuid,(select id from public.document_types where code='other'),'Split doc '||v.n,'approved','manual_upload','eb000000-0000-4000-8000-000000000001',1
from (values ('eb5b1000-0000-4000-8000-000000000001','scan'),('eb5a1000-0000-4000-8000-000000000001','A'),('eb5a2000-0000-4000-8000-000000000001','B'),
             ('eb5a3000-0000-4000-8000-000000000001','C'),('eb5a9000-0000-4000-8000-000000000001','other')) v(id,n);
insert into public.document_versions(id,document_id,version_number,storage_path,original_filename,mime_type,file_size_bytes,is_current,uploaded_by)
select ('eb51'||substr(d.id::text,4,1)||substr(d.id::text,5,1)||'00-0000-4000-8000-000000000001')::uuid,d.id,1,'documents/'||d.id||'/00000000000000000000000000000001-s.pdf','s.pdf','application/pdf',10,true,'eb000000-0000-4000-8000-000000000001'
from public.documents d where d.id::text like 'eb5a%' or d.id::text like 'eb5b%';
insert into public.document_links(document_id,entity_type,entity_id,created_by)
select id,'shipment',case when id='eb5a9000-0000-4000-8000-000000000001' then 'eb300000-0000-4000-8000-000000000002'::uuid else 'eb300000-0000-4000-8000-000000000001'::uuid end,'eb000000-0000-4000-8000-000000000001'
from public.documents where id::text like 'eb5a%' or id::text like 'eb5b%';
set session_replication_role=origin;

set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
-- 1. The unconfirmed invoice (doc 3) split into pages 1 and 2–3; page 4 skipped. Its reading gives way.
do $$begin
 assert public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb503000-0000-4000-8000-000000000001','eb513000-0000-4000-8000-000000000001',
  '[{"document_id":"eb5a1000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a2000-0000-4000-8000-000000000001","first_page":2,"last_page":3}]')=2;
 assert (select count(*) from public.document_splits where source_document_id='eb503000-0000-4000-8000-000000000001')=2,'two parts recorded';
 assert (select created_by='eb000000-0000-4000-8000-000000000001' and last_page=3 from public.document_splits where part_document_id='eb5a2000-0000-4000-8000-000000000001');
end $$;
reset role;
do $$begin
 assert (select status from public.shipment_source_extractions where id='eb603000-0000-4000-8000-000000000001')='superseded','the reading of the original gives way';
 assert (select count(*) from public.shipment_source_extractions where status='confirmed')=3,'confirmed readings are untouched';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000001',true);
-- 2. Refused: split again, a confirmed original, a part used twice, wrong order or overlap, one part, a part of another
--    shipment, the original as its own part, an original of another shipment, a stale version, direct writes.
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb503000-0000-4000-8000-000000000001','eb513000-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'уже разделён');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb501000-0000-4000-8000-000000000001','eb511000-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5b1000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'подтверждено');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a1000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'document_splits_part_document_id_key|duplicate');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":2},{"document_id":"eb5a9000-0000-4000-8000-000000000001","first_page":2,"last_page":3}]')$q$,'по порядку');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":2}]')$q$,'от двух');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a9000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'не найдена');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5b1000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'не найдена');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000002','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a9000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'не относится');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51a100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a9000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'изменён или недоступен');
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"not-a-uuid","first_page":1,"last_page":1},{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'Некорректная часть');
select pg_temp.fails($q$insert into public.document_splits(shipment_id,source_document_id,source_version_id,part_document_id,first_page,last_page) values('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','eb5a3000-0000-4000-8000-000000000001',1,1)$q$,'permission denied');
-- 3. Another employee may not use the director's documents as parts.
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb504000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'не найдена');
do $$begin assert (select count(*) from public.document_splits)=2,'visible with shipments.view and documents.view';end $$;
reset role;
-- 4. Without source_documents.extract the split is refused; without documents.view nothing is visible.
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
select 'eb000000-0000-4000-8000-000000000003',id,'deny','split test','eb000000-0000-4000-8000-000000000001' from public.permissions where code in ('source_documents.extract','documents.view');
set role authenticated;
select set_config('request.jwt.claim.sub','eb000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select public.record_shipment_document_split('eb300000-0000-4000-8000-000000000001','eb5b1000-0000-4000-8000-000000000001','eb51b100-0000-4000-8000-000000000001','[{"document_id":"eb5a3000-0000-4000-8000-000000000001","first_page":1,"last_page":1},{"document_id":"eb5a9000-0000-4000-8000-000000000001","first_page":2,"last_page":2}]')$q$,'Нет права');
do $$begin assert (select count(*) from public.document_splits)=0,'hidden without documents.view';end $$;
reset role;
do $$begin
 assert not has_table_privilege('anon','public.document_splits','select');
 assert not has_table_privilege('authenticated','public.document_splits','insert');
 assert not has_function_privilege('anon','public.record_shipment_document_split(uuid,uuid,uuid,jsonb)','execute');
 assert (select prosecdef from pg_proc where oid='public.record_shipment_document_split(uuid,uuid,uuid,jsonb)'::regprocedure);
end $$;
\echo document_splits: all checks passed
rollback;
