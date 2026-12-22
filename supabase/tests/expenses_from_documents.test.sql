-- 202612210100: an expense from a document of the shipment is created confirmed by anyone who may create expenses
-- (logistics included), only with a document of this shipment, once per document and type; «Не расход» hides the
-- proposal. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('ed000000-0000-4000-8000-000000000001','efd-logist@test.local','{"full_name":"EFD Logist"}'),
 ('ed000000-0000-4000-8000-000000000002','efd-marketer@test.local','{"full_name":"EFD Marketer"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('ed000000-0000-4000-8000-000000000001','logistics_specialist'),('ed000000-0000-4000-8000-000000000002','marketer'))u(id,code)
 join public.app_roles r on r.code=u.code;
insert into public.counterparties(id,roles,legal_name,country,tax_id,status) values
 ('ed100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'EFD supplier','FI','EFD-S','active'),
 ('ed100000-0000-4000-8000-000000000002',array['carrier'],'EFD carrier','KZ','EFD-C','active');

set session_replication_role=replica;
-- Shipment A with one vehicle, shipment B.
insert into public.shipments(id,shipment_number,type,supplier_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by,status)
select s.id::uuid,s.num,'import','ed100000-0000-4000-8000-000000000001',(select id from public.routes limit 1),
 (select id from public.process_templates where code='import_eu_kz' order by version desc limit 1),(select id from public.currencies where code='EUR'),
 (select id from public.warehouses where code='AKT'),'ed000000-0000-4000-8000-000000000001','ed000000-0000-4000-8000-000000000001','planning'
from (values ('ed300000-0000-4000-8000-00000000000a','EFD-A'),('ed300000-0000-4000-8000-00000000000b','EFD-B')) s(id,num);
insert into public.shipment_transports(id,shipment_id,sequence_no) values
 ('ed310000-0000-4000-8000-0000000000a1','ed300000-0000-4000-8000-00000000000a',1);
-- 1 transport order of vehicle 1 of A, 2 customs declaration of A, 3 payment invoice of B, 4 archived act of A.
insert into public.documents(id,document_type_id,title,status,source,uploaded_by,current_version,archived_at,archived_by,archive_reason)
select ('ed50000'||n||'-0000-4000-8000-000000000001')::uuid,(select id from public.document_types where code=c),'EFD '||c,'uploaded','manual_upload',
 'ed000000-0000-4000-8000-000000000001',1,case when n=4 then now() end,case when n=4 then 'ed000000-0000-4000-8000-000000000001'::uuid end,case when n=4 then 'synthetic' end
from (values (1,'transport_order'),(2,'customs_declaration'),(3,'payment_invoice'),(4,'act')) v(n,c);
insert into public.document_links(document_id,entity_type,entity_id,created_by) values
 ('ed500001-0000-4000-8000-000000000001','shipment_transport','ed310000-0000-4000-8000-0000000000a1','ed000000-0000-4000-8000-000000000001'),
 ('ed500002-0000-4000-8000-000000000001','shipment','ed300000-0000-4000-8000-00000000000a','ed000000-0000-4000-8000-000000000001'),
 ('ed500003-0000-4000-8000-000000000001','shipment','ed300000-0000-4000-8000-00000000000b','ed000000-0000-4000-8000-000000000001'),
 ('ed500004-0000-4000-8000-000000000001','shipment','ed300000-0000-4000-8000-00000000000a','ed000000-0000-4000-8000-000000000001');
set session_replication_role=origin;

create function pg_temp.expect_error(p_sql text,p_message text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not like '%'||p_message||'%' then raise exception 'expected «%», got «%»',p_message,sqlerrm; end if;
    return;
  end;
  raise exception 'expected «%», nothing raised',p_message;
end $$;
create function pg_temp.add(p_document text,p_type text,p_shipment text default 'ed300000-0000-4000-8000-00000000000a') returns uuid language sql as $$
  select public.create_confirmed_expense(p_shipment::uuid,p_type,'ed100000-0000-4000-8000-000000000002',100,(select id from public.currencies where code='EUR'),
    date '2026-12-05',false,p_document::uuid,' synthetic ') $$;
grant execute on function pg_temp.add(text,text,text) to authenticated;
grant execute on function pg_temp.expect_error(text,text) to authenticated;

set role authenticated;
-- 1. Without finance.draft / finance.manage nothing is created.
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_error($q$select pg_temp.add('ed500001-0000-4000-8000-000000000001','transport')$q$,'Нет права создавать расходы');
select pg_temp.expect_error($q$select public.skip_expense_document('ed500001-0000-4000-8000-000000000001','transport')$q$,'Нет права');

-- 2. A logist creates a confirmed actual expense from the transport order of a vehicle of the shipment.
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000001',true);
select pg_temp.add('ed500001-0000-4000-8000-000000000001','transport');
reset role;
do $$declare e record;begin
  select * into e from public.expenses where document_id='ed500001-0000-4000-8000-000000000001';
  if e.status<>'confirmed' or e.is_planned or e.confirmed_by<>'ed000000-0000-4000-8000-000000000001' or e.confirmed_at is null
     or e.created_by<>'ed000000-0000-4000-8000-000000000001' or e.notes<>'synthetic' or e.amount<>100 then
    raise exception 'case 2: % % % %',e.status,e.is_planned,e.confirmed_by,e.notes;
  end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000001',true);

-- 3. The same document and type again: refused; a document of another shipment or an archived one: refused.
select pg_temp.expect_error($q$select pg_temp.add('ed500001-0000-4000-8000-000000000001','transport')$q$,'такой расход уже есть');
select pg_temp.expect_error($q$select pg_temp.add('ed500003-0000-4000-8000-000000000001','other')$q$,'Документ не относится к этой поставке');
select pg_temp.expect_error($q$select pg_temp.add('ed500004-0000-4000-8000-000000000001','other')$q$,'Документ не относится к этой поставке');
select pg_temp.add('ed500003-0000-4000-8000-000000000001','other','ed300000-0000-4000-8000-00000000000b');
-- 4. A declaration carries a duty and a VAT expense; goods cost needs the purchase prices; a bad amount is refused.
select pg_temp.add('ed500002-0000-4000-8000-000000000001','customs_duty');
select pg_temp.add('ed500002-0000-4000-8000-000000000001','tax');
select pg_temp.expect_error($q$select public.create_confirmed_expense('ed300000-0000-4000-8000-00000000000a','transport',null,0,(select id from public.currencies where code='EUR'),current_date,false,null,null)$q$,'Проверьте сумму');
select pg_temp.expect_error($q$select public.create_confirmed_expense('ed300000-0000-4000-8000-00000000000a','transport',null,5,null,current_date,false,null,null)$q$,'Выберите валюту');
-- An expense without a document and a planned one.
select public.create_confirmed_expense('ed300000-0000-4000-8000-00000000000a','logistics',null,7,(select id from public.currencies where code='EUR'),current_date,true,null,null);
reset role;
do $$begin
  if (select count(*) from public.expenses where shipment_id='ed300000-0000-4000-8000-00000000000a' and status='confirmed')<>4 then raise exception 'case 4: count'; end if;
  if not (select is_planned from public.expenses where shipment_id='ed300000-0000-4000-8000-00000000000a' and expense_type='logistics') then raise exception 'case 4: planned'; end if;
end$$;

-- 5. A cancelled expense frees the document: the same type can be created again.
update public.expenses set status='cancelled',cancelled_at=now(),cancelled_by='ed000000-0000-4000-8000-000000000001',cancellation_reason='synthetic' where document_id='ed500002-0000-4000-8000-000000000001' and expense_type='tax';
set role authenticated;
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000001',true);
select pg_temp.add('ed500002-0000-4000-8000-000000000001','tax');

-- 6. «Не расход»: idempotent, a known type, not an archived document; the logist reads it, the marketer does not.
select public.skip_expense_document('ed500002-0000-4000-8000-000000000001','other');
select public.skip_expense_document('ed500002-0000-4000-8000-000000000001','other');
select pg_temp.expect_error($q$select public.skip_expense_document('ed500002-0000-4000-8000-000000000001','salary')$q$,'Проверьте вид расхода');
select pg_temp.expect_error($q$select public.skip_expense_document('ed500004-0000-4000-8000-000000000001','other')$q$,'Документ не найден');
do $$begin if (select count(*) from public.expense_document_skips)<>1 then raise exception 'case 6: logist reads %',(select count(*) from public.expense_document_skips); end if; end$$;
select pg_temp.expect_error($q$insert into public.expense_document_skips(document_id,expense_type) values('ed500001-0000-4000-8000-000000000001','transport')$q$,'permission denied');
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000002',true);
do $$begin if (select count(*) from public.expense_document_skips)<>0 then raise exception 'case 6: marketer reads skips'; end if; end$$;
reset role;
do $$begin
  if (select skipped_by from public.expense_document_skips)<>'ed000000-0000-4000-8000-000000000001' then raise exception 'case 6: skipped_by'; end if;
end$$;

-- 7. The draft flow of the assistant is unchanged: create_expense still makes a draft.
set role authenticated;
select set_config('request.jwt.claim.sub','ed000000-0000-4000-8000-000000000001',true);
select public.create_expense('ed300000-0000-4000-8000-00000000000b','transport',null,3,(select id from public.currencies where code='EUR'),current_date,false,null,null);
reset role;
do $$begin
  if (select status from public.expenses where shipment_id='ed300000-0000-4000-8000-00000000000b' and expense_type='transport')<>'draft' then raise exception 'case 7'; end if;
end$$;

rollback;
