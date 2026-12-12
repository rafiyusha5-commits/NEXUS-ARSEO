-- 202612110300: «В план закупок». An order becomes a draft purchase plan without a forecast: the lines as the order
-- showed them, boxes and pallets, a repeated request, goods already in an unfinished plan, every check of the lines,
-- rights; the usual approval; orders of a supplier do not supersede each other, a new version supersedes its source;
-- editing a line keeps the need. Hand calculations next to every check. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('cd000000-0000-4000-8000-000000000001','plan-order-logistics@example.invalid','{"full_name":"Логистика заказа"}'),
 ('cd000000-0000-4000-8000-000000000002','plan-order-director@example.invalid','{"full_name":"Директор заказа"}'),
 ('cd000000-0000-4000-8000-000000000003','plan-order-viewer@example.invalid','{"full_name":"Смотрит заказ"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('cd000000-0000-4000-8000-000000000001','logistics_director'),('cd000000-0000-4000-8000-000000000002','director'),
 ('cd000000-0000-4000-8000-000000000003','commercial_director')) u(id,code) join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select u.id::uuid,p.id,'allow','plan order test','cd000000-0000-4000-8000-000000000002'
   from (values ('cd000000-0000-4000-8000-000000000001'),('cd000000-0000-4000-8000-000000000002'),('cd000000-0000-4000-8000-000000000003')) u(id)
   cross join public.permissions p where p.code in ('purchase_plans.detail','products.view','inventory.view','sales.view','shipments.view');
insert into public.counterparties(id,roles,legal_name,country,status) values
 ('cd100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Plan order supplier Oy','FI','active'),
 ('cd100000-0000-4000-8000-000000000002',array['manufacturer','supplier'],'Other plan supplier AB','SE','active');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('cd300000-0000-4000-8000-000000000001','PO-P1','{"ru":"Товар заказа 1"}','cd100000-0000-4000-8000-000000000001','active'),
 ('cd300000-0000-4000-8000-000000000002','PO-P2','{"ru":"Товар заказа 2"}','cd100000-0000-4000-8000-000000000001','active'),
 ('cd300000-0000-4000-8000-000000000003','PO-P3','{"ru":"Чужой товар"}','cd100000-0000-4000-8000-000000000002','active');
-- P1: box 12, pallet 600; P2: box 10, no pallet.
insert into public.product_packaging(product_id,uom,units_per_parent) values
 ('cd300000-0000-4000-8000-000000000001','box',12),('cd300000-0000-4000-8000-000000000001','pallet',600),('cd300000-0000-4000-8000-000000000002','box',10);
insert into public.product_suppliers(product_id,supplier_id,is_primary,status) values
 ('cd300000-0000-4000-8000-000000000001','cd100000-0000-4000-8000-000000000001',true,'active'),
 ('cd300000-0000-4000-8000-000000000002','cd100000-0000-4000-8000-000000000001',true,'active'),
 ('cd300000-0000-4000-8000-000000000003','cd100000-0000-4000-8000-000000000002',true,'active')
 on conflict (product_id,supplier_id) do update set status='active';
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
-- An order with lines; p_extra changes one field of the first line.
create function pg_temp.plan(p_request text, p_lines jsonb, p_name text default 'Заказ январь', p_horizon int default 65, p_reason text default 'Заказ по расчёту')
returns uuid language sql as $$
 select public.create_purchase_plan_from_order(p_request::uuid,'cd100000-0000-4000-8000-000000000001',p_name,p_horizon,p_lines,p_reason) $$;
create function pg_temp.line(p_product int, p_unit text, p_units numeric, p_recommended numeric) returns jsonb language sql immutable as $$
 select jsonb_build_object('productId', format('cd300000-0000-4000-8000-%s', lpad(p_product::text,12,'0')), 'unit', p_unit, 'units', p_units,
   'recommendedUnits', p_recommended, 'need', 185.4, 'stock', 130, 'reserved', 20, 'inbound', 24, 'safety', 25.562, 'spoiled', 0) $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table plan_ids(name text primary key, id uuid);
grant select, insert on plan_ids to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000001',true);
-- Checks of the lines.
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(3,'box',1,1)))$q$, 'товар не этого поставщика');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)||'{"productId":"not-an-id"}'))$q$, 'товар не этого поставщика');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1), pg_temp.line(1,'box',2,2)))$q$, 'повторяется');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1.5,1)))$q$, 'целыми');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)||'{"units":"5"}'))$q$, 'целыми');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)||'{"need":"x"}'))$q$, 'Проверьте числа');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)||'{"reserved":200}'))$q$, 'Резерв больше');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'truck',1,1)))$q$, 'короб или паллета');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)||'{"extra":1}'))$q$, 'Проверьте строки');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(2,'pallet',1,1)))$q$, 'сколько штук');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',0,5)))$q$, 'ни одного товара');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', '[]')$q$, 'нет строк');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)), 'Я')$q$, 'название');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)), 'Заказ', 0)$q$, 'от 1 до 730');
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-0000000000a1', jsonb_build_array(pg_temp.line(1,'box',1,1)), 'Заказ', 65, ' a ')$q$, 'основание');

-- 1. P1: 5 boxes as recommended; P2: 3 boxes instead of 2; a line of zero is not a line of the plan.
insert into plan_ids values ('A', pg_temp.plan('cd900000-0000-4000-8000-000000000001', jsonb_build_array(pg_temp.line(1,'box',5,5), pg_temp.line(2,'box',3,2))));
-- The same request again (a double click): the same plan. The same request with other lines: refused.
insert into plan_ids values ('A again', pg_temp.plan('cd900000-0000-4000-8000-000000000001', jsonb_build_array(pg_temp.line(1,'box',5,5), pg_temp.line(2,'box',3,2))));
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-000000000001', jsonb_build_array(pg_temp.line(1,'box',6,5)))$q$, 'другими строками');
-- A new request with the same goods while the plan is a draft: refused, the plan is named.
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-000000000002', jsonb_build_array(pg_temp.line(1,'pallet',1,1)), 'Второй заказ')$q$, 'незавершённом плане закупок: Заказ январь \(черновик\)');
do $$
declare p public.purchase_plans; l1 public.purchase_plan_lines; l2 public.purchase_plan_lines;
begin
  assert (select id from plan_ids where name='A') = (select id from plan_ids where name='A again'), 'a repeat is the same plan';
  select * into p from public.purchase_plans where id = (select id from plan_ids where name='A');
  -- No forecast, the first plan of the supplier's orders, a draft for 65 days from today.
  assert p.source = 'supplier_order' and p.forecast_id is null and p.version = 1 and p.status = 'draft', format('plan %s', to_jsonb(p));
  assert p.horizon_start = current_date and p.horizon_end = current_date + 64 and p.name = 'Заказ январь', 'horizon';
  select * into l1 from public.purchase_plan_lines where purchase_plan_id = p.id and product_id = 'cd300000-0000-4000-8000-000000000001';
  select * into l2 from public.purchase_plan_lines where purchase_plan_id = p.id and product_id = 'cd300000-0000-4000-8000-000000000002';
  -- P1: 5 × 12 = 60 recommended and ordered; the need, stock, reserve, inbound, safety as the order showed.
  assert l1.approved_quantity = 60 and l1.suggested_quantity = 60 and l1.rounded_quantity = 60 and l1.rounding_uom = 'box' and l1.pack_multiple = 12, format('P1 %s', to_jsonb(l1));
  assert l1.forecast_demand = 185.4 and l1.stock_on_hand = 130 and l1.stock_reserved = 20 and l1.stock_in_transit = 24 and l1.safety_stock = 25.562 and l1.comment is null, 'P1 snapshot';
  -- P2: recommended 2 × 10 = 20, ordered 3 × 10 = 30, the change in the comment.
  assert l2.approved_quantity = 30 and l2.suggested_quantity = 20 and l2.comment = 'Рекомендовано 2, заказано 3 (коробов)', format('P2 %s', to_jsonb(l2));
end $$;

-- 2. Rights: without «Планы закупок: изменение» no plan.
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000003',true);
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-000000000009', jsonb_build_array(pg_temp.line(1,'box',1,1)))$q$, 'правами создавать и изменять');

-- 3. The usual approval; two orders of a supplier with different goods are both approved.
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000001',true);
select public.remove_purchase_plan_line((select id from public.purchase_plan_lines where purchase_plan_id=(select id from plan_ids where name='A') and product_id='cd300000-0000-4000-8000-000000000002'));
insert into plan_ids values ('B', pg_temp.plan('cd900000-0000-4000-8000-000000000003', jsonb_build_array(pg_temp.line(2,'box',4,4)), 'Заказ P2'));
select public.submit_purchase_plan(id) from plan_ids where name in ('A','B');
select public.review_purchase_plan(id, true, 'Проверено') from plan_ids where name in ('A','B');
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000002',true);
select public.approve_purchase_plan((select id from plan_ids where name='A'));
select public.approve_purchase_plan((select id from plan_ids where name='B'));
do $$ begin
  assert (select bool_and(status = 'approved') from public.purchase_plans where id in (select id from plan_ids where name in ('A','B'))), 'orders do not supersede each other';
  assert (select version from public.purchase_plans where id = (select id from plan_ids where name='B')) = 2, 'the second order plan of the supplier';
end $$;
-- An approved plan without a shipment still holds its goods.
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000001',true);
select pg_temp.fails($q$select pg_temp.plan('cd900000-0000-4000-8000-000000000004', jsonb_build_array(pg_temp.line(1,'box',1,1)), 'Третий заказ')$q$, 'утверждён, поставка не создана');

-- 4. A new version of A: number 3, no forecast, lines copied; editing a line keeps the need; approved, it supersedes A only.
insert into plan_ids values ('A2', public.create_purchase_plan_version((select id from plan_ids where name='A')));
select public.upsert_purchase_plan_line((select id from plan_ids where name='A2'),'cd300000-0000-4000-8000-000000000001',130,24,20,25.562,0,60,'box',12,72,null,'Добавили короб');
select public.submit_purchase_plan((select id from plan_ids where name='A2'));
select public.review_purchase_plan((select id from plan_ids where name='A2'), true, 'Проверено');
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000002',true);
select public.approve_purchase_plan((select id from plan_ids where name='A2'));
reset role;
do $$
declare v public.purchase_plans;
begin
  select * into v from public.purchase_plans where id = (select id from plan_ids where name='A2');
  assert v.version = 3 and v.source = 'supplier_order' and v.forecast_id is null and v.based_on_id = (select id from plan_ids where name='A') and v.status = 'approved', format('version %s', to_jsonb(v));
  assert (select forecast_demand = 185.4 and approved_quantity = 72 from public.purchase_plan_lines where purchase_plan_id = v.id), 'the need of the order is kept';
  assert (select status from public.purchase_plans where id = (select id from plan_ids where name='A')) = 'superseded', 'A is superseded by its version';
  assert (select status from public.purchase_plans where id = (select id from plan_ids where name='B')) = 'approved', 'B stays approved';
  assert (select count(*) from public.supplier_order_plans where supplier_id = 'cd100000-0000-4000-8000-000000000001') = 2, 'two requests made plans';
  assert exists (select 1 from public.audit_log where entity_type = 'purchase_plans' and entity_id = (select id::text from plan_ids where name='A')), 'the plan is in the audit log';
end $$;
-- A plan of an order with a forecast, or a forecast plan without one, is not possible.
select pg_temp.fails($q$update public.purchase_plans set source='forecast' where id=(select id from plan_ids where name='B')$q$, 'purchase_plans_source_check');
-- No direct access to the requests.
set role authenticated;
select set_config('request.jwt.claim.sub','cd000000-0000-4000-8000-000000000001',true);
select pg_temp.fails('select count(*) from public.supplier_order_plans', 'permission denied');
reset role;
rollback;
