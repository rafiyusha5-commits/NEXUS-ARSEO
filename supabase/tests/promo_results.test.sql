-- 202612051100: results of a promotion and the chain's sales report. Сеть Альфа got a 10 % promotion on product A for 14
-- days (from 6 days ago to 7 days ahead). Usual shipments: 56 pieces in the 8 weeks before -> 14 pieces for 14 days; in the
-- promotion it got 40. The chain reports 30 pieces sold and asks 26 000; our price is 8 400 with VAT -> 30 x 10 % x 8 400 =
-- 25 200 expected. Hand calculations next to every check. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('e2000000-0000-4000-8000-000000000001','promo-director@example.invalid','{"full_name":"Promo director"}'),
 ('e2000000-0000-4000-8000-000000000004','promo-marketer@example.invalid','{"full_name":"Promo marketer"}');
insert into public.user_roles(user_id,role_id) select u.id,r.id from (values
 ('e2000000-0000-4000-8000-000000000001'::uuid,'director'),('e2000000-0000-4000-8000-000000000004'::uuid,'marketer')) u(id,code)
 join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'e2000000-0000-4000-8000-000000000001',id,'allow','Synthetic full path','e2000000-0000-4000-8000-000000000001'
 from public.permissions where code in ('reports.view','sales.returns','inventory.move','sales.reserve','sales.manage','sales.view','sales.override_fefo');
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('e2100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Promo supplier','FI','E2-SUP'),
 ('e2100000-0000-4000-8000-000000000011',array['customer'],'Сеть Альфа','KZ','E2-C1'),
 ('e2100000-0000-4000-8000-000000000012',array['customer'],'Сеть Бета','KZ','E2-C2');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('e2200000-0000-4000-8000-000000000001','E2-A','{"ru":"Товар A"}','e2100000-0000-4000-8000-000000000001','active'),
 ('e2200000-0000-4000-8000-000000000002','E2-B','{"ru":"Товар B"}','e2100000-0000-4000-8000-000000000001','active');
insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,rate_date,created_by)
 select (select id from public.currencies where code='EUR'),(select id from public.currencies where code='KZT'),500,'official',current_date-1,
 'e2000000-0000-4000-8000-000000000001';
insert into public.vat_rates(country,rate,valid_from,reason,created_by) values ('KZ',0.12,'2020-01-01','Синтетическая ставка','e2000000-0000-4000-8000-000000000001');

create temporary table e2(k text primary key,id uuid);
grant all on e2 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from e2 where k=p_key $$;
create function pg_temp.cur(p_code text) returns uuid language sql stable as $$ select id from public.currencies where code=p_code $$;
create function pg_temp.wh() returns uuid language sql stable security definer as $$
 select id from public.warehouses where status='active' and not is_virtual order by code limit 1 $$;
create function pg_temp.as_user(p_n int) returns void language sql as $$
 select set_config('request.jwt.claim.sub','e2000000-0000-4000-8000-00000000000'||p_n,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
-- An order of p_qty of product A at 8 400 KZT with VAT, fulfilled today.
create function pg_temp.sell(p_key text,p_customer uuid,p_qty numeric) returns void language plpgsql as $$
declare v_item uuid;
begin
 insert into e2 values(p_key,public.create_customer_order(p_customer,null,pg_temp.wh(),current_date+1,pg_temp.cur('KZT'),null));
 v_item:=public.add_customer_order_item(pg_temp.id(p_key),'e2200000-0000-4000-8000-000000000001',p_qty,'piece',8400,0,'Цена сети');
 perform public.reserve_customer_order_item_fefo(v_item);
 perform public.confirm_customer_order(pg_temp.id(p_key));
 perform public.fulfill_customer_order(pg_temp.id(p_key));
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Stock: 200 pieces of A at 10 EUR (cost 5 000 KZT a piece), 50 of B; cost approved.
select pg_temp.as_user(1);
set local role authenticated;
do $$
declare v_ship uuid;v_t uuid;v_a uuid;v_b uuid;
begin
 v_ship:=public.create_shipment_with_stages('E2-S1','import','e2100000-0000-4000-8000-000000000001',null,
  (select id from public.routes where status='active' order by created_at limit 1),pg_temp.cur('EUR'),pg_temp.wh(),auth.uid(),current_date,current_date+14);
 perform public.add_shipment_transport(v_ship,null,null,null,null);
 select id into v_t from public.shipment_transports where shipment_id=v_ship;
 v_a:=public.allocate_shipment_item(public.create_shipment_item(v_ship,'e2200000-0000-4000-8000-000000000001','piece',200,10,pg_temp.cur('EUR')),v_t,200);
 v_b:=public.allocate_shipment_item(public.create_shipment_item(v_ship,'e2200000-0000-4000-8000-000000000002','piece',50,10,pg_temp.cur('EUR')),v_t,50);
 perform public.change_shipment_transport_status(v_t,'arrived');
 perform public.receive_shipment_transport(v_t,null,jsonb_build_array(
   jsonb_build_object('item_id',v_a,'accepted_quantity',200,'batch_number','E2-A1','expiry_date',(current_date+300)::text),
   jsonb_build_object('item_id',v_b,'accepted_quantity',50,'batch_number','E2-B1','expiry_date',(current_date+300)::text)),'Кладовщик',null);
 perform public.approve_shipment_cost(public.calculate_shipment_cost(v_ship,pg_temp.cur('EUR')));
 perform pg_temp.sell('usual','e2100000-0000-4000-8000-000000000011',56);
 perform pg_temp.sell('promo','e2100000-0000-4000-8000-000000000011',40);
 perform pg_temp.sell('other','e2100000-0000-4000-8000-000000000012',10);
end $$;
reset role;
-- The usual order was shipped 28 days ago: in the 8 weeks before the promotion. Only its date is moved (the guard of
-- historical sales is for entering them, which the historical sales test covers), within this rolled-back test.
alter table public.sales disable trigger guard_historical_sale;
update public.sales set historical_shipment_date=current_date-28 where id=pg_temp.id('usual');
alter table public.sales enable trigger guard_historical_sale;
insert into public.commercial_programs(id,name,kind,customer_id,version,starts_on,ends_on,status,approved_by,approved_at,created_by) values
 ('e2300000-0000-4000-8000-000000000001','Промо A Альфа','promotion','e2100000-0000-4000-8000-000000000011',1,current_date-6,current_date+7,'approved',
  'e2000000-0000-4000-8000-000000000001',now(),'e2000000-0000-4000-8000-000000000001');
insert into public.commercial_program_lines(commercial_program_id,product_id,planned_quantity,promo_uplift_quantity,uom,discount_pct) values
 ('e2300000-0000-4000-8000-000000000001','e2200000-0000-4000-8000-000000000001',54,40,'piece',10);

-- 1. The chain's report: kept by the marketer, checked line by line.
select pg_temp.as_user(4);
set local role authenticated;
insert into e2 values('claim',public.create_promo_claim('e2300000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000011','РШ-12',current_date,null));
select pg_temp.fails($q$select public.create_promo_claim('e2300000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000012',null,null,null)$q$,'другого клиента');
select pg_temp.fails($q$select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000002',5,100)$q$,'нет в промо');
select pg_temp.fails($q$select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000001',0,100)$q$,'Количество');
select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000001',300,26000);
select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000001',30,26000);
select pg_temp.fails($q$select public.approve_promo_claim(pg_temp.id('claim'))$q$,'Директор или Исполнительный директор');
do $$
declare c jsonb := public.promo_claims_of('e2300000-0000-4000-8000-000000000001')->0; l jsonb := c->'lines'->0;
begin
 assert c->>'claimed'='26000.00' and jsonb_array_length(c->'lines')=1,'saving a line again replaces it: '||c::text;
 -- 30 x 10 % x 8 400 = 25 200; we shipped it 56 + 40 = 96 in the promotion and the 8 weeks before.
 assert l->>'price_per_piece'='8400.00' and l->>'expected_amount'='25200.00' and l->>'difference'='800.00' and l->>'shipped_pieces'='96.000','check: '||l::text;
 assert l->'flags'='["claimed_more"]'::jsonb,'asks 800 more than the discount gives: '||(l->'flags')::text;
end $$;
-- More pieces than we shipped is flagged too.
savepoint more;
select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000001',100,84000);
do $$begin
 assert (public.promo_claims_of('e2300000-0000-4000-8000-000000000001')->0->'lines'->0->'flags') ? 'more_than_shipped';
end $$;
rollback to more;
reset role;

-- 2. Approved, the report becomes the promo bonus of the promotion: 26 000 with VAT, waiting for payment.
select pg_temp.as_user(1);
set local role authenticated;
insert into e2 values('bonus',public.approve_promo_claim(pg_temp.id('claim')));
select pg_temp.fails($q$select public.set_promo_claim_line(pg_temp.id('claim'),'e2200000-0000-4000-8000-000000000001',31,26000)$q$,'только черновик');
insert into e2 values('marketing',public.create_trade_payment('e2100000-0000-4000-8000-000000000011','marketing_payment',current_date-6,current_date+7,11200,pg_temp.cur('KZT'),true,'e2300000-0000-4000-8000-000000000001','СФ-1',current_date,'полка'));
select public.approve_trade_payment(pg_temp.id('marketing'));
do $$begin
 assert (select kind='promo_bonus' and status='approved' and amount=26000 and commercial_program_id='e2300000-0000-4000-8000-000000000001'
           and period_start=current_date-6 and period_end=current_date+7 and document_number='РШ-12' from public.trade_payments where id=pg_temp.id('bonus'));
 assert (select status='approved' and trade_payment_id=pg_temp.id('bonus') from public.promo_claims where id=pg_temp.id('claim'));
end $$;

-- 3. Result. Usual: 56 / 56 days x 14 days = 14 pieces; promotion: 40 -> 26 extra (planned 40). Сеть Бета's 10 do not count.
--    Revenue 40 x 7 500 = 300 000; gross profit 40 x (7 500 - 5 000) = 100 000, 2 500 a piece; extra profit 26 x 2 500 = 65 000.
--    Costs without VAT: bonus 26 000 / 1.12 = 23 214.29, marketing 11 200 / 1.12 = 10 000 -> 33 214.29.
--    Result 65 000 - 33 214.29 = 31 785.71; it returns 95.70 % on its costs.
do $$
declare r jsonb := public.promo_results(current_date,current_date)->'rows'->0; p jsonb := r->'products'->0;
begin
 assert r->>'usual_pieces'='14.000' and r->>'promo_pieces'='40.000' and r->>'extra_pieces'='26.000' and r->>'planned_uplift'='40.000','pieces: '||r::text;
 assert r->>'revenue_net'='300000.00' and r->>'profit'='100000.00' and r->>'extra_profit'='65000.00','profit: '||r::text;
 assert r->>'promo_bonus'='23214.29' and r->>'marketing_payment'='10000.00' and r->>'costs'='33214.29';
 assert r->>'result'='31785.71' and (r->>'roi_pct')::numeric=95.70 and (r->>'claims_approved')::int=1;
 assert p->>'base_pieces'='56.000' and p->>'profit_per_piece'='2500.00' and p->>'discount_pct'='10.00';
end $$;
reset role;
-- Without purchase prices: pieces, revenue and costs, no profit.
select pg_temp.as_user(4);
set local role authenticated;
do $$
declare r jsonb := public.promo_results(current_date,current_date);
begin
 assert r->>'profit_visible'='false' and r->'rows'->0->'profit'='null'::jsonb and r->'rows'->0->'result'='null'::jsonb
   and r->'rows'->0->>'extra_pieces'='26.000' and r->'rows'->0->>'costs'='33214.29';
end $$;
-- 4. Cancelling: an approved report only by an approver; with it goes its bonus, unless paid.
select pg_temp.fails($q$select public.cancel_promo_claim(pg_temp.id('claim'),'ошибка сети')$q$,'Директор или Исполнительный директор');
reset role;
select pg_temp.as_user(1);
set local role authenticated;
savepoint paid;
select public.mark_trade_payment_paid(pg_temp.id('bonus'),current_date,'п/п 7');
select pg_temp.fails($q$select public.cancel_promo_claim(pg_temp.id('claim'),'ошибка сети')$q$,'уже оплачен');
rollback to paid;
-- The bonus of an approved report is not cancelled on its own: only with the report.
select pg_temp.fails($q$select public.cancel_trade_payment(pg_temp.id('bonus'),'ошибка сети')$q$,'отмените саму расшифровку');
-- A reason of the longest allowed length still fits the bonus's reason with its prefix (cut to 500).
savepoint long_reason;
select public.cancel_promo_claim(pg_temp.id('claim'),repeat('я',500));
do $$begin
 assert (select status='cancelled' and length(cancellation_reason)=500 from public.trade_payments where id=pg_temp.id('bonus'));
end $$;
rollback to long_reason;
select public.cancel_promo_claim(pg_temp.id('claim'),'Сеть прислала исправленную');
do $$begin
 assert (select status='cancelled' and cancellation_reason like 'Отменена расшифровка:%' from public.trade_payments where id=pg_temp.id('bonus'));
 assert public.promo_results(current_date,current_date)->'rows'->0->>'promo_bonus'='0.00','the cancelled bonus is no cost';
end $$;
reset role;
do $$begin
 assert not has_function_privilege('anon','public.promo_results(date,date)','execute');
 assert not has_function_privilege('authenticated','private.promo_claim_check(uuid)','execute');
end $$;
rollback;
\echo promo_results: all checks passed
