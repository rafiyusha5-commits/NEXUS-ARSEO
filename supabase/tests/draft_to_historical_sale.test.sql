\set ON_ERROR_STOP 1
begin;
set local timezone='UTC';
\ir fixtures/historical_sales.sql
-- A second administrator, so the first one can be disabled in a test.
insert into auth.users(id,email,raw_user_meta_data) values
 ('ae010000-0000-4000-8000-000000000003','draft-second-admin@example.invalid','{"full_name":"Second test admin"}');
insert into public.user_roles(user_id,role_id)
 select 'ae010000-0000-4000-8000-000000000003',id from public.app_roles where code='administrator';
-- An ordinary draft entered before, whose goods left 30 days ago (synthetic data only).
set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
insert into tests.historical_context select 'sale',public.create_customer_order(
 'af110000-0000-4000-8000-000000000002',null,'af210000-0000-4000-8000-000000000001',
 current_date+1,(select id from tests.historical_context where k='currency'),null),null;
insert into tests.historical_context select 'item',public.add_customer_order_item(id,
 'af310000-0000-4000-8000-000000000001',10,'piece',10,80,'Синтетическая цена теста'),null from tests.historical_context where k='sale';
reset role;
update public.sales set sale_date=private.business_today()-40,planned_shipment_date=private.business_today()-30
 where id=(select id from tests.historical_context where k='sale');
insert into tests.historical_context values ('plan',null,private.business_today()-30);
create function pg_temp.convert(req uuid default 'ae610000-0000-4000-8000-000000000001',ref text default 'INV-DRAFT-01',
 reason text default 'Товар отгружен по накладной, черновик не был проведён',expected date default null) returns uuid
language sql as $$ select public.convert_draft_to_historical_sale((select id from tests.historical_context where k='sale'),req,
 coalesce(expected,(select d from tests.historical_context where k='plan')),ref,reason) $$;
create function pg_temp.snapshot() returns jsonb language sql as $$
 select jsonb_build_object('sales',(select jsonb_agg(to_jsonb(s) order by id) from public.sales s),
 'items',(select jsonb_agg(to_jsonb(i) order by id) from public.sale_items i),
 'reserves',(select jsonb_agg(to_jsonb(r) order by id) from public.inventory_reservations r),
 'movements',(select jsonb_agg(to_jsonb(m) order by id) from public.inventory_movements m),
 'balances',(select jsonb_agg(to_jsonb(b) order by id) from public.inventory_balances b),
 'conversions',(select jsonb_agg(to_jsonb(c) order by id) from public.sale_historical_conversions c))
$$;
create temp table baseline as select pg_temp.snapshot() snapshot;
grant select on baseline to authenticated;
do $$begin
 assert not has_function_privilege('anon','public.convert_draft_to_historical_sale(uuid,uuid,date,text,text)','execute');
 assert not has_function_privilege('service_role','public.convert_draft_to_historical_sale(uuid,uuid,date,text,text)','execute');
 assert has_function_privilege('authenticated','public.convert_draft_to_historical_sale(uuid,uuid,date,text,text)','execute');
 assert not has_table_privilege('authenticated','public.sale_historical_conversions','insert,update,delete');
end$$;

-- Only an active administrator with sales and stock rights; the director is refused.
set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000002',true);
select pg_temp.historical_reject('select pg_temp.convert()','администратор');
select set_config('request.jwt.claim.sub','',true);
select pg_temp.historical_reject('select pg_temp.convert()','администратор');
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
select pg_temp.historical_reject($q$select pg_temp.convert(ref=>' ')$q$,'основание');
select pg_temp.historical_reject($q$select pg_temp.convert(ref=>repeat('x',201))$q$,'основание');
select pg_temp.historical_reject($q$select pg_temp.convert(reason=>repeat('x',501))$q$,'причину');
select pg_temp.historical_reject($q$select pg_temp.convert(req=>null)$q$,'Обновите');
select pg_temp.historical_reject($q$select pg_temp.convert(expected=>current_date-31)$q$,'уже изменилась');
reset role;
do $$declare permission_code text;begin
 foreach permission_code in array array['sales.view','sales.manage','sales.reserve','inventory.view','inventory.move'] loop
  insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
   select 'af010000-0000-4000-8000-000000000001',id,'deny','test','af010000-0000-4000-8000-000000000001' from public.permissions where code=permission_code;
  perform pg_temp.historical_reject('select pg_temp.convert()','администратор');
  delete from public.user_permission_overrides where user_id='af010000-0000-4000-8000-000000000001';
 end loop;
end$$;
savepoint disabled;
update public.profiles set is_active=false where id='af010000-0000-4000-8000-000000000001';
select pg_temp.historical_reject('select pg_temp.convert()','администратор');
rollback to disabled;
savepoint disabled;
update public.user_roles set expires_at=clock_timestamp()-interval '1 second' where user_id='af010000-0000-4000-8000-000000000001';
select pg_temp.historical_reject('select pg_temp.convert()','администратор');
rollback to disabled;
-- Today and future dates go the ordinary way.
savepoint dates;
update public.sales set planned_shipment_date=private.business_today() where id=(select id from tests.historical_context where k='sale');
select pg_temp.historical_reject($q$select pg_temp.convert(expected=>private.business_today())$q$,'прошедшая');
rollback to dates;
-- Not a draft, or a draft with a reservation: refused.
savepoint states;
do $$declare st text;begin
 foreach st in array array['reserved','confirmed','shipped','cancelled'] loop
  update public.sales set status=st where id=(select id from tests.historical_context where k='sale');
  perform pg_temp.historical_reject('select pg_temp.convert(req=>gen_random_uuid())','черновик');
 end loop;
 update public.sales set status='draft' where id=(select id from tests.historical_context where k='sale');
end$$;
rollback to states;
savepoint reserved;
set local role authenticated;
select public.reserve_customer_order_item_fefo(id) from tests.historical_context where k='item';
reset role;
update public.sales set status='draft' where id=(select id from tests.historical_context where k='sale');
select pg_temp.historical_reject('select pg_temp.convert(req=>gen_random_uuid())','резерв');
rollback to reserved;
do $$begin assert pg_temp.snapshot()=(select snapshot from baseline),'Denied attempts changed data';end$$;

-- Conducted: the same number, lines and prices; the date of the draft becomes the dispatch date.
set local role authenticated;
do $$begin assert pg_temp.convert()=(select id from tests.historical_context where k='sale');end$$;
do $$begin assert pg_temp.convert()=(select id from tests.historical_context where k='sale'),'Retry returns the same order';end$$;
select pg_temp.historical_reject($q$select pg_temp.convert(reason=>'Другие данные запроса')$q$,'другие данные');
select pg_temp.historical_reject($q$select pg_temp.convert(req=>gen_random_uuid())$q$,'обычный черновик');
reset role;
do $$declare before_row jsonb; after_row jsonb; before_all jsonb; after_all jsonb;begin
 select snapshot into before_all from baseline;after_all:=pg_temp.snapshot();
 assert before_all-array['sales','conversions']=after_all-array['sales','conversions'],'Conversion changed lines or stock';
 select x into before_row from jsonb_array_elements(before_all->'sales') x where x->>'id'=(select id::text from tests.historical_context where k='sale');
 select to_jsonb(s) into after_row from public.sales s where id=(select id from tests.historical_context where k='sale');
 assert before_row-array['historical_shipment_date','historical_reference','historical_reason','historical_request_id','sale_date','updated_at']
  =after_row-array['historical_shipment_date','historical_reference','historical_reason','historical_request_id','sale_date','updated_at'],'Conversion changed other sale fields';
 assert (after_row->>'historical_shipment_date')::date=private.business_today()-30 and (after_row->>'sale_date')::date=private.business_today()-30
  and (after_row->>'planned_shipment_date')::date=private.business_today()-30 and after_row->>'status'='draft'
  and after_row->>'historical_reference'='INV-DRAFT-01' and (after_row->>'historical_request_id')::uuid='ae610000-0000-4000-8000-000000000001';
 assert (select count(*)=1 from public.sale_historical_conversions where sale_id=(select id from tests.historical_context where k='sale')
  and id='ae610000-0000-4000-8000-000000000001' and previous_sale_date=private.business_today()-40 and shipment_date=private.business_today()-30
  and converted_by='af010000-0000-4000-8000-000000000001' and converted_at is not null),'Conversion is recorded once with the previous order date';
end$$;
-- The same document of the same customer cannot be conducted twice.
savepoint duplicate;
set local role authenticated;
insert into tests.historical_context select 'second',public.create_customer_order(
 'af110000-0000-4000-8000-000000000002',null,'af210000-0000-4000-8000-000000000001',
 current_date+1,(select id from tests.historical_context where k='currency'),null),null;
reset role;
update public.sales set sale_date=private.business_today()-20,planned_shipment_date=private.business_today()-20
 where id=(select id from tests.historical_context where k='second');
insert into tests.historical_context values ('second-day',null,private.business_today()-20);
set local role authenticated;
select pg_temp.historical_reject($q$select public.convert_draft_to_historical_sale((select id from tests.historical_context where k='second'),
 gen_random_uuid(),(select d from tests.historical_context where k='second-day'),' inv-draft-01 ','Повтор документа')$q$,'уже существует');
rollback to savepoint duplicate;
-- The director sees the record; nobody writes it directly.
set local role authenticated;
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000002',true);
do $$begin assert (select count(*)=1 from public.sale_historical_conversions);end$$;
select pg_temp.historical_reject($q$update public.sale_historical_conversions set reason='x'$q$,'permission denied');
select pg_temp.historical_reject($q$select pg_temp.convert()$q$,'администратор');

-- Then the historical path: FEFO skips the lot received after the date, OSG is taken on the date, dispatch keeps the date.
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
select public.reserve_customer_order_item_fefo(id) from tests.historical_context where k='item';
do $$begin
 assert (select count(*)=1 and min(batch_id::text)='af410000-0000-4000-8000-000000000001' and min(remaining_shelf_life_pct)=82.5
  from public.inventory_reservations where sale_item_id=(select id from tests.historical_context where k='item') and status='active'),'FEFO uses the historical date';
end$$;
select public.confirm_customer_order(id) from tests.historical_context where k='sale';
select public.fulfill_customer_order(id) from tests.historical_context where k='sale';
reset role;
do $$declare s public.sales;begin
 select * into s from public.sales where id=(select id from tests.historical_context where k='sale');
 assert s.status='shipped' and private.business_date(s.shipped_at)=private.business_today()-30 and s.shipped_recorded_at>=transaction_timestamp();
 assert exists(select 1 from private.customer_ledger(s.customer_id) where kind='shipment' and ref_id=s.id
  and entry_date=private.business_today()-30 and amount=100),'Receivables use the dispatch date';
 assert (select count(*)=1 and sum(quantity)=10 from public.inventory_movements where sale_id=s.id and movement_type='issue');
end$$;
rollback;
