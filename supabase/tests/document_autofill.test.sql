-- 202612130100: the card of a document is filled from its recognition. Only empty fields; approved and rejected
-- documents, old versions and documents without a reading are not touched; validity only for a type with a validity
-- period and not before the document date; values that do not fit are skipped; the marks go when the employee
-- changes a field or presses «Проверено»; rights; the column is not writable directly. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;

insert into auth.users(id,email,raw_user_meta_data) values
 ('ea000000-0000-4000-8000-000000000001','af-director@test.local','{"full_name":"AF Director"}'),
 ('ea000000-0000-4000-8000-000000000002','af-noextract@test.local','{"full_name":"AF No extract"}'),
 ('ea000000-0000-4000-8000-000000000003','af-noupdate@test.local','{"full_name":"AF No update"}');
insert into public.user_roles(user_id,role_id) select u::uuid,r.id from (values
 ('ea000000-0000-4000-8000-000000000001'),('ea000000-0000-4000-8000-000000000002'),('ea000000-0000-4000-8000-000000000003')) v(u)
 cross join public.app_roles r where r.code='director';
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
select x.u::uuid,p.id,'deny','document autofill test','ea000000-0000-4000-8000-000000000001' from (values
 ('ea000000-0000-4000-8000-000000000002','source_documents.extract'),
 ('ea000000-0000-4000-8000-000000000003','documents.update')) x(u,code) join public.permissions p on p.code=x.code;
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('ea100000-0000-4000-8000-000000000001',array['customer'],'AF customer','KZ','AF-A');

set session_replication_role=replica;
insert into public.shipments(id,shipment_number,type,customer_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by)
select 'ea300000-0000-4000-8000-000000000001','AF-1','export','ea100000-0000-4000-8000-000000000001',(select id from public.routes limit 1),(select id from public.process_templates limit 1),
 (select id from public.currencies where code='EUR'),(select id from public.warehouses where code='AKT'),'ea000000-0000-4000-8000-000000000001','ea000000-0000-4000-8000-000000000001';
-- 1 invoice, empty card; 2 certificate with a number typed by hand; 3 approved invoice; 4 invoice never read;
-- 5 invoice read in version 1, now at version 2; 6 certificate dated after the validity it would get; 7 invoice for bad values.
insert into public.documents(id,document_type_id,title,status,source,uploaded_by,current_version,document_number,document_date)
select ('ea50000'||n||'-0000-4000-8000-000000000001')::uuid,
 (select id from public.document_types where code = case when n in (2,6) then 'certificate' else 'invoice' end),
 'AF doc '||n, case n when 3 then 'approved' else 'uploaded' end,'manual_upload','ea000000-0000-4000-8000-000000000001',
 case n when 5 then 2 else 1 end, case n when 2 then 'MANUAL-1' end, case n when 6 then date '2026-05-01' end
from generate_series(1,7) n;
insert into public.document_versions(id,document_id,version_number,storage_path,original_filename,mime_type,file_size_bytes,is_current,uploaded_by)
select ('ea51000'||n||'-0000-4000-8000-00000000000'||v)::uuid,('ea50000'||n||'-0000-4000-8000-000000000001')::uuid,v,
 'documents/ea50000'||n||'-0000-4000-8000-000000000001/0000000000000000000000000000000'||v||'-d.pdf','d.pdf','application/pdf',10,
 not (n = 5 and v = 1),'ea000000-0000-4000-8000-000000000001'
from generate_series(1,7) n cross join generate_series(1,2) v where v = 1 or n = 5;
insert into public.shipment_source_extractions(id,shipment_id,document_id,document_version_id,source_kind,status,extractor_version,requested_by)
select ('ea60000'||n||'-0000-4000-8000-000000000001')::uuid,'ea300000-0000-4000-8000-000000000001',('ea50000'||n||'-0000-4000-8000-000000000001')::uuid,
 ('ea51000'||n||'-0000-4000-8000-000000000001')::uuid,'invoice','extracted','rules-test','ea000000-0000-4000-8000-000000000001'
from generate_series(1,7) n where n <> 4;
insert into public.document_links(document_id,entity_type,entity_id,created_by)
select id,'shipment','ea300000-0000-4000-8000-000000000001','ea000000-0000-4000-8000-000000000001' from public.documents where id::text like 'ea50000%';
set session_replication_role=origin;

create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm; end if;
  return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.fill(p_doc int, p_values jsonb, p_version int default 1) returns text[] language sql as $$
 select public.autofill_document_card(('ea50000'||p_doc||'-0000-4000-8000-000000000001')::uuid,
   ('ea51000'||p_doc||'-0000-4000-8000-00000000000'||p_version)::uuid, p_values) $$;
create function pg_temp.doc(p_doc int) returns public.documents language sql as $$
 select * from public.documents where id = ('ea50000'||p_doc||'-0000-4000-8000-000000000001')::uuid $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

create temp table card(v jsonb);
insert into card values ('{"document_number":{"value":"TI-41","confidence":0.8},"document_date":{"value":"2026-01-10","confidence":0.8},
  "valid_until":{"value":"2027-01-09","confidence":0.75},"amount":{"value":"1150.5","currency":"eur","confidence":0.6},"language":{"value":"en","confidence":0.7}}');
grant select on card to authenticated, anon;

set role authenticated;
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000001',true);

-- An empty invoice card: number, date, amount with its currency, language. No validity: an invoice has none.
do $$ declare r text[]; d public.documents; begin
  r := pg_temp.fill(1, (select v from card));
  if r is distinct from array['document_number','document_date','amount','language'] then raise exception 'invoice filled %', r; end if;
  d := pg_temp.doc(1);
  if d.document_number <> 'TI-41' or d.document_date <> date '2026-01-10' or d.valid_until is not null or d.amount <> 1150.50
     or d.currency_id <> (select id from public.currencies where code = 'EUR') or d.language <> 'en' then raise exception 'invoice card %', to_jsonb(d); end if;
  if (select array_agg(k order by k) from jsonb_object_keys(d.autofill) k) <> array['amount','document_date','document_number','language']
     or d.autofill #>> '{amount,value}' <> '1150.50 EUR' or (d.autofill #>> '{document_number,confidence}')::numeric <> 0.8
     or d.autofill #>> '{document_date,version_id}' <> 'ea510001-0000-4000-8000-000000000001' then raise exception 'invoice marks %', d.autofill; end if;
  -- A second reading never overwrites what is already there.
  r := pg_temp.fill(1, '{"document_number":{"value":"OTHER-2"},"document_date":{"value":"2026-02-01"},"amount":{"value":"5","currency":"USD"}}');
  if r <> '{}' or (pg_temp.doc(1)).document_number <> 'TI-41' then raise exception 'second reading %', r; end if;
end $$;

-- A certificate: the hand-typed number stays; the date and the validity are filled (the amount is read only from
-- invoices by the application, the function takes what it is given).
do $$ declare r text[]; d public.documents; begin
  r := pg_temp.fill(2, (select v from card));
  if r is distinct from array['document_date','valid_until','amount','language'] then raise exception 'certificate filled %', r; end if;
  d := pg_temp.doc(2);
  if d.document_number <> 'MANUAL-1' or d.valid_until <> date '2027-01-09' or d.autofill ? 'document_number' then raise exception 'certificate %', to_jsonb(d); end if;
  -- Validity before the document date is not written.
  r := pg_temp.fill(6, '{"valid_until":{"value":"2026-01-01"}}');
  if r <> '{}' or (pg_temp.doc(6)).valid_until is not null then raise exception 'validity before the date %', r; end if;
end $$;

-- Approved document, old version: nothing. A document without a reading: refused.
do $$ begin
  if pg_temp.fill(3, (select v from card)) <> '{}' or (pg_temp.doc(3)).document_number is not null then raise exception 'approved document filled'; end if;
  if pg_temp.fill(5, (select v from card), 1) <> '{}' or (pg_temp.doc(5)).document_number is not null then raise exception 'old version filled'; end if;
end $$;
select pg_temp.fails($q$select pg_temp.fill(4, (select v from card))$q$, 'ещё не распознан');
select pg_temp.fails($q$select pg_temp.fill(5, (select v from card), 2)$q$, 'ещё не распознан');
select pg_temp.fails($q$select public.autofill_document_card('ea509999-0000-4000-8000-000000000001','ea510001-0000-4000-8000-000000000001','{}')$q$, 'не найден');

-- Values that do not fit are skipped, never written.
select pg_temp.fails($q$select pg_temp.fill(7, '[]')$q$, 'Проверьте значения');
do $$ declare r text[]; begin
  r := pg_temp.fill(7, '{"document_number":{"value":"NO-DIGITS"},"document_date":{"value":"2026-02-31"},"valid_until":{"value":"01.01.2027"},
    "amount":{"value":"12,5","currency":"EUR"},"language":{"value":"de"}}');
  if r <> '{}' then raise exception 'bad values written %', r; end if;
  r := pg_temp.fill(7, '{"document_date":{"value":"1999-12-31"},"amount":{"value":"10","currency":"XXX"}}');
  if r <> '{}' or (pg_temp.doc(7)).autofill <> '{}' then raise exception 'out of range written %', r; end if;
end $$;

-- An employee changes a field: its mark goes, the others stay. A new currency drops the mark of the amount.
update public.documents set document_number = 'TI-41-A' where id = 'ea500001-0000-4000-8000-000000000001';
update public.documents set currency_id = (select id from public.currencies where code <> 'EUR' order by code limit 1) where id = 'ea500001-0000-4000-8000-000000000001';
do $$ declare d public.documents := pg_temp.doc(1); begin
  if d.autofill ? 'document_number' or d.autofill ? 'amount' or not d.autofill ? 'document_date' or not d.autofill ? 'language' then raise exception 'marks after edit %', d.autofill; end if;
end $$;
-- Saving the same values keeps the marks.
update public.documents set document_date = document_date, language = language where id = 'ea500001-0000-4000-8000-000000000001';
do $$ begin if not (pg_temp.doc(1)).autofill ? 'document_date' then raise exception 'mark lost on an unchanged save'; end if; end $$;
-- The marks are written only through the functions.
select pg_temp.fails($q$update public.documents set autofill = '{}' where id = 'ea500002-0000-4000-8000-000000000001'$q$, 'permission denied');

-- Rights: recognising needs source_documents.extract, «Проверено» needs documents.update.
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000002',true);
select pg_temp.fails($q$select pg_temp.fill(7, (select v from card))$q$, 'Нет права распознавать');
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select public.clear_document_autofill('ea500002-0000-4000-8000-000000000001')$q$, 'Нет права изменять');

-- «Проверено»: the marks go, the values stay, the check is in the audit log.
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000001',true);
select public.clear_document_autofill('ea500002-0000-4000-8000-000000000001');
do $$ declare d public.documents := pg_temp.doc(2); begin
  if d.autofill <> '{}' or d.valid_until <> date '2027-01-09' then raise exception 'after check %', to_jsonb(d); end if;
end $$;
select pg_temp.fails($q$select public.clear_document_autofill('ea509999-0000-4000-8000-000000000001')$q$, 'не найден');
reset role;
do $$ begin
  if (select count(*) from public.audit_log where entity_id = 'ea500001-0000-4000-8000-000000000001' and action = 'document_autofill') <> 1
     or (select count(*) from public.audit_log where entity_id = 'ea500002-0000-4000-8000-000000000001' and action = 'document_autofill_checked') <> 1 then
    raise exception 'audit log';
  end if;
end $$;

-- Without a login nothing runs.
set role anon;
select pg_temp.fails($q$select pg_temp.fill(1, (select v from card))$q$, 'permission denied');
select pg_temp.fails($q$select public.clear_document_autofill('ea500001-0000-4000-8000-000000000001')$q$, 'permission denied');
reset role;

do $$ begin raise notice 'document_autofill: all checks passed'; end $$;
rollback;
