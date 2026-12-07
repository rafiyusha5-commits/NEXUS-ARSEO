-- 202612071400: customers who stopped ordering. Synthetic customers with order days around today, the usual interval
-- (median of the last intervals) against the days since the last order, drafts, cancelled orders, several orders of a
-- day, an order without a rate, an archived customer; the tile of the executive dashboard against the list; rights.
-- Hand calculations next to every check. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('c9000000-0000-4000-8000-000000000001','rhythm-director@example.invalid','{"full_name":"Директор ритма"}'),
 ('c9000000-0000-4000-8000-000000000002','rhythm-manager@example.invalid','{"full_name":"Менеджер ритма"}'),
 ('c9000000-0000-4000-8000-000000000003','rhythm-nocustomers@example.invalid','{"full_name":"Без клиентов"}'),
 ('c9000000-0000-4000-8000-000000000004','rhythm-logistics@example.invalid','{"full_name":"Логист"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('c9000000-0000-4000-8000-000000000001','director'),('c9000000-0000-4000-8000-000000000002','commercial_director'),
 ('c9000000-0000-4000-8000-000000000003','director'),('c9000000-0000-4000-8000-000000000004','logistics_specialist')) u(id,code)
 join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'c9000000-0000-4000-8000-000000000001',id,'allow','rhythm test','c9000000-0000-4000-8000-000000000001'
   from public.permissions where code in ('sales.view','customers.view');
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'c9000000-0000-4000-8000-000000000003',id,'deny','No customers','c9000000-0000-4000-8000-000000000001'
   from public.permissions where code='customers.view';
insert into public.counterparties(id,roles,legal_name,short_name,country,status) values
 ('c9100000-0000-4000-8000-000000000001',array['customer'],'ТОО Регулярный','Регулярный','KZ','active'),
 ('c9100000-0000-4000-8000-000000000002',array['customer'],'ТОО Задерживается','Задерживается','KZ','active'),
 ('c9100000-0000-4000-8000-000000000003',array['customer'],'ТОО Перестал','Перестал','KZ','active'),
 ('c9100000-0000-4000-8000-000000000004',array['customer'],'ТОО Ежедневный','Ежедневный','KZ','active'),
 ('c9100000-0000-4000-8000-000000000005',array['customer'],'ТОО Два заказа','Два заказа','KZ','active'),
 ('c9100000-0000-4000-8000-000000000006',array['customer'],'ТОО Черновик','Черновик','KZ','active'),
 ('c9100000-0000-4000-8000-000000000007',array['customer'],'ТОО Архивный','Архивный','KZ','archived'),
 ('c9100000-0000-4000-8000-000000000008',array['customer'],'ТОО Сеть магазинов','Сеть','KZ','active'),
 ('c9100000-0000-4000-8000-000000000009',array['customer'],'Euro customer','Евро без курса','RU','active'),
 ('c9100000-0000-4000-8000-000000000010',array['customer'],'ТОО Неровный','Неровный','KZ','active'),
 ('c9200000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Rhythm supplier',null,'FI','active');
insert into public.products(id,internal_sku,name,manufacturer_id,status)
 values ('c9300000-0000-4000-8000-000000000001','RH-P','{"ru":"Товар ритма"}','c9200000-0000-4000-8000-000000000001','active');
-- An order of a customer on a day (days before today) for an amount in a currency, by an employee, in a status.
create function pg_temp.order_on(p_customer int,p_days int,p_amount numeric,p_status text default 'shipped',p_currency text default 'KZT',
  p_by uuid default 'c9000000-0000-4000-8000-000000000002') returns void language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
 insert into public.sales(id,sale_number,customer_id,warehouse_id,sale_date,planned_shipment_date,currency_id,status,created_by,created_at)
 values (v_id,'RH-'||p_customer||'-'||p_days||'-'||left(v_id::text,4),format('c9100000-0000-4000-8000-%s',lpad(p_customer::text,12,'0'))::uuid,
         (select id from public.warehouses where status='active' and not is_virtual order by code limit 1),current_date-p_days,current_date-p_days,
         (select id from public.currencies where code=p_currency),p_status,p_by,now()-make_interval(days=>p_days));
 insert into public.sale_items(sale_id,product_id,quantity,uom,unit_price) values (v_id,'c9300000-0000-4000-8000-000000000001',10,'piece',p_amount/10);
end $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.row(p jsonb,p_customer text) returns jsonb language sql immutable as $$
 select r from jsonb_array_elements(p->'rows') r where r->>'customer'=p_customer $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1 Регулярный: every 7 days, 70..7 days ago, 100 000 each; a cancelled order yesterday and a draft long ago do not count.
select pg_temp.order_on(1,d,100000) from generate_series(7,70,7) d;
select pg_temp.order_on(1,1,999999,'cancelled');
-- 2 Задерживается: every 14 days, 112..28 days ago, 280 000; the last order by the director.
select pg_temp.order_on(2,d,280000) from generate_series(42,112,14) d;
select pg_temp.order_on(2,28,280000,'confirmed','KZT','c9000000-0000-4000-8000-000000000001');
-- 3 Перестал: every 10 days, 150..110 days ago, 50 000.
select pg_temp.order_on(3,d,50000) from generate_series(110,150,10) d;
-- 4 Ежедневный: 5, 4, 3 days ago.
select pg_temp.order_on(4,d,1000) from generate_series(3,5) d;
-- 5 Два заказа: 200 and 100 days ago.
select pg_temp.order_on(5,d,1000) from (values (200),(100)) v(d);
-- 6 Черновик: every 14 days, 100..58 days ago (would have stopped), but a draft was started two days ago.
select pg_temp.order_on(6,d,1000) from generate_series(58,100,14) d;
select pg_temp.order_on(6,2,1000,'draft');
-- 7 Архивный: stopped long ago, archived.
select pg_temp.order_on(7,d,1000) from generate_series(300,320,10) d;
-- 8 Сеть: two store orders 30 days ago (60 000 + 40 000), one order 20 and 10 days ago (100 000).
select pg_temp.order_on(8,30,60000); select pg_temp.order_on(8,30,40000);
select pg_temp.order_on(8,d,100000) from (values (20),(10)) v(d);
-- 9 Евро без курса: every 7 days, 60..46 days ago, in EUR without an official rate on those days.
select pg_temp.order_on(9,d,1000,'shipped','EUR') from (values (60),(53),(46)) v(d);
delete from public.exchange_rates where source='official' and rate_date between current_date-67 and current_date-46
  and base_currency_id=(select id from public.currencies where code='EUR');
-- 10 Неровный: 71, 31, 25, 20 days ago: intervals 40, 6, 5 -> the median 6 (the mean would be 17).
select pg_temp.order_on(10,d,10000) from (values (71),(31),(25),(20)) v(d);

select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$
declare v jsonb := public.customer_order_rhythm(); r jsonb;
begin
 -- 1: usual 7, 7 days since -> in order; month 100 000 x 30.44 / 7 = 434 857.14.
 r := pg_temp.row(v,'Регулярный');
 assert r->>'state'='ok' and r->>'usual_days'='7.0' and (r->>'days_since')::int=7 and (r->>'order_days')::int=10
    and r->>'month_kzt'='434857.14' and r->>'avg_order_kzt'='100000.00','1: '||r::text;
 -- 2: usual 14, 28 days since: more than 21 (1.5x) and 14 more than usual (>= 7), not more than 42 (3x) -> late.
 r := pg_temp.row(v,'Задерживается');
 assert r->>'state'='late' and r->>'usual_days'='14.0' and (r->>'days_since')::int=28 and r->>'times_usual'='2.0'
    and r->>'expected_on'=(current_date-14)::text and r->>'month_kzt'='608800.00'
    and r->>'manager'='Директор ритма' and r->>'manager_id'='c9000000-0000-4000-8000-000000000001','2: '||r::text;
 -- 3: usual 10, 110 days since: more than 30 (3x) and 100 more (>= 30) -> stopped; 50 000 x 30.44 / 10 = 152 200.
 r := pg_temp.row(v,'Перестал');
 assert r->>'state'='stopped' and (r->>'days_since')::int=110 and r->>'month_kzt'='152200.00' and r->>'manager'='Менеджер ритма','3: '||r::text;
 -- 4: usual 1, 3 days since: three intervals, but only 2 days more than usual (< 7) -> in order.
 assert pg_temp.row(v,'Ежедневный')->>'state'='ok','4: '||pg_temp.row(v,'Ежедневный')::text;
 -- 5: two order days -> too few to know the rhythm, never flagged.
 r := pg_temp.row(v,'Два заказа');
 assert r->>'state'='few_orders' and r->'month_kzt'='null'::jsonb,'5: '||r::text;
 -- 6: a draft of two days ago, newer than the last order -> ordering now.
 r := pg_temp.row(v,'Черновик');
 assert r->>'state'='draft' and r->>'draft_on'=(current_date-2)::text and (r->>'order_days')::int=4,'6: '||r::text;
 -- 7: archived customers are not shown.
 assert pg_temp.row(v,'Архивный') is null,'7: archived';
 -- 8: two orders of one day are one order day of 100 000: 3 days, usual 10, 10 days since -> in order.
 r := pg_temp.row(v,'Сеть');
 assert (r->>'order_days')::int=3 and r->>'usual_days'='10.0' and r->>'avg_order_kzt'='100000.00' and r->>'state'='ok','8: '||r::text;
 -- 9: stopped (usual 7, 46 days), no rate -> no estimate, marked incomplete.
 r := pg_temp.row(v,'Евро без курса');
 assert r->>'state'='stopped' and r->'month_kzt'='null'::jsonb and (r->>'incomplete')::boolean,'9: '||r::text;
 -- 10: median 6 (not the mean 17): 20 days since > 9 and 14 more -> late; 10 000 x 30.44 / 6 = 50 733.33.
 r := pg_temp.row(v,'Неровный');
 assert r->>'usual_days'='6.0' and r->>'state'='late' and r->>'month_kzt'='50733.33','10: '||r::text;
 -- The order of the list: stopped, then late; within each the larger monthly order first.
 assert (select string_agg(e->>'customer',',' order by o) from jsonb_array_elements(v->'rows') with ordinality t(e,o)
          where e->>'state' in ('stopped','late') and e->>'customer' in ('Задерживается','Перестал','Евро без курса','Неровный'))
        ='Перестал,Евро без курса,Задерживается,Неровный';
end $$;

-- The tile of the executive dashboard = the list: the counts, the monthly orders at risk, the five largest.
do $$
declare v jsonb := public.customer_order_rhythm(); t jsonb := public.executive_dashboard_tile('customers');
begin
 assert t->>'status'='ok' and (t->>'stopped')::int=(v->'totals'->>'stopped')::int and (t->>'late')::int=(v->'totals'->>'late')::int;
 assert t->>'month_kzt'=v->'totals'->>'at_risk_month_kzt' and (t->>'incomplete')::boolean;
 assert (t->>'month_kzt')::numeric=(select sum((e->>'month_kzt')::numeric) from jsonb_array_elements(v->'rows') e where e->>'state' in ('stopped','late'));
 assert (t->>'stopped')::int>=2 and (t->>'late')::int>=2,'the scenario has two stopped and two late customers';
 -- 608 800 + 152 200 + 50 733.33 of this scenario, by the size of the monthly order; the one without a rate last.
 assert (select array_agg(e->>'customer' order by o) from jsonb_array_elements(t->'top') with ordinality x(e,o)
          where e->>'customer' in ('Задерживается','Перестал','Евро без курса','Неровный'))
        = array['Задерживается','Перестал','Неровный','Евро без курса'],(t->'top')::text;
 assert jsonb_array_length(t->'top')<=5 and t->>'link'='/sales/lapsed-customers';
 assert (select x from jsonb_array_elements(public.executive_dashboard()->'tiles') x where x->>'tile'='customers')=t,'the dashboard = its tile';
end $$;
reset role;

-- Rights: without customers there is no list and no tile; whoever sees orders and customers gets the list.
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000003',true);
set local role authenticated;
select pg_temp.fails($q$select public.customer_order_rhythm()$q$,'Нет доступа к ритму заказов клиентов');
do $$begin assert public.executive_dashboard_tile('customers') is null,'no tile without customers'; end $$;
reset role;
select set_config('request.jwt.claim.sub','c9000000-0000-4000-8000-000000000002',true);
set local role authenticated;
do $$begin assert pg_temp.row(public.customer_order_rhythm(),'Перестал')->>'state'='stopped','the commercial director sees the list'; end $$;
reset role;
do $$begin
 assert not has_function_privilege('anon','public.customer_order_rhythm()','execute');
end $$;
rollback;
\echo customer_order_rhythm: all checks passed
