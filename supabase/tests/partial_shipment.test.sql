-- 202612230100: partial shipment. The order keeps what leaves now; the rest goes to a linked order or is closed with a
-- reason; the shortage is stored and followed to its outcome; the rest waiting for goods is demand. Synthetic data;
-- rolled back. Stock of the fixture: early batch 100, late batch 200; reserved 150 (sale) + 50 (other) = 100 free.
\set ON_ERROR_STOP 1
begin;
set local timezone='UTC';
do $$begin assert current_date<date '2099-01-01','Explicitly revise fixed fixture dates';end$$;
\ir fixtures/order_fulfillment.sql
insert into auth.users(id,email,raw_user_meta_data) select ('ef000000-0000-4000-8000-0000000000'||n)::uuid,n||'@example.invalid',
  jsonb_build_object('full_name','Synthetic '||n) from unnest(array['21','22','23','24']) n;
insert into public.user_roles(user_id,role_id) select ('ef000000-0000-4000-8000-0000000000'||v.n)::uuid,r.id from (values
 ('21','commercial_director'),('22','logistics_director'),('23','commercial_director')) v(n,role) join public.app_roles r on r.code=v.role;
-- 23 may not sell below the margin.
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'ef000000-0000-4000-8000-000000000023',id,'deny','Synthetic deny','ef000000-0000-4000-8000-000000000001' from public.permissions where code='sales.price_below_margin';
insert into public.products(id,internal_sku,name,manufacturer_id,shelf_life_days) values
 ('ef300000-0000-4000-8000-000000000002','SYNTH-NONE','{"ru":"Нет на складе"}','ef100000-0000-4000-8000-000000000001',400),
 ('ef300000-0000-4000-8000-000000000003','SYNTH-FULL','{"ru":"Есть всё"}','ef100000-0000-4000-8000-000000000001',400);
insert into public.inventory_batches(id,product_id,batch_number,manufacture_date,expiry_date,created_by) values
 ('ef400000-0000-4000-8000-000000000003','ef300000-0000-4000-8000-000000000003','SYNTH-B3','2098-11-01','2099-12-06','ef000000-0000-4000-8000-000000000001');
insert into public.inventory_balances(id,batch_id,warehouse_id,uom,quantity_on_hand) values
 ('ef500000-0000-4000-8000-000000000003','ef400000-0000-4000-8000-000000000003','ef200000-0000-4000-8000-000000000001','piece',10);
create function pg_temp.act(p_user text) returns void language sql as $$
 select set_config('request.jwt.claim.sub','ef000000-0000-4000-8000-0000000000'||p_user,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded: %',p_pattern,p_sql;
end $$;
create function pg_temp.k(p text) returns uuid language sql stable security definer as $$ select id from tests.fulfillment_context where k=p $$;
create function pg_temp.keep(p text,p_id uuid) returns void language sql security definer as $$
 insert into tests.fulfillment_context values(p,p_id) on conflict(k) do update set id=excluded.id $$;
create function pg_temp.line(p_item text,p_quantity numeric,p_left numeric,p_decision text,p_reason text default null) returns jsonb language sql stable as $$
 select jsonb_build_object('item_id',pg_temp.k(p_item),'quantity',p_quantity,'left',p_left,'decision',p_decision,'reason',p_reason) $$;
create function pg_temp.split(p_sale text,p_lines jsonb,p_date date default '2099-02-10',p_note text default null) returns jsonb language sql as $$
 select public.split_customer_order_shortage(pg_temp.k(p_sale),p_lines,p_date,p_note) $$;
create function pg_temp.active(p_item uuid) returns numeric language sql stable security definer as $$
 select coalesce(sum(quantity),0) from public.inventory_reservations where sale_item_id=p_item and status='active' $$;
create function pg_temp.reserves_agree() returns boolean language sql stable security definer as $$
 select not exists(select 1 from public.inventory_balances b where b.id::text like 'ef5%' and b.quantity_reserved<>
  (select coalesce(sum(r.quantity),0) from public.inventory_reservations r where r.inventory_balance_id=b.id and r.status='active')) $$;
-- Orders due of a product at the warehouse, as «Хватит ли товара» counts them.
create function pg_temp.due(p_product text) returns jsonb language sql stable security definer as $$
 select data->'orders' from private.stock_cover_rows(current_date-7,current_date-1,('ef300000-0000-4000-8000-00000000000'||p_product)::uuid)
  where warehouse_id='ef200000-0000-4000-8000-000000000001' $$;
create function pg_temp.report() returns jsonb language sql as $$
 select public.order_shortage_report(current_date-2,current_date+2)->'rows' $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. An order the warehouse cannot cover: 150 of 100 free, 20 of none, 5 of 10.
set local role authenticated;
select pg_temp.act('21');
select pg_temp.keep('short',public.create_customer_order('ef100000-0000-4000-8000-000000000002',null,'ef200000-0000-4000-8000-000000000001','2099-01-20',null,'Синтетика: рампа 3'));
select pg_temp.keep('a',public.add_customer_order_item(pg_temp.k('short'),'ef300000-0000-4000-8000-000000000001',150,'piece',10,60,'Синтетическая цена'));
select pg_temp.keep('b',public.add_customer_order_item(pg_temp.k('short'),'ef300000-0000-4000-8000-000000000002',20,'piece',5,60,'Синтетическая цена'));
select pg_temp.keep('c',public.add_customer_order_item(pg_temp.k('short'),'ef300000-0000-4000-8000-000000000003',5,'piece',7,60,'Синтетическая цена'));
select public.reserve_customer_order_item_fefo(pg_temp.k('c'));
select pg_temp.fails('select public.reserve_customer_order_item_fefo(pg_temp.k(''a''))','не хватает 50');

-- 2. Refused, and nothing changes.
select pg_temp.fails($q$select pg_temp.split('short','[]')$q$,'по каким товарам');
select pg_temp.fails($q$select pg_temp.split('short',null)$q$,'по каким товарам');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',149,100,'later')))$q$,'изменился');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('item',150,100,'later')))$q$,'изменился');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,150,'later')))$q$,'меньше заказанного');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,-1,'later')))$q$,'меньше заказанного');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,99.9999,'later')))$q$,'меньше заказанного');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,null,'later')))$q$,'указаны неверно');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later'),pg_temp.line('a',150,90,'later')))$q$,'указаны неверно');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,null)))$q$,'что делать с остатком');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'closed')))$q$,'причину закрытия');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'closed','lost')))$q$,'причину закрытия');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'closed','other')),null,'  ')$q$,'напишите комментарий');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later')),null)$q$,'когда планируете');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later')),current_date-2)$q$,'в прошлом');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,0,'later'),pg_temp.line('b',20,0,'later'),pg_temp.line('c',5,0,'later')))$q$,'Отгружать нечего');
select pg_temp.fails($q$select pg_temp.split('sale',jsonb_build_array(pg_temp.line('item',150,100,'later')))$q$,'верните его к подготовке');
select pg_temp.fails($q$select public.split_customer_order_shortage(gen_random_uuid(),jsonb_build_array(pg_temp.line('a',150,100,'later')),'2099-02-10',null)$q$,'не найден');
-- Logistics reserves and ships, but does not decide what the buyer gets; nor does an employee without a role.
select pg_temp.act('22');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later')))$q$,'Нет права');
select pg_temp.act('24');
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later')))$q$,'Нет права');
select pg_temp.fails($q$select pg_temp.report()$q$,'Нет доступа');
reset role;
do $$begin
 assert not exists(select 1 from public.sale_shortages),'nothing stored by the refusals';
 assert (select count(*) from public.sales where remainder_of_sale_id is not null)=0,'no linked orders by the refusals';
 assert (select sum(quantity) from public.sale_items where sale_id=pg_temp.k('short'))=175,'the order is untouched';
 assert pg_temp.due('1') @> '[]' and not exists(select 1 from jsonb_array_elements(pg_temp.due('1')) x where (x->>'quantity')::numeric=150 and x->>'date'='2099-02-10'),'an ordinary draft is not demand';
end$$;

-- The order was taken three days ago.
update public.sales set sale_date=sale_date-3 where id=pg_temp.k('short');

-- 3. Split by the employee who may not sell below the margin, where every price is below it: the price was agreed.
create temp table saved_margin as select pg_get_functiondef('private.sale_line_margin_check(uuid,uuid,uuid,numeric,text,numeric)'::regprocedure) as def;
do $$declare v text:=(select pg_get_function_arguments('private.sale_line_margin_check(uuid,uuid,uuid,numeric,text,numeric)'::regprocedure));begin
 execute format('create or replace function private.sale_line_margin_check(%s) returns jsonb language sql stable security definer set search_path='''' as $f$select ''{"below":true}''::jsonb$f$',v);
end$$;
set local role authenticated;
select pg_temp.act('23');
select pg_temp.fails($q$select public.set_customer_order_item_price(pg_temp.k('a'),9,'Ниже наценки')$q$,'.');
create temp table result as select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later'),
 pg_temp.line('b',20,0,'closed','out_of_stock')),'2099-02-10','Ждём машину') as r;
reset role;
do $$declare v text:=(select def from saved_margin);begin execute v;end$$;
select pg_temp.keep('rest',(r->>'remainder_id')::uuid) from result;
select pg_temp.keep('rest-a',(select id from public.sale_items where sale_id=pg_temp.k('rest')));
do $$declare o public.sales;d public.sales;c public.sales;i public.sale_items;p public.sale_items;h public.sale_shortages;begin
 select * into o from public.sales where id=pg_temp.k('short');
 select * into d from public.sales where id=pg_temp.k('rest');
 select * into c from public.sales where remainder_of_sale_id=o.id and id<>d.id;
 assert (select r->'unreserved' from result)='[]' and (select r->>'remainder_number' from result)=d.sale_number,'the answer';
 -- The order: 100 reserved from the late batch and the full line as it was.
 assert o.status='reserved','everything that leaves is reserved';
 assert (select jsonb_object_agg(product_id,quantity) from public.sale_items where sale_id=o.id)
  =jsonb_build_object('ef300000-0000-4000-8000-000000000001',100.000,'ef300000-0000-4000-8000-000000000003',5.000),'lines that leave';
 assert pg_temp.active(pg_temp.k('a'))=100 and pg_temp.active(pg_temp.k('c'))=5 and pg_temp.reserves_agree(),'reservations';
 -- The rest: a draft of the same buyer, terms and day, with its own shipment date.
 assert d.status='draft' and d.remainder_of_sale_id=o.id and d.planned_shipment_date='2099-02-10' and d.sale_date=o.sale_date
  and row(d.customer_id,d.warehouse_id,d.contract_id,d.currency_id,d.notes) is not distinct from row(o.customer_id,o.warehouse_id,o.contract_id,o.currency_id,o.notes)
  and d.sale_number<>o.sale_number and d.created_by='ef000000-0000-4000-8000-000000000023','linked order';
 select * into p from public.sale_items where id=pg_temp.k('a');select * into i from public.sale_items where id=pg_temp.k('rest-a');
 assert i.quantity=50 and row(i.product_id,i.uom,i.unit_price,i.required_shelf_life_pct,i.price_source,i.price_reason,i.price_set_by,i.price_snapshot)
  is not distinct from row(p.product_id,p.uom,p.unit_price,p.required_shelf_life_pct,p.price_source,p.price_reason,p.price_set_by,p.price_snapshot),'the rest keeps the price';
 assert i.price_source='manual' and i.price_set_by='ef000000-0000-4000-8000-000000000021','whoever agreed the price stays its author';
 -- The line of which nothing leaves and nothing will: a cancelled order with the line and the reason.
 assert c.status='cancelled' and c.cancelled_at is not null and c.cancellation_reason='Остаток заказа '||o.sale_number||' закрыт: Ждём машину'
  and (select sale_id from public.sale_items where id=pg_temp.k('b'))=c.id,'closed line';
 -- What was decided.
 select * into h from public.sale_shortages where sale_item_id=pg_temp.k('a');
 assert h.sale_id=o.id and h.quantity_before=150 and h.quantity_left=100 and h.decision='later' and h.reason is null and h.note='Ждём машину'
  and h.remainder_sale_id=d.id and h.remainder_item_id=i.id and h.created_by='ef000000-0000-4000-8000-000000000023','shortage of a';
 select * into h from public.sale_shortages where sale_item_id=pg_temp.k('b');
 assert h.quantity_before=20 and h.quantity_left=0 and h.decision='closed' and h.reason='out_of_stock' and h.remainder_sale_id=c.id and h.remainder_item_id=pg_temp.k('b'),'shortage of b';
 assert (select count(*) from public.sale_shortages)=2,'two decisions';
end$$;

-- 4. The rest is demand on its own date although it is a draft; an ordinary draft is not; the closed line is not.
do $$begin
 assert (select sum((x->>'quantity')::numeric) from jsonb_array_elements(pg_temp.due('1')) x where x->>'date'='2099-02-10')=50,'the rest waits as demand';
 assert not exists(select 1 from jsonb_array_elements(coalesce(pg_temp.due('2'),'[]')) x),'a closed rest is not demand';
 assert position('remainder_of_sale_id is not null' in pg_get_functiondef('private.replenishment_snapshot(public.replenishment_profiles)'::regprocedure))>0,'replenishment';
end$$;
set local role authenticated;
select pg_temp.act('21');
do $$declare v jsonb;begin
 v:=public.stock_cover_product('ef300000-0000-4000-8000-000000000001',8);
 assert exists(select 1 from jsonb_array_elements(v->'orders') x where x->>'sale_id'=pg_temp.k('rest')::text and x->>'status'='draft'),'the card names the rest';
end$$;

-- 5. The same page sent twice: the second press meets a changed order and does nothing.
select pg_temp.fails($q$select pg_temp.split('short',jsonb_build_array(pg_temp.line('a',150,100,'later')))$q$,'изменился');

-- 6. The order ships whole as usual: exactly what was left in it.
select public.confirm_customer_order(pg_temp.k('short'));
select pg_temp.act('22');
select public.fulfill_customer_order(pg_temp.k('short'));
reset role;
do $$begin
 assert (select status from public.sales where id=pg_temp.k('short'))='shipped','shipped';
 assert (select sum(abs(quantity)) from public.inventory_movements where sale_id=pg_temp.k('short') and movement_type='issue')=105,'100 + 5 left the warehouse';
 assert pg_temp.reserves_agree(),'reservations after the shipment';
end$$;

-- 7. A shortage found while picking a confirmed order: back to preparation, then 150 → 140, the buyer refused 10.
set local role authenticated;
select pg_temp.act('01');
select public.return_customer_order_to_preparation(pg_temp.k('sale'),'При сборке нашли 140');
select pg_temp.split('sale',jsonb_build_array(pg_temp.line('item',150,140,'closed','customer_refused')),null);
reset role;
do $$declare h public.sale_shortages;begin
 assert pg_temp.active(pg_temp.k('item'))=140 and pg_temp.reserves_agree(),'the reservation follows the order';
 assert (select status from public.sales where id=pg_temp.k('sale'))='reserved';
 select * into h from public.sale_shortages where sale_item_id=pg_temp.k('item');
 assert h.reason='customer_refused' and h.remainder_sale_id is null and h.remainder_item_id is null,'a closed part needs no order';
 assert (select count(*) from public.sales where remainder_of_sale_id=pg_temp.k('sale'))=0;
end$$;
-- An approved letter names batches: the order is not changed under it.
set local role authenticated;
select pg_temp.keep('letter2',public.create_sale_guarantee_letter(pg_temp.k('sale'),'Синтетика'));
select public.change_sale_guarantee_status(pg_temp.k('letter2'),'approved');
select pg_temp.fails($q$select pg_temp.split('sale',jsonb_build_array(pg_temp.line('item',140,100,'later')))$q$,'гарантийное письмо');

-- 8. The rest of a rest. 60 more arrive: 30 leave, 20 wait again. The first shortage stays one row with both outcomes.
reset role;
update public.inventory_balances set quantity_on_hand=quantity_on_hand+30 where id='ef500000-0000-4000-8000-000000000002';
set local role authenticated;
select pg_temp.act('21');
-- Goods still on the way: the decision is kept, the reservation says what is missing.
create temp table second as select pg_temp.split('rest',jsonb_build_array(pg_temp.line('rest-a',50,45,'later')),'2099-03-01') as r;
do $$begin
 assert (select jsonb_array_length(r->'unreserved') from second)=1 and (select r->'unreserved'->0->>'message' from second) ~ 'не хватает' ,'not reserved yet';
 assert (select status from public.sales where id=pg_temp.k('rest'))='draft','stays a draft until reserved';
end$$;
select pg_temp.split('rest',jsonb_build_array(pg_temp.line('rest-a',45,30,'later')),'2099-03-05');
select public.confirm_customer_order(pg_temp.k('rest'));
select public.fulfill_customer_order(pg_temp.k('rest')) from (select pg_temp.act('01')) x;
do $$declare v jsonb:=pg_temp.report();a jsonb;b jsonb;c jsonb;begin
 assert jsonb_array_length(v)=3,'shortages of the buyer, not of the linked orders: '||v::text;
 select x into a from jsonb_array_elements(v) x where x->>'sku'='SYNTH-FF-P' and (x->>'ordered')::numeric=150 and x->>'decision'='later';
 assert (a->>'short')::numeric=50 and (a->>'delivered')::numeric=30 and (a->>'waiting')::numeric=20 and (a->>'amount')::numeric=500
  and a->>'customer'='Synthetic Buyer' and a->>'employee'='Synthetic 23' and a->>'remainder_status'='shipped','followed along the chain: '||a::text;
 select x into b from jsonb_array_elements(v) x where x->>'sku'='SYNTH-NONE';
 assert (b->>'short')::numeric=20 and (b->>'delivered')::numeric=0 and (b->>'waiting')::numeric=0 and b->>'reason'='out_of_stock' and (b->>'amount')::numeric=100,'closed: '||b::text;
 select x into c from jsonb_array_elements(v) x where x->>'reason'='customer_refused';
 assert (c->>'short')::numeric=10 and c->'remainder_id'='null','refused: '||c::text;
end$$;
-- Closing one of the two waiting orders later is the ordinary cancellation.
select public.cancel_customer_order((select id from public.sales where remainder_of_sale_id=pg_temp.k('rest') order by planned_shipment_date limit 1),'Сеть отказалась');
do $$declare a jsonb;begin
 select x into a from jsonb_array_elements(pg_temp.report()) x where x->>'decision'='later';
 assert (a->>'delivered')::numeric=30 and (a->>'waiting')::numeric=15,'5 closed: '||a::text;
end$$;
select pg_temp.fails($q$select public.order_shortage_report('2099-01-02','2099-01-01')$q$,'период');
select pg_temp.fails($q$select public.order_shortage_report(null,'2099-01-01')$q$,'период');
do $$begin assert public.order_shortage_report('2090-01-01','2090-01-31')->'rows'='[]','another period';end$$;
-- Whoever sees orders sees their shortages; nobody edits them.
do $$begin assert (select count(*) from public.sale_shortages)=5,'visible with sales.view';end$$;
select pg_temp.fails('update public.sale_shortages set note=''x''','denied|неизменяема');
select pg_temp.act('24');
do $$begin assert (select count(*) from public.sale_shortages)=0,'hidden without sales.view';end$$;
reset role;
select pg_temp.fails('update public.sale_shortages set note=''x''','неизменяема');
select pg_temp.fails('delete from public.sale_shortages','неизменяема');
-- An order cancelled after all is not a shortage.
update public.guarantee_letters set status='cancelled' where sale_id=pg_temp.k('sale');
set local role authenticated;
select pg_temp.act('01');
select public.cancel_customer_order(pg_temp.k('sale'),'Синтетика');
do $$begin assert jsonb_array_length(pg_temp.report())=2,'a cancelled order leaves the report';end$$;
select pg_temp.fails($q$select pg_temp.split('sale',jsonb_build_array(pg_temp.line('item',140,100,'later')))$q$,'отгружен или отменён');
-- A line reserved in full that the employee leaves for later whole: the goods are free again, and the line moves on with
-- each order of the chain and is counted once.
select pg_temp.keep('two',public.create_customer_order('ef100000-0000-4000-8000-000000000002',null,'ef200000-0000-4000-8000-000000000001','2099-01-20',null,'Синтетика'));
select pg_temp.keep('x',public.add_customer_order_item(pg_temp.k('two'),'ef300000-0000-4000-8000-000000000003',3,'piece',7,60,'Синтетическая цена'));
select pg_temp.keep('y',public.add_customer_order_item(pg_temp.k('two'),'ef300000-0000-4000-8000-000000000001',10,'piece',10,60,'Синтетическая цена'));
select public.reserve_customer_order_item_fefo(pg_temp.k('x'));
select pg_temp.keep('two-rest',(pg_temp.split('two',jsonb_build_array(pg_temp.line('x',3,0,'later'),pg_temp.line('y',10,4,'later')))->>'remainder_id')::uuid);
select pg_temp.keep('y-rest',(select id from public.sale_items where sale_id=pg_temp.k('two-rest') and id<>pg_temp.k('x')));
do $$begin
 assert pg_temp.active(pg_temp.k('x'))=0 and pg_temp.reserves_agree(),'the goods are free again';
 assert (select sale_id from public.sale_items where id=pg_temp.k('x'))=pg_temp.k('two-rest'),'the line moved whole';
end$$;
select pg_temp.split('two-rest',jsonb_build_array(pg_temp.line('x',3,0,'later'),pg_temp.line('y-rest',6,5,'closed','shelf_life')));
do $$declare v jsonb:=(select jsonb_object_agg(x->>'sku',jsonb_build_array((x->>'short')::numeric,(x->>'waiting')::numeric,(x->>'delivered')::numeric))
  from jsonb_array_elements(pg_temp.report()) x where x->>'sale_id'=pg_temp.k('two')::text);begin
 assert v='{"SYNTH-FULL":[3,3,0],"SYNTH-FF-P":[6,5,0]}','each piece is counted once: '||v::text;
end$$;
reset role;

-- 9. The rhythm: a rest being prepared is not «готовит заказ», an ordinary draft is.
insert into public.sales(id,sale_number,customer_id,warehouse_id,sale_date,planned_shipment_date,status,created_by,created_at)
 select gen_random_uuid(),'SYNTH-R-'||d,'ef100000-0000-4000-8000-000000000002','ef200000-0000-4000-8000-000000000001',private.business_today()-d,private.business_today()-d,'shipped',
  'ef000000-0000-4000-8000-000000000001',now()-make_interval(days=>d) from unnest(array[20,30,40]) d;
create function pg_temp.draft_on() returns text language sql as $$
 select x->>'draft_on' from jsonb_array_elements(public.customer_order_rhythm()->'rows') x where x->>'customer'='Synthetic Buyer' $$;
do $$begin
 perform pg_temp.act('01');
 assert exists(select 1 from public.sales where customer_id='ef100000-0000-4000-8000-000000000002' and status='draft' and remainder_of_sale_id is not null),'a rest is waiting';
 assert pg_temp.draft_on() is null,'the rest is not a new order';
 perform public.create_customer_order('ef100000-0000-4000-8000-000000000002',null,'ef200000-0000-4000-8000-000000000001','2099-01-20',null,'Новый');
 assert pg_temp.draft_on() is not null,'an ordinary draft is';
end$$;

-- 10. A past sale is conducted whole; closed to the API role without a session and to the server key.
do $$begin
 assert not has_function_privilege('anon','public.split_customer_order_shortage(uuid,jsonb,date,text)','EXECUTE');
 assert not has_function_privilege('service_role','public.split_customer_order_shortage(uuid,jsonb,date,text)','EXECUTE');
 assert not has_function_privilege('anon','public.order_shortage_report(date,date)','EXECUTE');
 assert not has_table_privilege('anon','public.sale_shortages','select') and not has_table_privilege('authenticated','public.sale_shortages','insert')
  and not has_table_privilege('authenticated','public.sale_shortages','update');
 assert (select relrowsecurity from pg_class where oid='public.sale_shortages'::regclass);
end$$;
rollback;
