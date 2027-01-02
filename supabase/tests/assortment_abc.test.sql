-- 202612071300: ABC of the products and the stock that does not sell. Synthetic scenario on the real path: receiving
-- with approved cost, orders, FEFO reservation, confirmation, shipment; dates of receipts and shipments moved back by
-- hand. Hand calculations next to every check. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('a7000000-0000-4000-8000-000000000001','abc-director@example.invalid','{"full_name":"ABC director"}'),
 ('a7000000-0000-4000-8000-000000000002','abc-noprice@example.invalid','{"full_name":"Director without purchase prices"}'),
 ('a7000000-0000-4000-8000-000000000003','abc-marketer@example.invalid','{"full_name":"Marketer"}'),
 ('a7000000-0000-4000-8000-000000000004','abc-nosales@example.invalid','{"full_name":"Without orders"}');
insert into public.user_roles(user_id,role_id) select u.id,r.id from (values
 ('a7000000-0000-4000-8000-000000000001'::uuid,'director'),('a7000000-0000-4000-8000-000000000002'::uuid,'director'),
 ('a7000000-0000-4000-8000-000000000003'::uuid,'marketer'),('a7000000-0000-4000-8000-000000000004'::uuid,'director')) u(id,code)
 join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'a7000000-0000-4000-8000-000000000001',id,'allow','Synthetic full path','a7000000-0000-4000-8000-000000000001'
 from public.permissions where code in ('reports.view','sales.view','inventory.view','prices.purchase.view','sales.reserve','sales.manage',
   'sales.override_fefo','sales.price_below_margin','inventory.move');
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'a7000000-0000-4000-8000-000000000002',id,'deny','No purchase prices','a7000000-0000-4000-8000-000000000001'
 from public.permissions where code='prices.purchase.view';
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'a7000000-0000-4000-8000-000000000004',id,'deny','No orders','a7000000-0000-4000-8000-000000000001'
 from public.permissions where code='sales.view';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('a7100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'ABC supplier','FI','A7-SUP'),
 ('a7100000-0000-4000-8000-000000000011',array['customer'],'ABC export customer','RU','A7-C1'),
 ('a7100000-0000-4000-8000-000000000012',array['customer'],'ABC second customer','RU','A7-C2');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('a7200000-0000-4000-8000-000000000001','A7-A','{"ru":"Лидер"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000002','A7-B','{"ru":"Дешёвый"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000003','A7-C','{"ru":"Маржинальный"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000004','A7-D','{"ru":"Лежит"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000005','A7-E','{"ru":"Медленный"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000006','A7-F','{"ru":"Только привезли"}','a7100000-0000-4000-8000-000000000001','active'),
 ('a7200000-0000-4000-8000-000000000007','A7-G','{"ru":"Пополнили"}','a7100000-0000-4000-8000-000000000001','active');
-- Official EUR rate 500 on every day the scenario has a receipt or a shipment.
insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,rate_date,created_by)
 select (select id from public.currencies where code='EUR'),(select id from public.currencies where code='KZT'),500,'official',current_date-d,
 'a7000000-0000-4000-8000-000000000001' from unnest(array[0,30,100,120]) d;

create temporary table a7(k text primary key,id uuid);
grant all on a7 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from a7 where k=p_key $$;
create function pg_temp.cur(p_code text) returns uuid language sql stable as $$ select id from public.currencies where code=p_code $$;
create function pg_temp.wh() returns uuid language sql stable security definer as $$
 select id from public.warehouses where status='active' and not is_virtual order by code limit 1 $$;
create function pg_temp.batch(p_number text) returns uuid language sql stable security definer as $$
 select id from public.inventory_batches where batch_number=p_number $$;
-- A shipment of one vehicle at 10 EUR a piece, received and its cost approved: lines [{"product":..,"qty":..,"batch":..}].
create function pg_temp.ship(p_code text,p_lines jsonb) returns void language plpgsql as $$
declare v_ship uuid;v_t uuid;v_line jsonb;v_receipt jsonb:='[]';v_item uuid;
begin
 v_ship:=public.create_shipment_with_stages(p_code,'import','a7100000-0000-4000-8000-000000000001',null,
  (select id from public.routes where status='active' order by created_at limit 1),pg_temp.cur('EUR'),pg_temp.wh(),auth.uid(),current_date,current_date+14);
 perform public.add_shipment_transport(v_ship,null,null,null,null);
 select id into v_t from public.shipment_transports where shipment_id=v_ship;
 for v_line in select * from jsonb_array_elements(p_lines) loop
  v_item:=public.allocate_shipment_item(public.create_shipment_item(v_ship,(v_line->>'product')::uuid,'piece',(v_line->>'qty')::numeric,
   10,pg_temp.cur('EUR')),v_t,(v_line->>'qty')::numeric);
  v_receipt:=v_receipt||jsonb_build_object('item_id',v_item,'accepted_quantity',(v_line->>'qty')::numeric,'batch_number',v_line->>'batch',
   'expiry_date',(current_date+400)::text);
 end loop;
 perform public.change_shipment_transport_status(v_t,'arrived');
 perform public.receive_shipment_transport(v_t,null,v_receipt,'Кладовщик',null);
 perform public.approve_shipment_cost(public.calculate_shipment_cost(v_ship,pg_temp.cur('EUR')));
end $$;
-- An order of one product shipped at once (p_ship) or only reserved and confirmed.
create function pg_temp.sell(p_key text,p_customer uuid,p_product uuid,p_qty numeric,p_price numeric,p_ship boolean default true) returns void language plpgsql as $$
declare v_sale uuid;v_item uuid;
begin
 v_sale:=public.create_customer_order(p_customer,null,pg_temp.wh(),current_date+1,pg_temp.cur('EUR'),null);
 insert into a7 values(p_key,v_sale);
 v_item:=public.add_customer_order_item(v_sale,p_product,p_qty,'piece',p_price,0,'Синтетическая цена');
 perform public.reserve_customer_order_item_fefo(v_item);
 perform public.confirm_customer_order(v_sale);
 if p_ship then perform public.fulfill_customer_order(v_sale); end if;
end $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.row(p_report jsonb,p_sku text) returns jsonb language sql immutable as $$
 select r from jsonb_array_elements(p_report->'rows') r where r->>'sku'=p_sku $$;
grant execute on all functions in schema pg_temp to authenticated;

select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000001',true);
set local role authenticated;
-- S1, everything at 10 EUR = 5 000 KZT a piece: A 200, B 100, C 30, D 100, E 100, F 100, G1 50.
select pg_temp.ship('A7-S1','[{"product":"a7200000-0000-4000-8000-000000000001","qty":200,"batch":"A7-A1"},
 {"product":"a7200000-0000-4000-8000-000000000002","qty":100,"batch":"A7-B1"},
 {"product":"a7200000-0000-4000-8000-000000000003","qty":30,"batch":"A7-C1"},
 {"product":"a7200000-0000-4000-8000-000000000004","qty":100,"batch":"A7-D1"},
 {"product":"a7200000-0000-4000-8000-000000000005","qty":100,"batch":"A7-E1"},
 {"product":"a7200000-0000-4000-8000-000000000006","qty":100,"batch":"A7-F1"},
 {"product":"a7200000-0000-4000-8000-000000000007","qty":50,"batch":"A7-G1"}]');
-- Sales (export, EUR, no VAT): A 100 x 40, B 50 x 11, C 20 x 40 (second customer), E 10 x 5 (below cost), G 50 x 20 (all of G1).
-- D: 30 pieces reserved for a confirmed order that is not shipped.
select pg_temp.sell('sA','a7100000-0000-4000-8000-000000000011','a7200000-0000-4000-8000-000000000001',100,40);
select pg_temp.sell('sB','a7100000-0000-4000-8000-000000000011','a7200000-0000-4000-8000-000000000002',50,11);
select pg_temp.sell('sC','a7100000-0000-4000-8000-000000000012','a7200000-0000-4000-8000-000000000003',20,40);
select pg_temp.sell('sE','a7100000-0000-4000-8000-000000000011','a7200000-0000-4000-8000-000000000005',10,5);
select pg_temp.sell('sG','a7100000-0000-4000-8000-000000000011','a7200000-0000-4000-8000-000000000007',50,20);
select pg_temp.sell('sD','a7100000-0000-4000-8000-000000000011','a7200000-0000-4000-8000-000000000004',30,20,false);
-- S2 brings G again (G2, 40 pieces) after G1 was sold out.
select pg_temp.ship('A7-S2','[{"product":"a7200000-0000-4000-8000-000000000007","qty":40,"batch":"A7-G2"}]');
reset role;
-- History: D and E arrived 100 days ago; E was shipped 30 days ago; G1 arrived 120 days ago and was sold out 100 days ago.
update public.inventory_movements set created_at=now()-interval '100 days' where movement_type='receipt' and batch_id in (pg_temp.batch('A7-D1'),pg_temp.batch('A7-E1'));
update public.inventory_batches set received_at=now()-interval '100 days' where id in (pg_temp.batch('A7-D1'),pg_temp.batch('A7-E1'));
update public.inventory_movements set created_at=now()-interval '120 days' where movement_type='receipt' and batch_id=pg_temp.batch('A7-G1');
update public.inventory_movements m set created_at=now()-interval '30 days' from public.sale_items i where i.id=m.sale_item_id and i.sale_id=pg_temp.id('sE') and m.movement_type='issue';
update public.inventory_movements m set created_at=now()-interval '100 days' from public.sale_items i where i.id=m.sale_item_id and i.sale_id=pg_temp.id('sG') and m.movement_type='issue';
-- 25 more pieces of D1 on the road (virtual warehouse): goods on the road are not stock that lies.
insert into public.inventory_balances(batch_id,warehouse_id,uom,quantity_on_hand)
 select pg_temp.batch('A7-D1'),id,'piece',25 from public.warehouses where is_virtual order by code limit 1;

-- ABC by revenue for 120 days (KZT at 500, no VAT):
--   A 100 x 40 x 500 = 2 000 000 (cost 500 000, profit 1 500 000)    C 20 x 40 x 500 = 400 000 (cost 100 000, profit 300 000)
--   B 50 x 11 x 500 =   275 000 (cost 250 000, profit 25 000)      G 50 x 20 x 500 = 500 000 (cost 250 000, profit 250 000)
--   E 10 x 5 x 500  =    25 000 (cost 50 000, profit -25 000)
--   Total 3 200 000. Order A, G, C, B, E; before: 0, 2 000 000 (62.5 %), 2 500 000 (78.1 %), 2 900 000 (90.6 %), 3 175 000 (99.2 %)
--   -> A, A (crosses 80 % from below), A (78.1 % < 80 %), B, C.
--   Profit: positive total 2 075 000; order A 1 500 000, C 300 000, G 250 000, B 25 000, E -25 000;
--   before: 0, 72.3 %, 86.7 %, 98.8 % -> A, A, B, C; E loses money -> C.
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$
declare r jsonb := public.assortment_abc(current_date-120,current_date,'revenue');
        p jsonb := public.assortment_abc(current_date-120,current_date,'profit');
        pr jsonb := public.profitability_report('product',current_date-120,current_date);
        x jsonb;
begin
 assert r->'totals'->>'revenue'='3200000.00' and r->'totals'->>'profit'='2050000.00' and (r->'totals'->>'products')::int=5,
   'totals: revenue 3 200 000, profit 2 050 000 (with the loss of E), five products sold: '||(r->'totals')::text;
 assert (select string_agg(e->>'sku'||':'||(e->>'class'),',' order by o) from jsonb_array_elements(r->'rows') with ordinality t(e,o))
        ='A7-A:A,A7-G:A,A7-C:A,A7-B:B,A7-E:C','by revenue: '||(r->'rows')::text;
 assert (select string_agg(e->>'sku'||':'||(e->>'class'),',' order by o) from jsonb_array_elements(p->'rows') with ordinality t(e,o))
        ='A7-A:A,A7-C:A,A7-G:B,A7-B:C,A7-E:C','by profit: '||(p->'rows')::text;
 x:=pg_temp.row(r,'A7-C');
 assert x->>'revenue_class'='A' and x->>'profit_class'='A' and x->>'revenue_share_pct'='12.50' and x->>'revenue_cum_pct'='90.63'
    and x->>'profit'='300000.00' and x->>'margin_pct'='75.00' and x->>'customers'='1' and x->>'stock_pieces'='10.000','C: '||x::text;
 x:=pg_temp.row(r,'A7-G');
 assert x->>'revenue_class'='A' and x->>'profit_class'='B' and x->>'stock_pieces'='40.000','G: A by revenue, B by profit, 40 of G2 in stock: '||x::text;
 x:=pg_temp.row(r,'A7-E');
 assert x->>'profit'='-25000.00' and x->>'profit_class'='C' and x->>'margin_pct'='-100.00' and x->'profit_share_pct'='null'::jsonb,'E loses money: '||x::text;
 assert r->'classes'->'A'->>'products'='3' and r->'classes'->'A'->>'revenue'='2900000.00' and r->'classes'->'C'->>'products'='1',
   'classes: '||(r->'classes')::text;
 -- One revenue and one profit with the profitability report by product.
 assert (select bool_and(pg_temp.row(r,split_part(y->>'name',' · ',1))->>'revenue'=y->>'revenue_net'
                     and pg_temp.row(r,split_part(y->>'name',' · ',1))->>'profit'=y->>'profit') from jsonb_array_elements(pr->'rows') y),
   'the same revenue and profit as the profitability report';
 -- A period without sales: no rows, a zero total and no error.
 assert public.assortment_abc(current_date-400,current_date-300,'revenue')->'rows'='[]'::jsonb;
 perform pg_temp.fails($q$select public.assortment_abc(current_date,current_date-1,'revenue')$q$,'период');
 perform pg_temp.fails($q$select public.assortment_abc(current_date-1,current_date,'margin')$q$,'выручка или прибыль');
end $$;

-- Stock that does not sell, 8 weeks and 26 weeks of stock (today):
--   D: 100 on hand, 30 reserved -> 70 free; arrived 100 days ago, never shipped -> idle 100 days; 70 x 5 000 = 350 000.
--   E: 90 free; arrived 100 days ago, shipped 30 days ago -> idle 30 days (< 56); 10 in 13 weeks -> 90 / (10/13) = 117 weeks
--      of stock -> «лишний запас», 450 000.
--   F: 100 free, arrived today, never shipped -> idle 0, not shown.   G: G1 sold out 100 days ago, G2 arrived today -> idle 0.
--   A: 100 free, shipped today; 100 in 13 weeks -> 13 weeks of stock. B: 50 / (50/13) = 13. C: 10 / (20/13) = 6.5. Not shown.
do $$
declare s jsonb := public.idle_stock(8,26);
        w jsonb := public.idle_stock(4,26);
        x jsonb;
begin
 assert (select string_agg(e->>'sku'||':'||(e->>'kind'),',' order by o) from jsonb_array_elements(s->'rows') with ordinality t(e,o)
          where e->>'sku' like 'A7-%')='A7-E:overstock,A7-D:idle','8 weeks: '||(s->'rows')::text;
 x:=pg_temp.row(s,'A7-D');
 assert x->>'pieces'='70.000' and x->>'cost_kzt'='350000.00' and (x->>'idle_days')::int=100 and x->'last_sale'='null'::jsonb
    and x->>'stock_since'=(current_date-100)::text,'D: '||x::text;
 x:=pg_temp.row(s,'A7-E');
 assert x->>'pieces'='90.000' and x->>'cost_kzt'='450000.00' and (x->>'idle_days')::int=30 and x->>'cover_weeks'='117.0'
    and x->>'sold_13w'='10.000' and x->>'last_sale'=(current_date-30)::text,'E: '||x::text;
 assert pg_temp.row(s,'A7-F') is null and pg_temp.row(s,'A7-G') is null,'just arrived and restocked after a sell-out are not idle';
 assert pg_temp.row(w,'A7-E')->>'kind'='idle','4 weeks: E (30 days without shipments) is idle';
 assert (s->'totals'->'idle'->>'cost_kzt')::numeric>=350000 and (s->'totals'->'overstock'->>'cost_kzt')::numeric>=450000;
 perform pg_temp.fails($q$select public.idle_stock(1,26)$q$,'от 2 до 104');
 perform pg_temp.fails($q$select public.idle_stock(8,1)$q$,'от 4 до 208');
end $$;
reset role;

-- The balance on the road exists, but is not in the stock (D above: 70, not 95).
do $$begin
 assert exists (select 1 from public.inventory_balances b join public.warehouses w on w.id=b.warehouse_id where w.is_virtual and b.batch_id=pg_temp.batch('A7-D1'));
 assert not exists (select 1 from private.assortment_free_stock() s join public.warehouses w on w.id=s.warehouse_id where w.is_virtual);
end $$;

-- Without purchase prices: ABC by revenue without profit, no ABC by profit, the stock without money.
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000002',true);
set local role authenticated;
do $$
declare r jsonb := public.assortment_abc(current_date-120,current_date,'revenue');
        s jsonb := public.idle_stock(8,26);
begin
 assert r->'totals'->>'revenue'='3200000.00' and r->'totals'->'profit'='null'::jsonb and not (r->>'amounts')::boolean;
 assert (select bool_and(x->'profit'='null'::jsonb and x->'margin_pct'='null'::jsonb and x->'profit_class'='null'::jsonb) from jsonb_array_elements(r->'rows') x),
   'no profit in any row';
 assert pg_temp.row(s,'A7-D')->'cost_kzt'='null'::jsonb and s->'totals'->'idle'->'cost_kzt'='null'::jsonb and pg_temp.row(s,'A7-D')->>'pieces'='70.000';
 perform pg_temp.fails($q$select public.assortment_abc(current_date-120,current_date,'profit')$q$,'Закупочные цены');
end $$;
reset role;
-- The marketer: ABC by revenue without stock; the stock report is closed (no stock rights).
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000003',true);
set local role authenticated;
do $$
declare r jsonb := public.assortment_abc(current_date-120,current_date,'revenue');
begin
 assert not (r->>'stock')::boolean and pg_temp.row(r,'A7-A')->'stock_pieces'='null'::jsonb and pg_temp.row(r,'A7-A')->>'class'='A';
 perform pg_temp.fails($q$select public.idle_stock(8,26)$q$,'Нет доступа к отчёту о товаре без продаж');
end $$;
reset role;
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000004',true);
set local role authenticated;
select pg_temp.fails($q$select public.assortment_abc(current_date-120,current_date,'revenue')$q$,'Нет доступа к ABC-анализу');
reset role;
do $$begin
 assert not has_function_privilege('anon','public.assortment_abc(date,date,text)','execute');
 assert not has_function_privilege('anon','public.idle_stock(integer,integer)','execute');
 assert not has_function_privilege('authenticated','private.assortment_free_stock()','execute');
 assert not has_function_privilege('authenticated','private.abc_class(numeric,numeric,numeric)','execute');
end $$;

-- 202701020100: receipts typed in after the fact, 5 days ago. The days count from the actual arrival, not from the typing.
--   E came 100 days ago (the date of its batch), 10 pieces were shipped from it 30 days ago -> 30 days without sales, not 5.
--   D came in two trucks: the first 80 days ago (its receipt), the second 10 days ago (the date of the batch) -> 80 days.
--   G: G1 was sold out, G2 came today -> still not in the list.
update public.inventory_movements set created_at=now()-interval '5 days' where movement_type='receipt' and batch_id in (pg_temp.batch('A7-D1'),pg_temp.batch('A7-E1'));
update public.inventory_batches set received_at=now()-interval '10 days' where id=pg_temp.batch('A7-D1');
update public.shipment_transport_receipts r set received_at=now()-interval '80 days' from public.shipments s where s.id=r.shipment_id and s.project_code='A7-S1';
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$
declare s jsonb := public.idle_stock(8,26);
        w jsonb := public.idle_stock(4,26);
        x jsonb;
begin
 x:=pg_temp.row(w,'A7-E');
 assert (x->>'idle_days')::int=30 and x->>'stock_since'=(current_date-100)::text and x->>'last_sale'=(current_date-30)::text and x->>'kind'='idle',
   'E: the batch was in stock before the shipment from it: '||x::text;
 x:=pg_temp.row(s,'A7-D');
 assert (x->>'idle_days')::int=80 and x->>'stock_since'=(current_date-80)::text and x->>'kind'='idle' and x->>'pieces'='70.000',
   'D: the first of the two trucks: '||x::text;
 assert pg_temp.row(s,'A7-G') is null,'G: restocked today after a sell-out';
end $$;
reset role;
rollback;
\echo assortment_abc: all checks passed
