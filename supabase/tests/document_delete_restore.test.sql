-- 202612310200: «Удалить» and «Вернуть». Deleting needs documents.archive, a reason and no living money records on the
-- document; returning brings back the document with its links, but not from the archive of projects and not beside a
-- second document of the same file. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('dd000000-0000-4000-8000-000000000001','ddr-director@test.local','{"full_name":"DDR Director"}'),
 ('dd000000-0000-4000-8000-000000000002','ddr-logist@test.local','{"full_name":"DDR Logist"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('dd000000-0000-4000-8000-000000000001','director'),('dd000000-0000-4000-8000-000000000002','logistics_specialist'))u(id,code)
 join public.app_roles r on r.code=u.code;
insert into public.counterparties(id,roles,legal_name,country,tax_id,status) values
 ('dd100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'DDR supplier','FI','DDR-S','active');

set session_replication_role=replica;
insert into public.shipments(id,shipment_number,type,supplier_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by,status)
values ('dd300000-0000-4000-8000-000000000001','DDR-A','import','dd100000-0000-4000-8000-000000000001',(select id from public.routes limit 1),
 (select id from public.process_templates where code='import_eu_kz' order by version desc limit 1),(select id from public.currencies where code='EUR'),
 (select id from public.warehouses where code='AKT'),'dd000000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001','planning');
-- 1 loaded by mistake, 2 basis of an expense, 3 proof of a payment, 4 in the archive of projects, 5 and 6 one file,
-- 7 proof of a refund.
insert into public.documents(id,document_type_id,title,status,source,uploaded_by,current_version,archived_at,archived_by,archive_reason)
select ('dd50000'||n||'-0000-4000-8000-000000000001')::uuid,(select id from public.document_types where code='other'),'DDR '||n,'uploaded','manual_upload',
 'dd000000-0000-4000-8000-000000000001',1,case when n in (4,5) then now() end,case when n in (4,5) then 'dd000000-0000-4000-8000-000000000001'::uuid end,case when n in (4,5) then 'synthetic' end
from generate_series(1,7) n;
insert into public.document_versions(id,document_id,version_number,storage_path,original_filename,mime_type,file_size_bytes,checksum_sha256,is_current,uploaded_by)
select ('dd60000'||n||'-0000-4000-8000-000000000001')::uuid,('dd50000'||n||'-0000-4000-8000-000000000001')::uuid,1,'documents/dd50000'||n||'-0000-4000-8000-000000000001/'||repeat(n::text,32)||'-file.pdf','file.pdf',
 'application/pdf',10,repeat(case when n=6 then '5' else n::text end,64),true,'dd000000-0000-4000-8000-000000000001' from generate_series(1,7) n;
insert into public.document_links(document_id,entity_type,entity_id,created_by)
select ('dd50000'||n||'-0000-4000-8000-000000000001')::uuid,'shipment','dd300000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001' from generate_series(1,7) n;
insert into public.expenses(id,shipment_id,expense_type,amount,currency_id,document_id,incurred_at,is_planned,status,confirmed_by,confirmed_at,created_by)
values ('dd700000-0000-4000-8000-000000000001','dd300000-0000-4000-8000-000000000001','transport',5,(select id from public.currencies where code='EUR'),
 'dd500002-0000-4000-8000-000000000001',date '2026-12-05',false,'confirmed','dd000000-0000-4000-8000-000000000001',now(),'dd000000-0000-4000-8000-000000000001');
insert into public.payments(id,currency_id,amount,paid_on,document_id,created_by)
values ('dd800000-0000-4000-8000-000000000001',(select id from public.currencies where code='EUR'),5,date '2026-12-06','dd500003-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001');
insert into public.payment_refunds(payment_id,amount,received_on,document_id,request_id,created_by)
values ('dd800000-0000-4000-8000-000000000001',1,date '2026-12-07','dd500007-0000-4000-8000-000000000001','dd900000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001');
set session_replication_role=origin;
insert into private.operational_archives(id,title,reason,source_commit,manifest,records)
values('dda00000-0000-4000-8000-000000000001','DDR','Regression',repeat('a',40),'{}','{"documents":[{"id":"dd500004-0000-4000-8000-000000000001"}]}');

create function pg_temp.expect_error(p_sql text,p_message text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not like '%'||p_message||'%' then raise exception 'expected «%», got «%»',p_message,sqlerrm; end if;
    return;
  end;
  raise exception 'expected «%», nothing raised',p_message;
end $$;
grant execute on function pg_temp.expect_error(text,text) to authenticated;

set role authenticated;
-- 1. Only with documents.archive.
select set_config('request.jwt.claim.sub','dd000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select public.archive_document('dd500001-0000-4000-8000-000000000001','synthetic')$q$,'Недостаточно прав');
select pg_temp.expect_error($q$select public.restore_document('dd500005-0000-4000-8000-000000000001')$q$,'Недостаточно прав');

-- 2. A document money was recorded by stays; after the expense is cancelled it can be deleted.
select set_config('request.jwt.claim.sub','dd000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.archive_document('dd500002-0000-4000-8000-000000000001','synthetic')$q$,'записан расход');
select pg_temp.expect_error($q$select public.archive_document('dd500003-0000-4000-8000-000000000001','synthetic')$q$,'подтверждает оплату');
select pg_temp.expect_error($q$select public.archive_document('dd500007-0000-4000-8000-000000000001','synthetic')$q$,'возврат денег');
reset role;
do $$begin
  assert (select count(*) from public.documents where id::text like 'dd5%' and archived_at is null)=5, 'case 2: a refusal changes nothing';
  update public.expenses set status='cancelled',cancelled_at=now(),cancelled_by='dd000000-0000-4000-8000-000000000001',cancellation_reason='synthetic' where id='dd700000-0000-4000-8000-000000000001';
end$$;
set role authenticated;
select public.archive_document('dd500002-0000-4000-8000-000000000001','synthetic');

-- 3. Deleted and returned: the same links, no trace of the deletion on the document, both steps in the audit log.
select pg_temp.expect_error($q$select public.restore_document('dd500001-0000-4000-8000-000000000001')$q$,'не был удалён');
select public.archive_document('dd500001-0000-4000-8000-000000000001','  Загружен по ошибке  ');
do $$declare d record;begin
  select * into d from public.documents where id='dd500001-0000-4000-8000-000000000001';
  assert d.archived_at is not null and d.archived_by='dd000000-0000-4000-8000-000000000001' and d.archive_reason='Загружен по ошибке', 'case 3: deleted';
end$$;
select public.restore_document('dd500001-0000-4000-8000-000000000001');
reset role;
do $$declare d record;begin
  select * into d from public.documents where id='dd500001-0000-4000-8000-000000000001';
  assert d.archived_at is null and d.archived_by is null and d.archive_reason is null and d.status='uploaded', 'case 3: returned';
  assert (select count(*) from public.document_links where document_id=d.id and removed_at is null)=1, 'case 3: the link stays';
  assert (select count(*) from public.audit_log where entity_type='documents' and entity_id::text=d.id::text and actor_user_id='dd000000-0000-4000-8000-000000000001')=2, 'case 3: both steps are audited';
end$$;

-- 4. Not from the archive of projects, not beside a second document of the same file, not an unknown document.
set role authenticated;
select pg_temp.expect_error($q$select public.restore_document('dd500004-0000-4000-8000-000000000001')$q$,'архиве проектов');
select pg_temp.expect_error($q$select public.restore_document('dd500005-0000-4000-8000-000000000001')$q$,'уже загружен');
select pg_temp.expect_error($q$select public.restore_document('dd5000ff-0000-4000-8000-000000000001')$q$,'не найден');
select public.archive_document('dd500006-0000-4000-8000-000000000001','synthetic');
select public.restore_document('dd500005-0000-4000-8000-000000000001');
reset role;
do $$begin
  assert (select archived_at is null from public.documents where id='dd500005-0000-4000-8000-000000000001'), 'case 4: returned once the other one is deleted';
  assert not has_function_privilege('anon','public.restore_document(uuid)','execute') and not has_function_privilege('service_role','public.restore_document(uuid)','execute'), 'case 4: employees only';
end$$;
rollback;
