-- 202612051000: trade spend of customers. A Kazakhstan customer bought 150 pieces with VAT and returned 20 (the real path
-- of the profitability test); its conditions, the chain's invoices, the accruals and the profit after trade spend, with
-- hand calculations next to every check. Who may keep, approve and mark paid. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('e1000000-0000-4000-8000-000000000001','trade-director@example.invalid','{"full_name":"Trade director"}'),
 ('e1000000-0000-4000-8000-000000000002','trade-exec@example.invalid','{"full_name":"Trade executive director"}'),
 ('e1000000-0000-4000-8000-000000000003','trade-commercial@example.invalid','{"full_name":"Trade commercial director"}'),
 ('e1000000-0000-4000-8000-000000000004','trade-marketer@example.invalid','{"full_name":"Trade marketer"}'),
 ('e1000000-0000-4000-8000-000000000005','trade-accountant@example.invalid','{"full_name":"Trade accountant"}'),
 ('e1000000-0000-4000-8000-000000000006','trade-logistics@example.invalid','{"full_name":"Trade logistics"}');
insert into public.user_roles(user_id,role_id) select u.id,r.id from (values
 ('e1000000-0000-4000-8000-000000000001'::uuid,'director'),('e1000000-0000-4000-8000-000000000002'::uuid,'executive_director'),
 ('e1000000-0000-4000-8000-000000000003'::uuid,'commercial_director'),('e1000000-0000-4000-8000-000000000004'::uuid,'marketer'),
 ('e1000000-0000-4000-8000-000000000005'::uuid,'accountant'),('e1000000-0000-4000-8000-000000000006'::uuid,'logistics_specialist')) u(id,code)
 join public.app_roles r on r.code=u.code;
-- The director also walks the sales path of the scenario (as in the profitability test).
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'e1000000-0000-4000-8000-000000000001',id,'allow','Synthetic full path','e1000000-0000-4000-8000-000000000001'
 from public.permissions where code in ('reports.view','sales.returns','inventory.move','sales.reserve','sales.manage','sales.view','sales.override_fefo');
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('e1100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Trade supplier','FI','E1-SUP'),
 ('e1100000-0000-4000-8000-000000000011',array['customer'],'Сеть Альфа','KZ','E1-C1'),
 ('e1100000-0000-4000-8000-000000000012',array['customer'],'Сеть Бета','KZ','E1-C2');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('e1200000-0000-4000-8000-000000000001','E1-A','{"ru":"Товар A"}','e1100000-0000-4000-8000-000000000001','active');
insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,rate_date,created_by)
 select (select id from public.currencies where code='EUR'),(select id from public.currencies where code='KZT'),500,'official',current_date-1,
 'e1000000-0000-4000-8000-000000000001';
insert into public.vat_rates(country,rate,valid_from,reason,created_by) values ('KZ',0.12,'2020-01-01','Синтетическая ставка','e1000000-0000-4000-8000-000000000001');

create temporary table e1(k text primary key,id uuid);
grant all on e1 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from e1 where k=p_key $$;
create function pg_temp.cur(p_code text) returns uuid language sql stable as $$ select id from public.currencies where code=p_code $$;
create function pg_temp.wh() returns uuid language sql stable security definer as $$
 select id from public.warehouses where status='active' and not is_virtual order by code limit 1 $$;
create function pg_temp.batch(p_number text) returns uuid language sql stable security definer as $$
 select id from public.inventory_batches where batch_number=p_number $$;
create function pg_temp.as_user(p_n int) returns void language sql as $$
 select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-00000000000'||p_n,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.row(p_report jsonb,p_customer uuid,p_kind text default null) returns jsonb language sql immutable as $$
 select r from jsonb_array_elements(p_report->'rows') r where r->>'customer_id'=p_customer::text and (p_kind is null or r->>'kind'=p_kind) $$;
create function pg_temp.m0() returns date language sql stable as $$ select date_trunc('month',current_date)::date $$;
create function pg_temp.m1() returns date language sql stable as $$ select (date_trunc('month',current_date)+interval '1 month')::date-1 $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Stock: two shipments of the same product, A1 100 pcs at 10 EUR and A2 100 pcs at 12 EUR, cost approved.
select pg_temp.as_user(1);
set local role authenticated;
do $$
declare v_ship uuid;v_t uuid;v_item uuid;v_line record;
begin
 for v_line in select * from (values ('E1-S1',10::numeric,'E1-A1',200),('E1-S2',12::numeric,'E1-A2',300)) x(code,price,batch,days) loop
  v_ship:=public.create_shipment_with_stages(v_line.code,'import','e1100000-0000-4000-8000-000000000001',null,
   (select id from public.routes where status='active' order by created_at limit 1),pg_temp.cur('EUR'),pg_temp.wh(),auth.uid(),current_date,current_date+14);
  perform public.add_shipment_transport(v_ship,null,null,null,null);
  select id into v_t from public.shipment_transports where shipment_id=v_ship;
  v_item:=public.allocate_shipment_item(public.create_shipment_item(v_ship,'e1200000-0000-4000-8000-000000000001','piece',100,v_line.price,pg_temp.cur('EUR')),v_t,100);
  perform public.change_shipment_transport_status(v_t,'arrived');
  perform public.receive_shipment_transport(v_t,null,jsonb_build_array(jsonb_build_object('item_id',v_item,'accepted_quantity',100,
   'batch_number',v_line.batch,'expiry_date',(current_date+v_line.days)::text)),'Кладовщик',null);
  perform public.approve_shipment_cost(public.calculate_shipment_cost(v_ship,pg_temp.cur('EUR')));
 end loop;
end $$;
do $$
declare v_item uuid;
begin
 -- Сеть Альфа: 150 pcs at 8400 KZT with VAT (FEFO 100 from A1, 50 from A2), then a return of 20 from A1.
 insert into e1 values('sale',public.create_customer_order('e1100000-0000-4000-8000-000000000011',null,pg_temp.wh(),current_date+1,pg_temp.cur('KZT'),null));
 v_item:=public.add_customer_order_item(pg_temp.id('sale'),'e1200000-0000-4000-8000-000000000001',150,'piece',8400,0,'Цена сети');
 perform public.reserve_customer_order_item_fefo(v_item);
 perform public.confirm_customer_order(pg_temp.id('sale'));
 perform public.fulfill_customer_order(pg_temp.id('sale'));
 perform public.create_customer_return(pg_temp.id('sale'),jsonb_build_array(jsonb_build_object('sale_item_id',v_item,
   'batch_id',pg_temp.batch('E1-A1'),'quantity',20,'reason_code','damaged')));
end $$;
reset role;
-- An approved promotion of Сеть Альфа and one of Сеть Бета (the approval path is tested by commercial programs).
insert into public.commercial_programs(id,name,kind,customer_id,version,starts_on,ends_on,status,approved_by,approved_at,created_by) values
 ('e1300000-0000-4000-8000-000000000001','Промо Альфа','promotion','e1100000-0000-4000-8000-000000000011',1,pg_temp.m0(),pg_temp.m1(),'approved',
  'e1000000-0000-4000-8000-000000000001',now(),'e1000000-0000-4000-8000-000000000001'),
 ('e1300000-0000-4000-8000-000000000002','Промо Бета','promotion','e1100000-0000-4000-8000-000000000012',1,pg_temp.m0(),pg_temp.m1(),'approved',
  'e1000000-0000-4000-8000-000000000001',now(),'e1000000-0000-4000-8000-000000000001'),
 ('e1300000-0000-4000-8000-000000000003','Спецзаказ Альфа','special_order','e1100000-0000-4000-8000-000000000011',1,pg_temp.m0(),pg_temp.m1(),'approved',
  'e1000000-0000-4000-8000-000000000001',now(),'e1000000-0000-4000-8000-000000000001');

-- 1. Conditions: the marketer and the commercial director keep them; only the Director or the Executive Director approves.
select pg_temp.as_user(4);
set local role authenticated;
insert into e1 values('retro',public.create_trade_term('e1100000-0000-4000-8000-000000000011','retro_bonus',5,'month',pg_temp.m0()-60,null,'Договор 1/2026','ежемесячно'));
select pg_temp.fails($q$select public.approve_trade_term(pg_temp.id('retro'))$q$,'Директор или Исполнительный директор');
select pg_temp.fails($q$select public.create_trade_term('e1100000-0000-4000-8000-000000000011','retro_bonus',0,'month',current_date,null,null,null)$q$,'Процент');
select pg_temp.fails($q$select public.create_trade_term('e1100000-0000-4000-8000-000000000011','discount',5,'month',current_date,null,null,null)$q$,'вид условия');
select pg_temp.fails($q$select public.create_trade_term('e1100000-0000-4000-8000-000000000011','retro_bonus',5,'year',current_date,null,null,null)$q$,'месяц или квартал');
select pg_temp.fails($q$select public.create_trade_term('e1100000-0000-4000-8000-000000000001','retro_bonus',5,'month',current_date,null,null,null)$q$,'Клиент не найден');
reset role;
select pg_temp.as_user(3);
set local role authenticated;
insert into e1 values('data',public.create_trade_term('e1100000-0000-4000-8000-000000000011','data_fee',1,'quarter',pg_temp.m0()-200,null,null,null));
select pg_temp.fails($q$select public.approve_trade_term(pg_temp.id('data'))$q$,'Директор или Исполнительный директор');
reset role;
select pg_temp.as_user(2);
set local role authenticated;
select public.approve_trade_term(pg_temp.id('retro'));
select public.approve_trade_term(pg_temp.id('data'));
select pg_temp.fails($q$select public.approve_trade_term(pg_temp.id('retro'))$q$,'только черновик');
-- A second retro bonus on the same days is refused; ended the day before, the new one is approved.
insert into e1 values('retro2',public.create_trade_term('e1100000-0000-4000-8000-000000000011','retro_bonus',7,'month',pg_temp.m1()+1,null,null,'с нового месяца'));
select pg_temp.fails($q$select public.approve_trade_term(pg_temp.id('retro2'))$q$,'уже есть утверждённое условие');
select pg_temp.fails($q$select public.end_trade_term(pg_temp.id('retro'),pg_temp.m0()-61)$q$,'не раньше начала');
select public.end_trade_term(pg_temp.id('retro'),pg_temp.m1());
select public.approve_trade_term(pg_temp.id('retro2'));
select pg_temp.fails($q$select public.end_trade_term(pg_temp.id('retro'),pg_temp.m1()+5)$q$,'раньше нынешней даты окончания');
reset role;
-- An approved condition is cancelled only by an approver, with a reason.
select pg_temp.as_user(4);
set local role authenticated;
select pg_temp.fails($q$select public.cancel_trade_term(pg_temp.id('retro2'),'ошибка')$q$,'Директор или Исполнительный директор');
insert into e1 values('draft',public.create_trade_term('e1100000-0000-4000-8000-000000000012','retro_bonus',3,'quarter',current_date,null,null,null));
select pg_temp.fails($q$select public.cancel_trade_term(pg_temp.id('draft'),'')$q$,'причину');
select public.cancel_trade_term(pg_temp.id('draft'),'Ошибочный черновик');
reset role;
do $$begin
 assert (select status='approved' and valid_to=pg_temp.m1() and ended_by='e1000000-0000-4000-8000-000000000002' from public.customer_trade_terms where id=pg_temp.id('retro'));
 assert (select status='cancelled' and cancellation_reason='Ошибочный черновик' from public.customer_trade_terms where id=pg_temp.id('draft'));
 assert (select count(*) from public.audit_log where entity_type='customer_trade_terms' and entity_id=pg_temp.id('retro')::text)>=3,'every change is in the audit log';
end $$;

-- 2. Payments the chains invoice.
select pg_temp.as_user(4);
set local role authenticated;
insert into e1 values('marketing',public.create_trade_payment('e1100000-0000-4000-8000-000000000011','marketing_payment',pg_temp.m0(),pg_temp.m1(),112000,pg_temp.cur('KZT'),true,null,'СФ-17',current_date,'выкладка'));
insert into e1 values('promo',public.create_trade_payment('e1100000-0000-4000-8000-000000000011','promo_bonus',pg_temp.m0(),pg_temp.m1(),56000,pg_temp.cur('KZT'),true,'e1300000-0000-4000-8000-000000000001','Расшифровка 3',current_date,null));
insert into e1 values('retro_invoice',public.create_trade_payment('e1100000-0000-4000-8000-000000000011','retro_bonus',pg_temp.m0(),pg_temp.m1(),54000,pg_temp.cur('KZT'),true,null,'СФ-18',current_date,null));
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','promo_bonus',current_date,current_date,1000,pg_temp.cur('KZT'),true,null,null,null,null)$q$,'Выберите промо');
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','promo_bonus',current_date,current_date,1000,pg_temp.cur('KZT'),true,'e1300000-0000-4000-8000-000000000003',null,null,null)$q$,'утверждённому промо');
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','promo_bonus',current_date,current_date,1000,pg_temp.cur('KZT'),true,'e1300000-0000-4000-8000-000000000002',null,null,null)$q$,'другого клиента');
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','retro_bonus',current_date,current_date,1000,pg_temp.cur('KZT'),true,'e1300000-0000-4000-8000-000000000001',null,null,null)$q$,'не относятся к промо');
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','marketing_payment',current_date,current_date,10.005,pg_temp.cur('KZT'),true,null,null,null,null)$q$,'до копеек');
select pg_temp.fails($q$select public.create_trade_payment('e1100000-0000-4000-8000-000000000011','marketing_payment',current_date,current_date-1,10,pg_temp.cur('KZT'),true,null,null,null,null)$q$,'период');
select pg_temp.fails($q$select public.approve_trade_payment(pg_temp.id('marketing'))$q$,'Директор или Исполнительный директор');
insert into e1 values('draft_payment',public.create_trade_payment('e1100000-0000-4000-8000-000000000011','marketing_payment',pg_temp.m0(),pg_temp.m1(),9999,pg_temp.cur('KZT'),true,null,null,null,'черновик'));
reset role;
select pg_temp.as_user(1);
set local role authenticated;
select public.approve_trade_payment(pg_temp.id('marketing'));
select public.approve_trade_payment(pg_temp.id('promo'));
select public.approve_trade_payment(pg_temp.id('retro_invoice'));
select pg_temp.fails($q$select public.mark_trade_payment_paid(pg_temp.id('marketing'),current_date+1,null)$q$,'не в будущем');
reset role;
-- Paid is marked by those who pay (finance.pay): the accountant, not the marketer.
select pg_temp.as_user(4);
set local role authenticated;
select pg_temp.fails($q$select public.mark_trade_payment_paid(pg_temp.id('marketing'),current_date,null)$q$,'Нет права отмечать оплаты');
reset role;
select pg_temp.as_user(5);
set local role authenticated;
select public.mark_trade_payment_paid(pg_temp.id('marketing'),current_date,'п/п 45');
select pg_temp.fails($q$select public.mark_trade_payment_paid(pg_temp.id('marketing'),current_date,null)$q$,'только у утверждённой');
select pg_temp.fails($q$select public.cancel_trade_payment(pg_temp.id('marketing'),'ошибка')$q$,'Оплаченную выплату отменить нельзя');
reset role;

-- 3. Accruals for the month. Turnover with VAT: (150 - 20) x 8 400 = 1 092 000; without VAT: 975 000.
--    Retro 5 % monthly: 54 600 with VAT (invoiced 54 000: 600 less), 48 750 without. Data 1 % quarterly: the quarter of
--    today has the same turnover: 10 920 with VAT, 9 750 without; nothing invoiced.
select pg_temp.as_user(4);
set local role authenticated;
do $$
declare a jsonb := public.trade_accruals(pg_temp.m0(),pg_temp.m1()); r jsonb;
begin
 r:=(select x from jsonb_array_elements(a->'rows') x where x->>'kind'='retro_bonus' and (x->>'period_start')::date=pg_temp.m0());
 assert r->>'base_gross'='1092000.00' and r->>'base_net'='975000.00' and r->>'accrual_gross'='54600.00' and r->>'accrual_net'='48750.00',
   'retro: '||r::text;
 assert r->>'invoiced'='54000.00' and r->>'paid'='0' and r->>'difference'='-600.00' and r->>'percent'='5.000';
 r:=(select x from jsonb_array_elements(a->'rows') x where x->>'kind'='data_fee');
 assert r->>'period'='quarter' and (r->>'period_start')::date=date_trunc('quarter',current_date)::date
   and r->>'accrual_gross'='10920.00' and r->>'accrual_net'='9750.00' and r->>'invoiced'='0','data: '||r::text;
 assert (select count(*) from jsonb_array_elements(a->'rows') x where x->>'kind'='retro_bonus')=1,
   'the second retro bonus starts the month after: not in this month';
 assert not exists (select 1 from jsonb_array_elements(a->'rows') x where x->>'customer_id'='e1100000-0000-4000-8000-000000000012'),
   'a cancelled condition accrues nothing';
end $$;
-- Without purchase prices the marketer keeps trade spend but does not see profit.
select pg_temp.fails($q$select public.customer_trade_profitability(pg_temp.m0(),pg_temp.m1())$q$,'Нет доступа к отчёту о прибыльности');
reset role;

-- 4. Profit after trade spend for the month (the director: reports and purchase prices).
--    Revenue without VAT 975 000; cost 100 x 5 000 + 50 x 6 000 - 20 x 5 000 = 700 000; gross profit 275 000.
--    Trade spend without VAT: retro 48 750 + data 9 750 + marketing 112 000 / 1.12 = 100 000 + promo 56 000 / 1.12 = 50 000
--    = 208 500. The draft payment does not count. Profit after: 66 500, margin 6.82 %, trade spend 21.38 % of revenue.
select pg_temp.as_user(1);
set local role authenticated;
do $$
declare p jsonb := public.customer_trade_profitability(pg_temp.m0(),pg_temp.m1()); r jsonb;
begin
 r:=pg_temp.row(p,'e1100000-0000-4000-8000-000000000011');
 assert r->>'complete_revenue'='975000.00' and r->>'cost'='700000.00' and r->>'profit'='275000.00','gross: '||r::text;
 assert r->>'retro_bonus'='48750.00' and r->>'data_fee'='9750.00' and r->>'marketing_payment'='100000.00' and r->>'promo_bonus'='50000.00',
   'trade spend: '||r::text;
 assert r->>'trade_spend'='208500.00' and r->>'profit_after'='66500.00' and (r->>'margin_after_pct')::numeric=6.82
   and (r->>'trade_share_pct')::numeric=21.38 and (r->>'margin_pct')::numeric=28.21;
 assert p->'totals'->>'profit_after'='66500.00' and p->'totals'->>'trade_spend'='208500.00';
 -- The same gross profit as the profitability report by customer.
 assert r->>'profit'=(select x->>'profit' from jsonb_array_elements(public.profitability_report('customer',pg_temp.m0(),pg_temp.m1())->'rows') x
                       where x->>'key'='e1100000-0000-4000-8000-000000000011');
end $$;
-- A fixed payment shares its amount with a report period in proportion to the days: the first day of the month only.
do $$
declare r jsonb := pg_temp.row(public.customer_trade_profitability(pg_temp.m0(),pg_temp.m0()),'e1100000-0000-4000-8000-000000000011');
        days numeric := pg_temp.m1()-pg_temp.m0()+1;
begin
 assert r->>'marketing_payment'=round(100000/days,2)::text and r->>'promo_bonus'=round(50000/days,2)::text,'a share of a day: '||r::text;
end $$;
reset role;
-- A payment in a currency without an official rate is not converted at 1: it is shown as missing.
savepoint no_rate;
select pg_temp.as_user(4);
set local role authenticated;
insert into e1 values('usd',public.create_trade_payment('e1100000-0000-4000-8000-000000000011','marketing_payment',pg_temp.m0(),pg_temp.m1(),100,pg_temp.cur('RUB'),true,null,null,null,null));
reset role;
select pg_temp.as_user(2);
set local role authenticated;
select public.approve_trade_payment(pg_temp.id('usd'));
reset role;
select pg_temp.as_user(1);
set local role authenticated;
do $$
declare r jsonb := pg_temp.row(public.customer_trade_profitability(pg_temp.m0(),pg_temp.m1()),'e1100000-0000-4000-8000-000000000011');
begin
 assert r->>'marketing_payment'='100000.00' and (r->>'payments_without_rate')::int=1,'the RUB payment is missing, not 100 tenge: '||r::text;
end $$;
reset role;
rollback to no_rate;

-- 5. Who sees what: nothing for an employee without trade_spend.view; no direct writes for anyone.
select pg_temp.as_user(6);
set local role authenticated;
do $$begin
 assert (select count(*) from public.customer_trade_terms)=0 and (select count(*) from public.trade_payments)=0,'rows hidden';
end $$;
select pg_temp.fails($q$select public.trade_accruals(current_date,current_date)$q$,'Нет доступа к торговым затратам');
select pg_temp.fails($q$select public.create_trade_term('e1100000-0000-4000-8000-000000000011','retro_bonus',5,'month',current_date,null,null,null)$q$,'Нет права вести');
reset role;
select pg_temp.as_user(1);
set local role authenticated;
select pg_temp.fails($q$update public.customer_trade_terms set percent=1$q$,'permission denied');
select pg_temp.fails($q$insert into public.trade_payments(customer_id,kind,period_start,period_end,amount,currency_id,created_by)
 values ('e1100000-0000-4000-8000-000000000011','marketing_payment',current_date,current_date,1,pg_temp.cur('KZT'),auth.uid())$q$,'permission denied');
reset role;
do $$begin
 assert (select count(*) from public.customer_trade_terms where customer_id='e1100000-0000-4000-8000-000000000011')=3;
 assert not has_function_privilege('anon','public.customer_trade_profitability(date,date)','execute');
 assert not has_function_privilege('authenticated','private.trade_payment_net_kzt(uuid)','execute');
 assert (select array_agg(r.code order by r.code) from public.role_permissions rp join public.app_roles r on r.id=rp.role_id
           join public.permissions p on p.id=rp.permission_id where p.code='trade_spend.approve' and rp.granted)
        =array['director','executive_director'],'approved by the Director or the Executive Director only';
end $$;
rollback;
\echo trade_spend: all checks passed
