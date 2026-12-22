-- Official rates of the National Bank (202612220200): what a load may add, who may load, and that a daily load does not
-- make every calculated cost stale: only a rate the calculation really uses does.
\set ON_ERROR_STOP 1
begin;

insert into auth.users(id,email,raw_user_meta_data) values
 ('e8000000-0000-4000-8000-000000000001','nb-director@test.local','{"full_name":"NB Director"}'),
 ('e8000000-0000-4000-8000-000000000002','nb-accountant@test.local','{"full_name":"NB Accountant"}'),
 ('e8000000-0000-4000-8000-000000000003','nb-logist@test.local','{"full_name":"NB Logist"}');
insert into public.user_roles(user_id,role_id) select u.id,r.id from (values
 ('e8000000-0000-4000-8000-000000000001'::uuid,'director'),('e8000000-0000-4000-8000-000000000002'::uuid,'accountant'),
 ('e8000000-0000-4000-8000-000000000003'::uuid,'logistics_manager')) u(id,code)
 join public.app_roles r on r.code=u.code;
create function pg_temp.cur(p_code text) returns uuid language sql stable as $$select id from public.currencies where code=p_code$$;
create function pg_temp.today() returns date language sql stable as $$select (now() at time zone 'Asia/Almaty')::date$$;
create function pg_temp.rate(p_code text,p_ago integer,p_rate numeric) returns jsonb language sql stable as $$
 select jsonb_build_array(jsonb_build_object('code',p_code,'rate_date',pg_temp.today()-p_ago,'rate',p_rate)) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm; end if;
  return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
grant execute on all functions in schema pg_temp to authenticated,service_role;
delete from public.exchange_rates;

-- 1. The button: an employee with finance.manage; an existing rate is kept and reported, never changed.
set role authenticated;
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000002',false);
do $$
declare v jsonb;
begin
 perform public.add_exchange_rate(pg_temp.cur('EUR'),pg_temp.cur('KZT'),500,'official','вручную',pg_temp.today()-1);
 v:=public.load_national_bank_rates(pg_temp.rate('EUR',0,600.1234567)||pg_temp.rate('RUB',0,6.5)||pg_temp.rate('EUR',1,501.2)||pg_temp.rate('RUB',1,6.4));
 assert v->>'added'='3' and v->>'same'='0', v::text;
 assert v->'different'=jsonb_build_array(jsonb_build_object('code','EUR','rate_date',pg_temp.today()-1,'saved',500.000000,'bank',501.2)), v::text;
 v:=public.load_national_bank_rates(pg_temp.rate('EUR',0,600.1234567)||pg_temp.rate('RUB',0,6.5));
 assert v->>'added'='0' and v->>'same'='2' and v->'different'='[]'::jsonb, 'a repeated load adds nothing: '||v::text;
end $$;
reset role;
do $$
begin
 assert (select count(*)=4 and bool_and(quote_currency_id=pg_temp.cur('KZT') and source='official') from public.exchange_rates);
 assert (select rate=500 and source_name='вручную' from public.exchange_rates where base_currency_id=pg_temp.cur('EUR') and rate_date=pg_temp.today()-1), 'the hand-entered rate stays';
 assert (select rate=600.123457 and source_name='Нацбанк РК' and created_by='e8000000-0000-4000-8000-000000000002'
  from public.exchange_rates where base_currency_id=pg_temp.cur('EUR') and rate_date=pg_temp.today());
end $$;

-- 2. Nothing but a published rate of a known currency gets in, and a bad entry adds none of the others.
set role authenticated;
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('EUR',5,480)||pg_temp.rate('EUR',-1,600))$q$,'в будущем');
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('EUR',5,480)||pg_temp.rate('XXX',5,600))$q$,'не заведена');
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('KZT',5,1))$q$,'не заведена');
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('EUR',5,0))$q$,'больше нуля');
select pg_temp.fails($q$select public.load_national_bank_rates('[{"code":"EUR","rate":500}]')$q$,'неполн');
select pg_temp.fails($q$select public.load_national_bank_rates('[]')$q$,'нет курсов');
select pg_temp.fails($q$select public.load_national_bank_rates('{"code":"EUR"}')$q$,'нет курсов');
select pg_temp.fails($q$select public.load_national_bank_rates(null)$q$,'нет курсов');
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000003',false);
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('EUR',5,480))$q$,'Нет права');
select pg_temp.fails($q$select public.run_national_bank_rates(pg_temp.rate('EUR',5,480))$q$,'permission denied');
select pg_temp.fails($q$select public.national_bank_rate_gaps(7)$q$,'permission denied');
reset role;
do $$ begin assert (select count(*)=4 from public.exchange_rates); end $$;

-- 3. The schedule: no employee stands behind it, so the author is empty; it asks only for the days that lack a rate.
select set_config('request.jwt.claim.sub','',false);
set role service_role;
do $$
declare v jsonb;
begin
 v:=public.national_bank_rate_gaps(3);
 assert v->'codes'='["EUR","RUB"]'::jsonb, v::text;
 assert v->'days'=jsonb_build_array(pg_temp.today()-2), v::text;
 v:=public.run_national_bank_rates(pg_temp.rate('EUR',2,499)||pg_temp.rate('RUB',2,6.3));
 assert v->>'added'='2', v::text;
 assert public.national_bank_rate_gaps(3)->'days'='[]'::jsonb;
end $$;
select pg_temp.fails($q$select public.national_bank_rate_gaps(0)$q$,'от 1 до 31');
select pg_temp.fails($q$select public.load_national_bank_rates(pg_temp.rate('EUR',5,480))$q$,'permission denied');
reset role;
do $$ begin
 assert (select count(*)=2 and bool_and(created_by is null) from public.exchange_rates where rate_date=pg_temp.today()-2);
 assert (select count(*)=2 from public.audit_log where entity_type='exchange_rates' and actor_user_id is null and (after_data->>'rate_date')::date=pg_temp.today()-2);
end $$;

-- 4. A bank rate on a day still wins over the official rate of the same day (rule of 202609272700, unchanged).
insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,rate_date,created_by)
values(pg_temp.cur('EUR'),pg_temp.cur('KZT'),610,'bank',pg_temp.today(),'e8000000-0000-4000-8000-000000000001');
do $$ begin assert (select rate=610 from private.finance_rate(pg_temp.cur('EUR'),pg_temp.cur('KZT'),pg_temp.today())); end $$;

-- 5. A calculated cost survives the daily load and still notices the rates it uses.
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',false);
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('e8100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'NB supplier','FI','NB-SUP');
insert into public.products(id,internal_sku,name,manufacturer_id,status)
select ('e8200000-0000-4000-8000-00000000000'||n)::uuid,'NB-'||n,jsonb_build_object('ru','Товар '||n),'e8100000-0000-4000-8000-000000000001','active' from generate_series(1,4) n;
insert into public.shipments(id,shipment_number,type,supplier_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by)
select ('e8300000-0000-4000-8000-00000000000'||n)::uuid,'NB-'||n,'import','e8100000-0000-4000-8000-000000000001',(select id from public.routes limit 1),
 (select id from public.process_templates where code='import_eu_kz' and version=1),pg_temp.cur('EUR'),
 (select id from public.warehouses where status='active' and not is_virtual order by code limit 1),'e8000000-0000-4000-8000-000000000001','e8000000-0000-4000-8000-000000000001'
from generate_series(1,4) n;
-- 1: euro goods with a declaration ten days ago; 2: euro goods without one; 3: goods priced in tenge; 4: goods cost entered as an expense
insert into public.shipment_items(id,shipment_id,product_id,uom,ordered_quantity,received_quantity,unit_price,currency_id)
select ('e8600000-0000-4000-8000-00000000000'||n)::uuid,('e8300000-0000-4000-8000-00000000000'||n)::uuid,('e8200000-0000-4000-8000-00000000000'||n)::uuid,'piece',10,10,2,
 pg_temp.cur(case when n=3 then 'KZT' else 'EUR' end) from generate_series(1,4) n;
insert into public.expenses(id,shipment_id,expense_type,amount,currency_id,incurred_at,is_planned,status,created_by)
values('e8700000-0000-4000-8000-000000000001','e8300000-0000-4000-8000-000000000004','goods_cost',9000,pg_temp.cur('KZT'),pg_temp.today()-3,false,'allocated','e8000000-0000-4000-8000-000000000001');
insert into public.expense_allocations(expense_id,shipment_item_id,allocation_method,allocation_share,allocated_amount,currency_id,created_by)
values('e8700000-0000-4000-8000-000000000001','e8600000-0000-4000-8000-000000000004','by_quantity',1,9000,pg_temp.cur('KZT'),'e8000000-0000-4000-8000-000000000001');
insert into public.documents(id,document_type_id,title,document_date,status,uploaded_by)
select 'e8800000-0000-4000-8000-000000000001',id,'Декларация',pg_temp.today()-10,'approved','e8000000-0000-4000-8000-000000000001' from public.document_types where code='customs_declaration';
insert into public.document_links(document_id,entity_type,entity_id,created_by)
values('e8800000-0000-4000-8000-000000000001','shipment','e8300000-0000-4000-8000-000000000001','e8000000-0000-4000-8000-000000000001');
insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,rate_date,created_by)
values(pg_temp.cur('EUR'),pg_temp.cur('KZT'),480,'official',pg_temp.today()-12,'e8000000-0000-4000-8000-000000000001');
delete from public.exchange_rates where rate_date=pg_temp.today();

select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',false);
set role authenticated;
select public.calculate_shipment_cost(('e8300000-0000-4000-8000-00000000000'||n)::uuid,pg_temp.cur('KZT')) from generate_series(1,4) n;
reset role;
do $$ begin
 assert (select i.goods_rate=480 and i.goods_rate_date=pg_temp.today()-10 from public.cost_calculation_items i where shipment_item_id='e8600000-0000-4000-8000-000000000001');
end $$;
-- the next morning's load
select set_config('request.jwt.claim.sub','',false);
set role service_role;
select public.run_national_bank_rates(pg_temp.rate('EUR',0,602)||pg_temp.rate('RUB',0,6.6));
reset role;
select set_config('request.jwt.claim.sub','e8000000-0000-4000-8000-000000000001',false);
set role authenticated;
select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id in
 ('e8300000-0000-4000-8000-000000000001','e8300000-0000-4000-8000-000000000003','e8300000-0000-4000-8000-000000000004');
select pg_temp.fails($q$select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id='e8300000-0000-4000-8000-000000000002'$q$,'предварительный');
-- a rate that arrives later for the day of the declaration is the one the cost must use
select public.calculate_shipment_cost('e8300000-0000-4000-8000-000000000001',pg_temp.cur('KZT'));
select public.load_national_bank_rates(pg_temp.rate('EUR',10,490));
select pg_temp.fails($q$select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id='e8300000-0000-4000-8000-000000000001' and version_number=2$q$,'После расчёта изменились');
select public.calculate_shipment_cost('e8300000-0000-4000-8000-000000000001',pg_temp.cur('KZT'));
select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id='e8300000-0000-4000-8000-000000000001' and version_number=3;
reset role;
do $$ begin
 assert (select i.goods_rate=490 from public.cost_calculation_items i join public.cost_calculations c on c.id=i.calculation_id where c.shipment_id='e8300000-0000-4000-8000-000000000001' and c.status='approved');
end $$;
-- a planned expense is compared at its own rate: a new rate for it is noticed too
insert into public.expenses(shipment_id,expense_type,amount,currency_id,incurred_at,is_planned,status,created_by)
values('e8300000-0000-4000-8000-000000000003','transport',100,pg_temp.cur('EUR'),pg_temp.today()-20,true,'confirmed','e8000000-0000-4000-8000-000000000001');
set role authenticated;
select public.calculate_shipment_cost('e8300000-0000-4000-8000-000000000003',pg_temp.cur('KZT'));
select public.load_national_bank_rates(pg_temp.rate('EUR',21,470));
select pg_temp.fails($q$select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id='e8300000-0000-4000-8000-000000000003' and version_number=2$q$,'После расчёта изменились');
reset role;
-- declarations with different dates: no crash inside the comparison, the change itself is reported
insert into public.documents(id,document_type_id,title,document_date,status,uploaded_by)
select 'e8800000-0000-4000-8000-000000000002',id,'Вторая декларация',pg_temp.today()-9,'approved','e8000000-0000-4000-8000-000000000001' from public.document_types where code='customs_declaration';
set role authenticated;
select public.calculate_shipment_cost('e8300000-0000-4000-8000-000000000001',pg_temp.cur('KZT'));
reset role;
insert into public.document_links(document_id,entity_type,entity_id,created_by)
values('e8800000-0000-4000-8000-000000000002','shipment','e8300000-0000-4000-8000-000000000001','e8000000-0000-4000-8000-000000000001');
set role authenticated;
select pg_temp.fails($q$select public.approve_shipment_cost(id) from public.cost_calculations where shipment_id='e8300000-0000-4000-8000-000000000001' and version_number=4$q$,'После расчёта изменились');
reset role;
rollback;
\echo 'National Bank rates: loading, rights and cost staleness checks passed'
