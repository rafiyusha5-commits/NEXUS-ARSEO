-- Files attached to a customer order (202612090100, owner decision 09.12.2026). Synthetic data only; rolled back.
\set ON_ERROR_STOP 1
begin;
set local timezone='UTC';
\ir fixtures/historical_sales.sql

create function pg_temp.expect_error(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected error "%" but statement succeeded: %', p_pattern, p_sql using errcode = 'P0099';
exception
  when sqlstate 'P0099' then raise;
  when others then
    if sqlerrm !~* p_pattern then raise exception 'expected error "%" but got "%"', p_pattern, sqlerrm using errcode = 'P0099'; end if;
end $$;

-- An order of the synthetic customer, entered by the administrator.
set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
insert into tests.historical_context select 'sale',public.create_customer_order(
 'af110000-0000-4000-8000-000000000002',null,'af210000-0000-4000-8000-000000000001',
 current_date+1,(select id from tests.historical_context where k='currency'),null),null;
reset role;

-- A registered document (as the owner of the database: the upload itself is tested in documents_rls).
insert into public.documents(id,document_type_id,title,uploaded_by)
 select v.id::uuid,t.id,v.title,'af010000-0000-4000-8000-000000000001'
 from (values ('af910000-0000-4000-8000-000000000001','Накладная 1 · синтетический заказ'),
              ('af910000-0000-4000-8000-000000000002','ЭСФ 1 · синтетический заказ')) v(id,title)
 cross join public.document_types t where t.code='waybill';

do $$begin
 assert (select count(*) from public.document_types where code in ('esf','payment_invoice','act') and category='commercial' and is_active)=3,
  'the order kinds exist';
 assert pg_get_constraintdef((select oid from pg_constraint where conname='document_links_entity_type_check'))
  ~ 'customer_return.*sale', 'the link type sale is allowed and the old ones are kept';
 assert (select prosecdef from pg_proc where oid='private.validate_document_link_target()'::regprocedure)=false,
  'the check runs with the rights of the employee';
end$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
-- A visible order is accepted.
insert into public.document_links(document_id,entity_type,entity_id,link_role)
 select 'af910000-0000-4000-8000-000000000001','sale',id,'primary' from tests.historical_context where k='sale';
-- An order that does not exist is not.
select pg_temp.expect_error($$insert into public.document_links(document_id,entity_type,entity_id)
 values ('af910000-0000-4000-8000-000000000001','sale','af990000-0000-4000-8000-000000000001')$$,'не найден');
-- The same order twice is not.
select pg_temp.expect_error($$insert into public.document_links(document_id,entity_type,entity_id)
 select 'af910000-0000-4000-8000-000000000001','sale',id from tests.historical_context where k='sale'$$,'document_links_active_unique');
-- Other link types still work as before.
select pg_temp.expect_error($$insert into public.document_links(document_id,entity_type,entity_id)
 values ('af910000-0000-4000-8000-000000000001','batch','af990000-0000-4000-8000-000000000001')$$,'entity_type_check|Недопустимый тип');
reset role;

do $$begin
 assert (select count(*) from public.document_links l join tests.historical_context c on c.k='sale' and c.id=l.entity_id
         where l.entity_type='sale' and l.removed_at is null)=1, 'one link to the order';
end$$;

-- Without the right to see orders the order is not found, even for a document the employee may link.
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'af010000-0000-4000-8000-000000000001',id,'deny','test','af010000-0000-4000-8000-000000000001' from public.permissions where code='sales.view';
set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($$insert into public.document_links(document_id,entity_type,entity_id,link_role)
 select 'af910000-0000-4000-8000-000000000002','sale',id,'related' from tests.historical_context where k='sale'$$,'не найден');
reset role;
delete from public.user_permission_overrides where user_id='af010000-0000-4000-8000-000000000001';
\echo sale_documents: all checks passed
rollback;
-- Applying the migration again changes nothing: scripts/test-db.sh applies it twice (in order and after the re-applied
-- document migration), and the checks above run after the second time.
