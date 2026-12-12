-- 202612110200: «Заказ поставщику». The supplier's products (active links, active products), the numbers of «Хватит ли
-- товара» with the squares of the daily sales, the usable batches, the main hub; the settings of a supplier — checked,
-- canonical, kept with their history and the audit log; rights. Hand calculations next to every check. Rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('ce000000-0000-4000-8000-000000000001','order-planner@example.invalid','{"full_name":"Закупщик"}'),
 ('ce000000-0000-4000-8000-000000000002','order-viewer@example.invalid','{"full_name":"Смотрит заказ"}'),
 ('ce000000-0000-4000-8000-000000000003','order-nostock@example.invalid','{"full_name":"Без остатков"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('ce000000-0000-4000-8000-000000000001','director'),('ce000000-0000-4000-8000-000000000002','marketer'),
 ('ce000000-0000-4000-8000-000000000003','director')) u(id,code) join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select u.id::uuid,p.id,'allow','order test','ce000000-0000-4000-8000-000000000001'
   from (values ('ce000000-0000-4000-8000-000000000001'),('ce000000-0000-4000-8000-000000000002'),('ce000000-0000-4000-8000-000000000003')) u(id)
   cross join public.permissions p where p.code in ('purchase_plans.detail','products.view','inventory.view','sales.view','shipments.view','suppliers.view');
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'ce000000-0000-4000-8000-000000000001',id,'allow','order test','ce000000-0000-4000-8000-000000000001' from public.permissions where code='purchase_plans.create';
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'ce000000-0000-4000-8000-000000000002',id,'deny','order test','ce000000-0000-4000-8000-000000000001' from public.permissions where code='purchase_plans.create';
update public.user_permission_overrides set effect='deny'
 where user_id='ce000000-0000-4000-8000-000000000003' and permission_id=(select id from public.permissions where code='inventory.view');

insert into public.counterparties(id,roles,legal_name,country,status) values
 ('ce100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Order supplier Oy','FI','active'),
 ('ce100000-0000-4000-8000-000000000002',array['manufacturer','supplier'],'Other supplier AB','SE','active'),
 ('ce100000-0000-4000-8000-000000000003',array['customer'],'ТОО Покупатель заказа','KZ','active');
insert into public.products(id,internal_sku,name,manufacturer_id,status,shelf_life_days) values
 ('ce300000-0000-4000-8000-000000000001','OR-P1','{"ru":"Товар заказа"}','ce100000-0000-4000-8000-000000000001','active',365),
 ('ce300000-0000-4000-8000-000000000002','OR-P2','{"ru":"Товар другого поставщика"}','ce100000-0000-4000-8000-000000000002','active',365),
 ('ce300000-0000-4000-8000-000000000003','OR-P3','{"ru":"Снят с продажи"}','ce100000-0000-4000-8000-000000000001','discontinued',365);
insert into public.product_packaging(product_id,uom,units_per_parent) values
 ('ce300000-0000-4000-8000-000000000001','box',12),('ce300000-0000-4000-8000-000000000001','pallet',600),('ce300000-0000-4000-8000-000000000001','truck',19800);
insert into public.product_suppliers(product_id,supplier_id,is_primary,status) values
 ('ce300000-0000-4000-8000-000000000001','ce100000-0000-4000-8000-000000000001',true,'active'),
 ('ce300000-0000-4000-8000-000000000002','ce100000-0000-4000-8000-000000000002',true,'active'),
 ('ce300000-0000-4000-8000-000000000003','ce100000-0000-4000-8000-000000000001',true,'active')
 on conflict (product_id,supplier_id) do update set status='active';
-- The tests live in the business zone (scripts/test-db.sh), so current_date is the business today of the functions.
create function pg_temp.d(p_days int) returns date language sql stable as $$ select current_date+p_days $$;
create function pg_temp.at(p_days int) returns timestamptz language sql stable as $$
 select ((current_date+p_days)::timestamp + time '12:00') at time zone 'Asia/Almaty' $$;
create function pg_temp.wh(p_code text) returns uuid language sql stable as $$ select id from public.warehouses where code=p_code $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.row(p jsonb,p_warehouse uuid) returns jsonb language sql immutable as $$
 select r from jsonb_array_elements(p->'rows') r where r->>'warehouse_id'=p_warehouse::text $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table order_ids(first uuid, again uuid, normalized uuid);
grant select, insert, update on order_ids to authenticated;

set session_replication_role=replica;
insert into public.inventory_batches(id,product_id,batch_number,expiry_date,status,created_by) values
 ('ce400000-0000-4000-8000-000000000001','ce300000-0000-4000-8000-000000000001','OR-B1',pg_temp.d(100),'available','ce000000-0000-4000-8000-000000000001'),
 ('ce400000-0000-4000-8000-000000000002','ce300000-0000-4000-8000-000000000001','OR-B2',pg_temp.d(-1),'available','ce000000-0000-4000-8000-000000000001'),
 ('ce400000-0000-4000-8000-000000000003','ce300000-0000-4000-8000-000000000001','OR-B3',pg_temp.d(50),'quarantine','ce000000-0000-4000-8000-000000000001');
insert into public.inventory_balances(batch_id,warehouse_id,uom,quantity_on_hand,quantity_reserved) values
 ('ce400000-0000-4000-8000-000000000001',pg_temp.wh('AKT'),'piece',100,0),
 ('ce400000-0000-4000-8000-000000000002',pg_temp.wh('AKT'),'piece',5,0),
 ('ce400000-0000-4000-8000-000000000003',pg_temp.wh('AKT'),'piece',7,0);
insert into public.sales(id,sale_number,customer_id,warehouse_id,sale_date,planned_shipment_date,status,created_by,shipped_at) values
 ('ce800000-0000-4000-8000-000000000001','OR-S1','ce100000-0000-4000-8000-000000000003',pg_temp.wh('AKT'),pg_temp.d(-1),pg_temp.d(-1),'shipped','ce000000-0000-4000-8000-000000000001',pg_temp.at(-1)),
 ('ce800000-0000-4000-8000-000000000002','OR-S2','ce100000-0000-4000-8000-000000000003',pg_temp.wh('AKT'),pg_temp.d(-2),pg_temp.d(-2),'shipped','ce000000-0000-4000-8000-000000000001',pg_temp.at(-2)),
 ('ce800000-0000-4000-8000-000000000003','OR-S3','ce100000-0000-4000-8000-000000000003',pg_temp.wh('AKT'),pg_temp.d(-2),pg_temp.d(-2),'shipped','ce000000-0000-4000-8000-000000000001',pg_temp.at(-2)),
 ('ce800000-0000-4000-8000-000000000004','OR-S4','ce100000-0000-4000-8000-000000000003',pg_temp.wh('ALA'),pg_temp.d(-3),pg_temp.d(-3),'shipped','ce000000-0000-4000-8000-000000000001',pg_temp.at(-3)),
 ('ce800000-0000-4000-8000-000000000005','OR-S5','ce100000-0000-4000-8000-000000000003',pg_temp.wh('AKT'),pg_temp.d(-3),pg_temp.d(-3),'shipped','ce000000-0000-4000-8000-000000000001',pg_temp.at(-3));
insert into public.sale_items(sale_id,product_id,quantity,uom) values
 -- Aktobe: day -1 — 4; day -2 — 1 + 3 in two orders = 4 that day. Almaty: day -3 — 2 boxes = 24.
 ('ce800000-0000-4000-8000-000000000001','ce300000-0000-4000-8000-000000000001',4,'piece'),
 ('ce800000-0000-4000-8000-000000000002','ce300000-0000-4000-8000-000000000001',1,'piece'),
 ('ce800000-0000-4000-8000-000000000003','ce300000-0000-4000-8000-000000000001',3,'piece'),
 ('ce800000-0000-4000-8000-000000000004','ce300000-0000-4000-8000-000000000001',2,'box'),
 -- Another supplier's product does not come in.
 ('ce800000-0000-4000-8000-000000000005','ce300000-0000-4000-8000-000000000002',9,'piece');
insert into public.sales_history_coverage(complete_from,reason,created_by) values (pg_temp.d(-5),'Полная история в тесте','ce000000-0000-4000-8000-000000000001');
set session_replication_role=origin;

set role authenticated;
select set_config('request.jwt.claim.sub','ce000000-0000-4000-8000-000000000001',true);
do $$
declare v jsonb := public.supplier_order(null, 8); s jsonb; a jsonb; b jsonb;
begin
  -- Without a supplier: the suppliers to choose with their number of active products (the discontinued one is not).
  s := (select x from jsonb_array_elements(v->'suppliers') x where x->>'name' = 'Order supplier Oy');
  assert (s->>'products')::int = 1, format('suppliers %s', v->'suppliers');
  assert v->'rows' is null, 'no rows without a supplier';

  v := public.supplier_order('ce100000-0000-4000-8000-000000000001', 8);
  -- The window starts at the complete history, day -5: 5 days.
  assert (v->>'days')::int = 5 and v->>'from' = pg_temp.d(-5)::text, format('window %s', v);
  assert v->'hub'->>'code' = 'AKT', 'Aktobe is the main hub';
  assert v->'settings' = 'null' and (v->>'can_edit')::boolean and v->'supplier'->>'name' = 'Order supplier Oy', 'no settings yet';
  assert (select jsonb_agg(p->>'sku') from jsonb_array_elements(v->'products') p) = '["OR-P1"]', format('products %s', v->'products');
  assert v->'products'->0->>'box_pieces' = '12' and v->'products'->0->>'pallet_pieces' = '600' and v->'products'->0->>'truck_pieces' = '19800', 'packaging';
  -- Aktobe: 4 + 4 = 8 pieces, squares 16 + 16 = 32 (two orders of day -2 are one day of 4). Almaty: 24, square 576.
  a := pg_temp.row(v, pg_temp.wh('AKT')); b := pg_temp.row(v, pg_temp.wh('ALA'));
  assert (a->>'sold')::numeric = 8 and (a->>'sold_sq')::numeric = 32 and (a->>'on_hand')::numeric = 100, format('Aktobe %s', a);
  assert (b->>'sold')::numeric = 24 and (b->>'sold_sq')::numeric = 576, format('Almaty %s', b);
  assert not exists (select 1 from jsonb_array_elements(v->'rows') r where r->>'product_id' <> 'ce300000-0000-4000-8000-000000000001'), 'only the supplier''s products';
  -- Usable batches only: the expired and the quarantined are not.
  assert jsonb_array_length(v->'batches') = 1 and (v->'batches'->0->>'quantity')::numeric = 100 and v->'batches'->0->>'expiry' = pg_temp.d(100)::text, format('batches %s', v->'batches');
  perform pg_temp.fails('select public.supplier_order(''ce100000-0000-4000-8000-0000000000ff'', 8)', 'Поставщик не найден');
  perform pg_temp.fails('select public.supplier_order(''ce100000-0000-4000-8000-000000000003'', 8)', 'Поставщик не найден');
end $$;

-- Settings: checked; the viewer cannot save them.
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box","extra":1}','Тест')$q$, 'Неизвестные');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":0,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box"}','Тест')$q$, 'от 1 до 365');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14.5,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box"}','Тест')$q$, 'целые');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":4,"minShelfPct":0,"defaultUnit":"box"}','Тест')$q$, 'от 0 до 3');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":"abc","transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":"x","minShelfPct":"y","defaultUnit":"box"}','Тест')$q$, 'целые');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":"x","minShelfPct":0,"defaultUnit":"box"}','Тест')$q$, 'от 0 до 3');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1,"minShelfPct":"y","defaultUnit":"box"}','Тест')$q$, 'ОСГ');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"truck"}','Тест')$q$, 'короб или паллета');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box","units":{"ce300000-0000-4000-8000-000000000002":"pallet"}}','Тест')$q$, 'не этого поставщика');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box"}',' a ')$q$, 'основание');
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box","units":{"not-an-id":"pallet"}}','Тест')$q$, 'не этого поставщика');
select set_config('request.jwt.claim.sub','ce000000-0000-4000-8000-000000000002',true);
select pg_temp.fails($q$select public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":14,"transitDays":30,"distributionDays":3,"coverDays":30,"serviceZ":1.65,"minShelfPct":0,"defaultUnit":"box"}','Тест')$q$, 'правом создавать планы закупок');
do $$ begin assert not (public.supplier_order('ce100000-0000-4000-8000-000000000001', 8)->>'can_edit')::boolean, 'viewer cannot edit'; end $$;

select set_config('request.jwt.claim.sub','ce000000-0000-4000-8000-000000000001',true);
insert into order_ids(first, again) select
 public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":10,"transitDays":20,"distributionDays":5,"coverDays":30,"serviceZ":1,"minShelfPct":70,"defaultUnit":"box","units":{"CE300000-0000-4000-8000-000000000001":"pallet"}}','Сроки по договору'),
 public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":10,"transitDays":20,"distributionDays":5,"coverDays":30,"serviceZ":1,"minShelfPct":70,"defaultUnit":"box","units":{"ce300000-0000-4000-8000-000000000001":"pallet"}}','Сроки по договору');
-- The same unit as the default is not kept: units become empty, a new decision.
update order_ids set normalized = public.set_supplier_order_settings('ce100000-0000-4000-8000-000000000001','{"productionDays":10,"transitDays":20,"distributionDays":5,"coverDays":30,"serviceZ":1,"minShelfPct":70,"defaultUnit":"box","units":{"ce300000-0000-4000-8000-000000000001":"box"}}','Все товары коробами');
do $$
declare v jsonb := public.supplier_order('ce100000-0000-4000-8000-000000000001', 8);
begin
  assert (select first = again and normalized <> first from order_ids), 'a repeat is one row, a change is a new one';
  assert v->'settings' = '{"units": {}, "coverDays": 30, "serviceZ": 1, "defaultUnit": "box", "minShelfPct": 70, "transitDays": 20, "productionDays": 10, "distributionDays": 5}'::jsonb, format('settings %s', v->'settings');
  assert v->>'settings_by' = 'Закупщик' and v->>'settings_reason' = 'Все товары коробами', 'who and why';
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.supplier_order_settings where supplier_id = 'ce100000-0000-4000-8000-000000000001') = 2, 'two decisions';
  assert (select settings->'units' from public.supplier_order_settings where id = (select first from order_ids)) = '{"ce300000-0000-4000-8000-000000000001": "pallet"}', 'the pallet kept, the id in lower case';
  assert (select count(*) from public.audit_log where action = 'supplier_order_settings_set' and actor_user_id = 'ce000000-0000-4000-8000-000000000001') = 2, 'audit log';
end $$;

-- Without «Остатки: просмотр» nothing; no direct access to the table.
set role authenticated;
select set_config('request.jwt.claim.sub','ce000000-0000-4000-8000-000000000003',true);
select pg_temp.fails('select public.supplier_order(null, 8)', 'Нужны права');
select pg_temp.fails('select count(*) from public.supplier_order_settings', 'permission denied');
reset role;
rollback;
