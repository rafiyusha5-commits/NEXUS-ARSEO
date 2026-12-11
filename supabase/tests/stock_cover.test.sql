-- 202612110100: «Хватит ли товара». Synthetic batches (available, in boxes, in quarantine, expired, in the virtual
-- warehouse), lines on the way (by a vehicle on the way, an arrived vehicle, a late one, a cancelled one, unconfirmed,
-- received, of a cancelled shipment, of a transfer, without a date), open orders (confirmed, reserved with a past date,
-- draft, cancelled) and shipped sales around the window; the date of the complete history; rights.
-- Hand calculations next to every check. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('cf000000-0000-4000-8000-000000000001','cover-planner@example.invalid','{"full_name":"Планировщик запаса"}'),
 ('cf000000-0000-4000-8000-000000000002','cover-viewer@example.invalid','{"full_name":"Смотрит запас"}'),
 ('cf000000-0000-4000-8000-000000000003','cover-nostock@example.invalid','{"full_name":"Без остатков"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('cf000000-0000-4000-8000-000000000001','director'),('cf000000-0000-4000-8000-000000000002','marketer'),
 ('cf000000-0000-4000-8000-000000000003','director')) u(id,code) join public.app_roles r on r.code=u.code;
-- Every user is given the reading rights explicitly, so that the test does not depend on the role matrix.
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select u.id::uuid,p.id,'allow','cover test','cf000000-0000-4000-8000-000000000001'
   from (values ('cf000000-0000-4000-8000-000000000001'),('cf000000-0000-4000-8000-000000000002'),('cf000000-0000-4000-8000-000000000003')) u(id)
   cross join public.permissions p
  where p.code in ('purchase_plans.detail','products.view','inventory.view','sales.view','shipments.view');
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'cf000000-0000-4000-8000-000000000001',id,'allow','cover test','cf000000-0000-4000-8000-000000000001'
   from public.permissions where code in ('purchase_plans.create','customers.view','suppliers.view');
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'cf000000-0000-4000-8000-000000000002',id,'deny','cover test','cf000000-0000-4000-8000-000000000001'
   from public.permissions where code in ('purchase_plans.create','customers.view','suppliers.view');
update public.user_permission_overrides set effect='deny'
 where user_id='cf000000-0000-4000-8000-000000000003' and permission_id=(select id from public.permissions where code='inventory.view');

insert into public.counterparties(id,roles,legal_name,short_name,country,status) values
 ('cf100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Cover supplier Oy',null,'FI','active'),
 ('cf100000-0000-4000-8000-000000000002',array['customer'],'ТОО Покупатель запаса','Покупатель','KZ','active');
insert into public.warehouses(id,code,name,city,country) values
 ('cf200000-0000-4000-8000-000000000001','CV-ALA','{"ru":"Запас Алматы"}','Алматы','KZ'),
 ('cf200000-0000-4000-8000-000000000002','CV-AST','{"ru":"Запас Астана"}','Астана','KZ');
insert into public.products(id,internal_sku,name,manufacturer_id,status,shelf_life_days) values
 ('cf300000-0000-4000-8000-000000000001','CV-P1','{"ru":"Товар запаса"}','cf100000-0000-4000-8000-000000000001','active',365),
 ('cf300000-0000-4000-8000-000000000002','CV-P2','{"ru":"Без пересчёта коробки"}','cf100000-0000-4000-8000-000000000001','active',365);
insert into public.product_packaging(product_id,uom,units_per_parent) values ('cf300000-0000-4000-8000-000000000001','box',12);
insert into public.product_suppliers(product_id,supplier_id,is_primary,status)
 select p,'cf100000-0000-4000-8000-000000000001',true,'active'
   from (values ('cf300000-0000-4000-8000-000000000001'::uuid),('cf300000-0000-4000-8000-000000000002'::uuid)) v(p)
 on conflict (product_id,supplier_id) do update set status='active';
insert into public.product_identifiers(product_id,identifier_type,value,counterparty_id) values
 ('cf300000-0000-4000-8000-000000000001','supplier_sku','FZ-1001','cf100000-0000-4000-8000-000000000001'),
 ('cf300000-0000-4000-8000-000000000001','gtin','4600000000017',null);

-- The tests live in the business zone (scripts/test-db.sh), so current_date is the business today of the functions.
create function pg_temp.d(p_days int) returns date language sql stable as $$ select current_date+p_days $$;
-- Noon of a business day, as a moment.
create function pg_temp.at(p_days int) returns timestamptz language sql stable as $$
 select ((current_date+p_days)::timestamp + time '12:00') at time zone 'Asia/Almaty' $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
create function pg_temp.row(p jsonb,p_product text,p_warehouse text) returns jsonb language sql immutable as $$
 select r from jsonb_array_elements(p->'rows') r where r->>'product_id'=p_product and r->>'warehouse_id'=p_warehouse $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table cover_ids(first uuid, again uuid);
grant select, insert on cover_ids to authenticated;

-- Synthetic facts only: the guards of the operations are bypassed to build them, not for any tested function.
set session_replication_role=replica;
insert into public.inventory_batches(id,product_id,batch_number,manufacture_date,expiry_date,status,created_by) values
 ('cf400000-0000-4000-8000-000000000001','cf300000-0000-4000-8000-000000000001','CV-B1',pg_temp.d(-165),pg_temp.d(200),'available','cf000000-0000-4000-8000-000000000001'),
 ('cf400000-0000-4000-8000-000000000002','cf300000-0000-4000-8000-000000000001','CV-B2',null,pg_temp.d(100),'available','cf000000-0000-4000-8000-000000000001'),
 ('cf400000-0000-4000-8000-000000000003','cf300000-0000-4000-8000-000000000001','CV-B3',null,pg_temp.d(300),'quarantine','cf000000-0000-4000-8000-000000000001'),
 ('cf400000-0000-4000-8000-000000000004','cf300000-0000-4000-8000-000000000001','CV-B4',null,pg_temp.d(-1),'available','cf000000-0000-4000-8000-000000000001'),
 ('cf400000-0000-4000-8000-000000000005','cf300000-0000-4000-8000-000000000001','CV-B5',null,pg_temp.d(150),'available','cf000000-0000-4000-8000-000000000001'),
 ('cf400000-0000-4000-8000-000000000006','cf300000-0000-4000-8000-000000000002','CV-B6',null,pg_temp.d(100),'available','cf000000-0000-4000-8000-000000000001');
insert into public.inventory_balances(id,batch_id,warehouse_id,uom,quantity_on_hand,quantity_reserved) values
 ('cf500000-0000-4000-8000-000000000001','cf400000-0000-4000-8000-000000000001','cf200000-0000-4000-8000-000000000001','piece',100,30),
 ('cf500000-0000-4000-8000-000000000002','cf400000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001','box',5,0),
 ('cf500000-0000-4000-8000-000000000003','cf400000-0000-4000-8000-000000000003','cf200000-0000-4000-8000-000000000001','piece',20,0),
 ('cf500000-0000-4000-8000-000000000004','cf400000-0000-4000-8000-000000000004','cf200000-0000-4000-8000-000000000001','piece',7,0),
 ('cf500000-0000-4000-8000-000000000005','cf400000-0000-4000-8000-000000000005',(select id from public.warehouses where code='IN_TRANSIT'),'piece',999,0),
 ('cf500000-0000-4000-8000-000000000006','cf400000-0000-4000-8000-000000000006','cf200000-0000-4000-8000-000000000002','box',3,0);

insert into public.shipments(id,shipment_number,type,supplier_id,route_id,process_template_id,currency_id,destination_warehouse_id,
                             responsible_user_id,created_by,status,planned_arrival_date)
select v.id::uuid,v.n,v.t,'cf100000-0000-4000-8000-000000000001',
       (select id from public.routes where status='active' order by created_at limit 1),
       (select id from public.process_templates where code='import_eu_kz' and version=1),(select id from public.currencies where code='EUR'),
       'cf200000-0000-4000-8000-000000000001','cf000000-0000-4000-8000-000000000001','cf000000-0000-4000-8000-000000000001',v.s,v.a
  from (values ('cf600000-0000-4000-8000-000000000001','CV-IMP-1','import','in_transit',pg_temp.d(12)),
               ('cf600000-0000-4000-8000-000000000002','CV-IMP-CANCEL','import','cancelled',pg_temp.d(5)),
               ('cf600000-0000-4000-8000-000000000003','CV-TRF','domestic_transfer','in_transit',pg_temp.d(5)),
               ('cf600000-0000-4000-8000-000000000004','CV-IMP-NODATE','import','planning',null::date)) v(id,n,t,s,a);
insert into public.shipment_transports(id,shipment_id,sequence_no,status,planned_arrival_date,actual_arrival_date) values
 ('cf700000-0000-4000-8000-000000000001','cf600000-0000-4000-8000-000000000001',1,'in_transit',pg_temp.d(10),null),
 ('cf700000-0000-4000-8000-000000000002','cf600000-0000-4000-8000-000000000001',2,'arrived',pg_temp.d(-1),pg_temp.d(-1)),
 ('cf700000-0000-4000-8000-000000000003','cf600000-0000-4000-8000-000000000001',3,'planned',pg_temp.d(-3),null),
 ('cf700000-0000-4000-8000-000000000004','cf600000-0000-4000-8000-000000000001',4,'cancelled',pg_temp.d(5),null);
insert into public.shipment_items(shipment_id,shipment_transport_id,product_id,uom,ordered_quantity,confirmed_quantity,shipped_quantity,received_quantity) values
 -- on the way by vehicle 1: 200 on day +10
 ('cf600000-0000-4000-8000-000000000001','cf700000-0000-4000-8000-000000000001','cf300000-0000-4000-8000-000000000001','piece',200,200,200,null),
 -- vehicle 2 arrived, not unloaded: 5 boxes = 60 available today
 ('cf600000-0000-4000-8000-000000000001','cf700000-0000-4000-8000-000000000002','cf300000-0000-4000-8000-000000000001','box',5,5,null,null),
 -- vehicle 3 was due three days ago: 50 late, not counted
 ('cf600000-0000-4000-8000-000000000001','cf700000-0000-4000-8000-000000000003','cf300000-0000-4000-8000-000000000001','piece',50,50,null,null),
 -- vehicle 4 cancelled: ignored
 ('cf600000-0000-4000-8000-000000000001','cf700000-0000-4000-8000-000000000004','cf300000-0000-4000-8000-000000000001','piece',70,70,70,null),
 -- ordered, not confirmed by the supplier: 80 apart
 ('cf600000-0000-4000-8000-000000000001',null,'cf300000-0000-4000-8000-000000000001','piece',80,null,null,null),
 -- already received: ignored
 ('cf600000-0000-4000-8000-000000000001','cf700000-0000-4000-8000-000000000001','cf300000-0000-4000-8000-000000000002','piece',33,33,33,33),
 ('cf600000-0000-4000-8000-000000000002',null,'cf300000-0000-4000-8000-000000000001','piece',500,500,500,null),
 ('cf600000-0000-4000-8000-000000000003',null,'cf300000-0000-4000-8000-000000000001','piece',40,40,40,null),
 -- confirmed, no date anywhere: 15 apart
 ('cf600000-0000-4000-8000-000000000004',null,'cf300000-0000-4000-8000-000000000001','piece',15,15,null,null);

insert into public.sales(id,sale_number,customer_id,warehouse_id,sale_date,planned_shipment_date,status,created_by,shipped_at) values
 ('cf800000-0000-4000-8000-000000000001','CV-O1','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(0),pg_temp.d(2),'confirmed','cf000000-0000-4000-8000-000000000001',null),
 ('cf800000-0000-4000-8000-000000000002','CV-O2','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-6),pg_temp.d(-5),'reserved','cf000000-0000-4000-8000-000000000001',null),
 ('cf800000-0000-4000-8000-000000000003','CV-O3','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(0),pg_temp.d(1),'draft','cf000000-0000-4000-8000-000000000001',null),
 ('cf800000-0000-4000-8000-000000000004','CV-O4','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(0),pg_temp.d(1),'cancelled','cf000000-0000-4000-8000-000000000001',null),
 ('cf800000-0000-4000-8000-000000000011','CV-S1','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-1),pg_temp.d(-1),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(-1)),
 ('cf800000-0000-4000-8000-000000000012','CV-S2','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-10),pg_temp.d(-10),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(-10)),
 ('cf800000-0000-4000-8000-000000000013','CV-S3','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-30),pg_temp.d(-30),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(-30)),
 ('cf800000-0000-4000-8000-000000000014','CV-S4','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(0),pg_temp.d(0),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(0)),
 ('cf800000-0000-4000-8000-000000000015','CV-S5','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-60),pg_temp.d(-60),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(-60)),
 ('cf800000-0000-4000-8000-000000000016','CV-S6','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000001',pg_temp.d(-5),pg_temp.d(-5),'cancelled','cf000000-0000-4000-8000-000000000001',null),
 ('cf800000-0000-4000-8000-000000000017','CV-S7','cf100000-0000-4000-8000-000000000002','cf200000-0000-4000-8000-000000000002',pg_temp.d(-5),pg_temp.d(-5),'shipped','cf000000-0000-4000-8000-000000000001',pg_temp.at(-5));
insert into public.sale_items(id,sale_id,product_id,quantity,uom) values
 ('cf900000-0000-4000-8000-000000000001','cf800000-0000-4000-8000-000000000001','cf300000-0000-4000-8000-000000000001',30,'piece'),
 ('cf900000-0000-4000-8000-000000000002','cf800000-0000-4000-8000-000000000002','cf300000-0000-4000-8000-000000000001',1,'box'),
 ('cf900000-0000-4000-8000-000000000003','cf800000-0000-4000-8000-000000000003','cf300000-0000-4000-8000-000000000001',99,'piece'),
 ('cf900000-0000-4000-8000-000000000004','cf800000-0000-4000-8000-000000000004','cf300000-0000-4000-8000-000000000001',98,'piece'),
 ('cf900000-0000-4000-8000-000000000011','cf800000-0000-4000-8000-000000000011','cf300000-0000-4000-8000-000000000001',10,'piece'),
 ('cf900000-0000-4000-8000-000000000012','cf800000-0000-4000-8000-000000000012','cf300000-0000-4000-8000-000000000001',20,'piece'),
 ('cf900000-0000-4000-8000-000000000013','cf800000-0000-4000-8000-000000000013','cf300000-0000-4000-8000-000000000001',2,'box'),
 ('cf900000-0000-4000-8000-000000000023','cf800000-0000-4000-8000-000000000013','cf300000-0000-4000-8000-000000000001',2,'piece'),
 ('cf900000-0000-4000-8000-000000000014','cf800000-0000-4000-8000-000000000014','cf300000-0000-4000-8000-000000000001',1000,'piece'),
 ('cf900000-0000-4000-8000-000000000015','cf800000-0000-4000-8000-000000000015','cf300000-0000-4000-8000-000000000001',500,'piece'),
 ('cf900000-0000-4000-8000-000000000016','cf800000-0000-4000-8000-000000000016','cf300000-0000-4000-8000-000000000001',77,'piece'),
 ('cf900000-0000-4000-8000-000000000017','cf800000-0000-4000-8000-000000000017','cf300000-0000-4000-8000-000000000001',14,'piece');
-- The confirmed order holds 30 of batch 1.
insert into public.inventory_reservations(sale_item_id,inventory_balance_id,batch_id,quantity,remaining_shelf_life_pct,status,created_by,uom,sale_quantity)
values ('cf900000-0000-4000-8000-000000000001','cf500000-0000-4000-8000-000000000001','cf400000-0000-4000-8000-000000000001',30,54.79,'active','cf000000-0000-4000-8000-000000000001','piece',30);
set session_replication_role=origin;

set role authenticated;
-- 1. The planner, before the date of the complete history.
select set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000001',true);
do $$
declare v jsonb := public.stock_cover(8); a jsonb; b jsonb; c jsonb;
begin
  -- 8 weeks = 56 days up to yesterday; the history is not confirmed.
  assert v->>'from' = pg_temp.d(-56)::text and v->>'to' = pg_temp.d(-1)::text and (v->>'days')::int = 56, format('window %s', v);
  assert not (v->>'confirmed')::boolean and not (v->>'shortened')::boolean and (v->>'can_set_history')::boolean, 'not confirmed yet';
  assert exists (select 1 from jsonb_array_elements(v->'warehouses') w where w->>'code' = 'CV-ALA'), 'real warehouse listed';
  assert not exists (select 1 from jsonb_array_elements(v->'warehouses') w where w->>'code' = 'IN_TRANSIT'), 'the virtual one is not';
  assert exists (select 1 from jsonb_array_elements(v->'suppliers') s where s->>'name' = 'Cover supplier Oy'), 'supplier for the filter';

  a := pg_temp.row(v, 'cf300000-0000-4000-8000-000000000001', 'cf200000-0000-4000-8000-000000000001');
  -- Stock: batch 1 — 100, batch 2 — 5 boxes × 12 = 60; quarantine 20 and expired 7 apart; the virtual warehouse not at all.
  assert (a->>'on_hand')::numeric = 160 and (a->>'reserved')::numeric = 30 and (a->>'unusable')::numeric = 27, format('stock %s', a);
  assert a->>'nearest_expiry' = pg_temp.d(100)::text, 'nearest expiry of the usable stock';
  -- On the way: arrived vehicle 60 today, vehicle 1 — 200 on day +10; late 50, no date 15, unconfirmed 80 apart.
  assert a->'inbound' = jsonb_build_array(jsonb_build_object('date', pg_temp.d(0), 'quantity', 60), jsonb_build_object('date', pg_temp.d(10), 'quantity', 200)), format('inbound %s', a->'inbound');
  assert (a->>'inbound_overdue')::numeric = 50 and (a->>'inbound_undated')::numeric = 15 and (a->>'unconfirmed')::numeric = 80, format('apart %s', a);
  -- Orders: the reserved one dated five days ago is due today, 1 box = 12; the confirmed 30 on day +2; draft and cancelled not.
  assert a->'orders' = jsonb_build_array(jsonb_build_object('date', pg_temp.d(0), 'quantity', 12), jsonb_build_object('date', pg_temp.d(2), 'quantity', 30)), format('orders %s', a->'orders');
  -- Sales: day -1 — 10, day -10 — 20, day -30 — 2 boxes + 2 = 26; today 1000, day -60 500 and the cancelled 77 are not.
  assert (a->>'sold')::numeric = 56 and (a->>'sale_days')::int = 3 and not (a->>'uom_unknown')::boolean, format('sales %s', a);
  assert a->>'sku' = 'CV-P1' and a->>'supplier' = 'Cover supplier Oy' and a->'articles' = '["FZ-1001"]' and a->'barcodes' = '["4600000000017"]', format('info %s', a);

  b := pg_temp.row(v, 'cf300000-0000-4000-8000-000000000001', 'cf200000-0000-4000-8000-000000000002');
  assert (b->>'sold')::numeric = 14 and (b->>'on_hand')::numeric = 0 and b->'inbound' = '[]' and b->'orders' = '[]', format('Astana %s', b);
  c := pg_temp.row(v, 'cf300000-0000-4000-8000-000000000002', 'cf200000-0000-4000-8000-000000000002');
  assert (c->>'uom_unknown')::boolean and (c->>'on_hand')::numeric = 0, format('boxes without the conversion are flagged, not guessed: %s', c);
  assert pg_temp.row(v, 'cf300000-0000-4000-8000-000000000002', 'cf200000-0000-4000-8000-000000000001') is null, 'a received line makes no row';
end $$;

-- 2. The card of the product.
do $$
declare v jsonb := public.stock_cover_product('cf300000-0000-4000-8000-000000000001', 8); x jsonb;
begin
  assert v->'product'->>'box_pieces' = '12' and v->'product'->>'supplier' = 'Cover supplier Oy', format('product %s', v->'product');
  assert jsonb_array_length(v->'rows') = 2, 'Almaty and Astana';
  -- Batches by expiry; the virtual warehouse is not shown.
  assert (select jsonb_agg(b->>'batch') from jsonb_array_elements(v->'batches') b) = '["CV-B4","CV-B2","CV-B1","CV-B3"]', format('batches %s', v->'batches');
  x := v->'batches'->0; assert (x->>'expired')::boolean, 'expired batch marked';
  -- ОСГ of batch 1: 200 of 365 days left = 54.79 %; of batch 2 (no manufacture date): 100 / 365 = 27.40 %.
  assert v->'batches'->2->>'shelf_pct' = '54.79' and v->'batches'->1->>'shelf_pct' = '27.40', format('shelf %s', v->'batches');
  -- Lines on the way: vehicles 1, 2, 3, the unconfirmed line and the line without a date (not the cancelled vehicle,
  -- the received line, the cancelled shipment or the transfer).
  assert jsonb_array_length(v->'inbound') = 5, format('inbound %s', v->'inbound');
  assert exists (select 1 from jsonb_array_elements(v->'inbound') i where (i->>'arrived')::boolean and (i->>'quantity')::numeric = 60
                   and i->>'arrival' = pg_temp.d(-1)::text), 'arrived vehicle with its date';
  assert exists (select 1 from jsonb_array_elements(v->'inbound') i where i->'quantity' = 'null' and (i->>'ordered')::numeric = 80), 'unconfirmed';
  -- Orders with the reserve: 30 of 30 for the confirmed one, none for the reserved-status one.
  assert (select jsonb_agg(jsonb_build_array(o->>'sale_number', (o->>'reserved')::numeric, o->>'customer')) from jsonb_array_elements(v->'orders') o)
         = '[["CV-O2", 0, "Покупатель"], ["CV-O1", 30, "Покупатель"]]', format('orders %s', v->'orders');
  -- 13 weeks: Almaty 10 + 20 + 26 + 500 (day -60) = 556, Astana 14; today's 1000 not.
  assert (select sum((w->>'quantity')::numeric) from jsonb_array_elements(v->'weekly') w) = 570, format('weekly %s', v->'weekly');
  assert (select sum((w->>'quantity')::numeric) from jsonb_array_elements(v->'weekly') w where w->>'warehouse_id' = 'cf200000-0000-4000-8000-000000000001') = 556, 'weekly Almaty';
  perform pg_temp.fails('select public.stock_cover_product(''cf300000-0000-4000-8000-0000000000ff'', 8)', 'Товар не найден');
  perform pg_temp.fails('select public.stock_cover(0)', 'от 1 до 52');
end $$;

-- 3. The date of the complete history: the viewer cannot set it; the planner can, once per decision.
select set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000002',true);
select pg_temp.fails(format('select public.set_sales_history_start(%L, %L)', pg_temp.d(-20), 'Продажи в Nexus полные'), 'правом создавать планы закупок');
do $$
declare v jsonb := public.stock_cover(8); w jsonb := public.stock_cover_product('cf300000-0000-4000-8000-000000000001', 8);
begin
  assert not (v->>'can_set_history')::boolean, 'viewer cannot set the date';
  -- Without «Поставщики: просмотр» and «Покупатели: просмотр» the names are not returned, the numbers are.
  assert pg_temp.row(v, 'cf300000-0000-4000-8000-000000000001', 'cf200000-0000-4000-8000-000000000001')->'supplier' = 'null', 'supplier hidden';
  assert v->'suppliers' = '[]' and w->'product'->'supplier' = 'null', 'suppliers hidden';
  assert (select bool_and(o->'customer' = 'null') from jsonb_array_elements(w->'orders') o), 'customers hidden';
  assert (pg_temp.row(v, 'cf300000-0000-4000-8000-000000000001', 'cf200000-0000-4000-8000-000000000001')->>'sold')::numeric = 56, 'numbers stay';
end $$;

select set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000001',true);
select pg_temp.fails(format('select public.set_sales_history_start(%L, %L)', pg_temp.d(1), 'Завтра'), 'не позже сегодняшней');
select pg_temp.fails(format('select public.set_sales_history_start(%L, %L)', pg_temp.d(-20), ' a '), 'основание');
insert into cover_ids
select public.set_sales_history_start(pg_temp.d(-20), 'Продажи в Nexus полные с этой даты'),
       public.set_sales_history_start(pg_temp.d(-20), 'Продажи в Nexus полные с этой даты');
do $$
declare v jsonb := public.stock_cover(8); a jsonb;
begin
  assert (select first = again from cover_ids), 'the same decision twice is one row';
  -- The window starts at day -20: 20 days; sales of days -1 and -10 = 30; day -30 is before the complete history.
  assert v->>'from' = pg_temp.d(-20)::text and (v->>'days')::int = 20 and (v->>'confirmed')::boolean and (v->>'shortened')::boolean, format('window %s', v);
  assert v->>'complete_from' = pg_temp.d(-20)::text and v->>'set_by' = 'Планировщик запаса' and v->>'reason' = 'Продажи в Nexus полные с этой даты', 'who and why';
  a := pg_temp.row(v, 'cf300000-0000-4000-8000-000000000001', 'cf200000-0000-4000-8000-000000000001');
  assert (a->>'sold')::numeric = 30 and (a->>'sale_days')::int = 2, format('sales after the date %s', a);
  -- Two weeks are inside the complete history: 14 days, not shortened, the same two sales.
  v := public.stock_cover(2);
  assert v->>'from' = pg_temp.d(-14)::text and (v->>'days')::int = 14 and not (v->>'shortened')::boolean, format('two weeks %s', v);
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.sales_history_coverage) = 1, 'one decision row';
  assert exists (select 1 from public.audit_log where action = 'sales_history_start_set' and actor_user_id = 'cf000000-0000-4000-8000-000000000001'
                   and after_data->>'complete_from' = pg_temp.d(-20)::text), 'the decision is in the audit log';
end $$;

-- 4. Without «Остатки: просмотр» neither the list nor the card; no direct access to the table.
set role authenticated;
select set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000003',true);
select pg_temp.fails('select public.stock_cover(8)', 'Нужны права');
select pg_temp.fails('select public.stock_cover_product(''cf300000-0000-4000-8000-000000000001'', 8)', 'Нужны права');
select pg_temp.fails('select public.set_sales_history_start(current_date, ''Попытка'')', 'правом создавать планы закупок');
select pg_temp.fails('select count(*) from public.sales_history_coverage', 'permission denied');
reset role;
rollback;
