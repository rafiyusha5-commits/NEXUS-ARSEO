-- One walk: seed :walk_seed, :walk_steps operations in a world of its own, rolled back. Included by
-- operations_walk.test.sql, which explains it; adds the operations that succeeded to :walk_done.
begin;
set local timezone='Asia/Almaty';
-- compiling the rules costs more than running them on a world this small
set local jit=off;
\ir accounting_rules.sql

insert into auth.users(id,email,raw_user_meta_data) values
 ('0a000000-0000-4000-8000-000000000001','walk@example.invalid','{"full_name":"Synthetic walker"}'),
 ('0a000000-0000-4000-8000-000000000002','walk-2@example.invalid','{"full_name":"Synthetic approver"}');
insert into public.user_roles(user_id,role_id) select u::uuid,r.id from unnest(array['0a000000-0000-4000-8000-000000000001','0a000000-0000-4000-8000-000000000002']) u
 cross join public.app_roles r where r.code in ('director','administrator');
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('0a100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Walk supplier','FI','WALK-1'),
 ('0a100000-0000-4000-8000-000000000002',array['customer'],'Walk customer','KZ','WALK-2');
insert into public.warehouses(id,code,name,country,city) values
 ('0a200000-0000-4000-8000-000000000001','WLK1','{"ru":"Склад 1"}','KZ','Актобе'),('0a200000-0000-4000-8000-000000000002','WLK2','{"ru":"Склад 2"}','KZ','Алматы');
insert into public.products(id,internal_sku,name,manufacturer_id,shelf_life_days) values
 ('0a300000-0000-4000-8000-000000000001','WALK-A','{"ru":"Товар А"}','0a100000-0000-4000-8000-000000000001',400),
 ('0a300000-0000-4000-8000-000000000002','WALK-B','{"ru":"Товар Б"}','0a100000-0000-4000-8000-000000000001',300);
insert into public.product_packaging(product_id,uom,units_per_parent) select p.id,'box',12 from public.products p where p.internal_sku like 'WALK-%';
create temp table walk_ids(kind text, id uuid, primary key(kind,id)) on commit drop;
grant all on walk_ids to authenticated;
create temp table walk_log(seed int, step int, op text, outcome text) on commit drop;

-- One random row of the world. Mostly a row the operation fits (p_fit), sometimes any: refusals are checked too.
create function pg_temp.one(p_kind text, p_fit text default null) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare v uuid; q text := case p_kind
  when 'shipment' then 'public.shipments x where x.project_code like ''WALK%'''
  when 'truck' then 'public.shipment_transports x join public.shipments s on s.id=x.shipment_id where s.project_code like ''WALK%'''
  when 'item' then 'public.shipment_items x join public.shipments s on s.id=x.shipment_id where s.project_code like ''WALK%'''
  when 'order' then 'public.sales x where x.customer_id=''0a100000-0000-4000-8000-000000000002'''
  when 'line' then 'public.sale_items x join public.sales s on s.id=x.sale_id where s.customer_id=''0a100000-0000-4000-8000-000000000002'''
  when 'balance' then 'public.inventory_balances x where x.warehouse_id::text like ''0a2%'''
  when 'batch' then 'public.inventory_batches x where x.product_id::text like ''0a3%'''
  when 'expense' then 'public.expenses x join public.shipments s on s.id=x.shipment_id where s.project_code like ''WALK%'''
  when 'calculation' then 'public.cost_calculations x join public.shipments s on s.id=x.shipment_id where s.project_code like ''WALK%'''
  when 'document' then 'public.inventory_operation_documents x where x.from_warehouse_id::text like ''0a2%'''
  when 'return_item' then 'public.customer_return_items x join public.customer_returns r on r.id=x.return_id where r.customer_id=''0a100000-0000-4000-8000-000000000002'''
  when 'product' then 'public.products x where x.internal_sku like ''WALK-%'''
  when 'warehouse' then 'public.warehouses x where x.code like ''WLK%''' end;
begin
 if p_fit is not null and random()<0.85 then
  execute 'select id from (select x.id, row_number() over (order by x.ctid) n, count(*) over () c from '||q||' and ('||p_fit||')) y where n=1+floor($1*c)' into v using random();
 end if;
 if v is null then execute 'select id from (select x.id, row_number() over (order by x.ctid) n, count(*) over () c from '||q||') y where n=1+floor($1*c)' into v using random(); end if;
 return v;
end $$;
create function pg_temp.any_of(variadic p text[]) returns text language sql volatile as $$ select p[1+floor(random()*cardinality(p))::int] $$;
-- What the receiving screen sends for a truck: some of its lines, sometimes one that does not belong to it.
create function pg_temp.receipt(p_truck uuid) returns jsonb language sql volatile security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_id',i.id,'accepted_quantity',i.ordered_quantity,'batch_number',(array['L-1','L-2','L-3'])[1+floor(random()*3)::int]||p.internal_sku,'expiry_date',(current_date+300)::text)),'[]')
  from public.shipment_items i join public.products p on p.id=i.product_id where p_truck=i.shipment_transport_id and random()<0.8 $$;
create function pg_temp.returned(p_order uuid) returns jsonb language sql volatile security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('sale_item_id',m.sale_item_id,'batch_id',m.batch_id,'quantity',(array[1,2,5])[1+floor(random()*3)::int],'uom',m.uom,'reason_code','refused')),'[]')
  from (select distinct sale_item_id,batch_id,uom from public.inventory_movements where sale_id=p_order and movement_type='issue') m $$;
-- A little, or everything that is free: a batch that is used up and then receives goods again is its own case.
create function pg_temp.portion(p_balance uuid) returns numeric language sql volatile security definer set search_path='' as $$
  select case when random()<0.5 then greatest(quantity_on_hand-quantity_reserved,1) else 1 end from public.inventory_balances where id=p_balance $$;
-- Chains that random single steps complete too rarely: a truck received, an order prepared, a balance used up to nothing,
-- the costs of a shipment closed.
create function pg_temp.arrive(p_truck uuid) returns void language plpgsql as $$
begin
 perform public.change_shipment_transport_status(p_truck,'arrived');
 perform public.receive_shipment_transport(p_truck,null,pg_temp.receipt(p_truck),'Walker');
end $$;
create function pg_temp.prepare(p_order uuid) returns void language plpgsql as $$
declare v_id uuid;
begin
 for v_id in select i.id from public.sale_items i where i.sale_id=p_order and not exists(select 1 from public.inventory_reservations r where r.sale_item_id=i.id and r.status='active') loop perform public.reserve_customer_order_item_fefo(v_id); end loop;
 perform public.confirm_customer_order(p_order);
end $$;
create function pg_temp.use_up(p_balance uuid) returns void language plpgsql as $$
declare v_document uuid;
begin
 select public.create_inventory_operation_document('write_off',current_date,warehouse_id,null,'W','Случайная проверка','Walker') into v_document from public.inventory_balances where id=p_balance;
 perform public.add_inventory_loss_line(v_document,p_balance,(select quantity_on_hand from public.inventory_balances where id=p_balance),null,'damaged');
 perform public.post_inventory_operation_document(v_document);
end $$;
create function pg_temp.close_costs(p_shipment uuid) returns void language plpgsql as $$
declare v_eur uuid := (select id from public.currencies where code='EUR'); v_id uuid;
begin
 for v_id in select id from public.expenses where shipment_id=p_shipment and status='draft' loop perform public.confirm_expense(v_id); end loop;
 for v_id in select id from public.expenses where shipment_id=p_shipment and status in ('confirmed','allocated') and not is_planned loop perform public.allocate_expense(v_id,'by_quantity',v_eur); end loop;
 perform public.approve_shipment_cost(public.calculate_shipment_cost(p_shipment,v_eur));
end $$;
grant execute on all functions in schema pg_temp to authenticated;

create temp table walk_ops(id int generated always as identity, weight int, sql text) on commit drop;
insert into walk_ops(weight,sql) values
 (1,$q$select public.add_shipment_transport(pg_temp.one('shipment'))$q$),
 (5,$q$select public.create_shipment_item(pg_temp.one('shipment'),pg_temp.one('product'),pg_temp.any_of('piece','box','box'),pg_temp.any_of('24','60','240')::numeric,2,(select id from public.currencies where code='EUR'))$q$),
 (8,$q$select public.allocate_shipment_item(i.id,(select t.id from public.shipment_transports t where t.shipment_id=i.shipment_id or random()<0.05 order by random() limit 1),case when random()<0.8 then i.ordered_quantity else 1 end) from public.shipment_items i where i.id=(select pg_temp.one('item','x.shipment_transport_id is null or random()<0.2'))$q$),
 (1,$q$select public.update_shipment_item(pg_temp.one('item'),pg_temp.any_of('1','10','24')::numeric,3)$q$),
 (2,$q$select public.delete_shipment_item(pg_temp.one('item','x.shipment_transport_id is null'))$q$),
 (2,$q$select public.remove_shipment_transport(pg_temp.one('truck'))$q$),
 (5,$q$select public.change_shipment_transport_status(pg_temp.one('truck','exists(select 1 from public.shipment_items i where i.shipment_transport_id=x.id)'),pg_temp.any_of('in_transit','arrived','arrived','arrived'))$q$),
 (1,$q$select public.change_shipment_transport_status(pg_temp.one('truck'),'cancelled')$q$),
 (8,$q$select public.receive_shipment_transport(t,null,pg_temp.receipt(t),'Walker') from (select pg_temp.one('truck','x.status=''arrived'' and exists(select 1 from public.shipment_items i where i.shipment_transport_id=x.id)') t offset 0) x$q$),
 (3,$q$select public.receive_inventory_batch(i.id,'0a200000-0000-4000-8000-000000000001',null,'H-'||pg_temp.any_of('1','2'),null,current_date+300,case when random()<0.7 then i.ordered_quantity else 1 end,null) from public.shipment_items i where i.id=(select pg_temp.one('item','x.shipment_transport_id is null or random()<0.3'))$q$),
 (4,$q$select public.create_customer_order('0a100000-0000-4000-8000-000000000002',null,pg_temp.one('warehouse','x.code=''WLK1'''),current_date+pg_temp.any_of('0','5')::int,null,null)$q$),
 (7,$q$select public.add_customer_order_item(pg_temp.one('order','x.status=''draft'''),pg_temp.one('product'),pg_temp.any_of('1','2','5','14')::numeric,pg_temp.any_of('piece','box'),500,50,'Случайная проверка')$q$),
 (14,$q$select public.reserve_customer_order_item_fefo(pg_temp.one('line','s.status in (''draft'',''reserved'') and not exists(select 1 from public.inventory_reservations r where r.sale_item_id=x.id and r.status=''active'')'))$q$),
 (8,$q$select public.confirm_customer_order(pg_temp.one('order','x.status=''reserved'''))$q$),
 (6,$q$select public.fulfill_customer_order(pg_temp.one('order','x.status=''confirmed'''))$q$),
 (1,$q$select public.cancel_customer_order(pg_temp.one('order'),'Случайная проверка')$q$),
 (3,$q$select public.return_customer_order_to_preparation(pg_temp.one('order','x.status=''confirmed'''),'Случайная проверка')$q$),
 (5,$q$select public.create_customer_return(o,pg_temp.returned(o),'Случайная проверка') from (select pg_temp.one('order','x.status=''shipped''') o offset 0) x$q$),
 (3,$q$select public.decide_customer_return_item(pg_temp.one('return_item','x.decision is null'),pg_temp.any_of('restock','write_off','return_to_supplier'),null,'Случайная проверка')$q$),
 (2,$q$select public.issue_inventory_fifo(b.product_id,'0a200000-0000-4000-8000-000000000001',pg_temp.any_of('piece','box'),1,'W','Случайная проверка') from public.inventory_batches b where b.id=(select pg_temp.one('batch'))$q$),
 (2,$q$select public.regrade_batch_expiry(pg_temp.one('balance','x.quantity_on_hand>x.quantity_reserved'),1,current_date+250,'Случайная проверка')$q$),
 (2,$q$select public.set_inventory_batch_status(pg_temp.one('batch'),pg_temp.any_of('available','available','quarantine','blocked'),'Случайная проверка')$q$),
 (3,$q$select public.create_inventory_operation_document('transfer',current_date,'0a200000-0000-4000-8000-000000000001','0a200000-0000-4000-8000-000000000002','W','Случайная проверка','Walker')$q$),
 (3,$q$select public.create_inventory_operation_document(pg_temp.any_of('write_off','adjustment'),current_date,pg_temp.one('warehouse'),null,'W','Случайная проверка','Walker')$q$),
 (8,$q$select case d.operation_type when 'transfer' then public.add_inventory_operation_line(d.id,b.id,null,pg_temp.portion(b.id),null) else public.add_inventory_loss_line(d.id,b.id,pg_temp.portion(b.id),case when d.operation_type='adjustment' then pg_temp.any_of('increase','decrease') end,'damaged') end from public.inventory_operation_documents d cross join lateral (select x.id from public.inventory_balances x where x.warehouse_id=d.from_warehouse_id order by random() limit 1) b where d.id=(select pg_temp.one('document','x.status=''draft'''))$q$),
 (5,$q$select public.post_inventory_operation_document(pg_temp.one('document','x.status=''draft'' and exists(select 1 from public.inventory_operation_lines l where l.document_id=x.id)'))$q$),
 (1,$q$select public.cancel_inventory_operation_document(pg_temp.one('document'),'Случайная проверка')$q$),
 (3,$q$select public.create_expense(pg_temp.one('shipment'),pg_temp.any_of('transport','customs_duty','other'),'0a100000-0000-4000-8000-000000000001',pg_temp.any_of('100','33.33','0.07')::numeric,(select id from public.currencies where code='EUR'),current_date,random()<0.2,null,null)$q$),
 (5,$q$select public.confirm_expense(pg_temp.one('expense','x.status=''draft'''))$q$),
 (6,$q$select public.allocate_expense(pg_temp.one('expense','x.status=''confirmed'''),pg_temp.any_of('by_quantity','by_value','by_value'),(select id from public.currencies where code='EUR'))$q$),
 (2,$q$select public.mark_expense_paid(pg_temp.one('expense','x.status=''allocated'''))$q$),
 (1,$q$select public.cancel_expense(pg_temp.one('expense'),'Случайная проверка')$q$),
 (1,$q$select public.reverse_expense(pg_temp.one('expense','x.status=''paid'''),'Случайная проверка')$q$),
 (5,$q$select public.calculate_shipment_cost(pg_temp.one('shipment'),(select id from public.currencies where code='EUR'))$q$),
 (6,$q$select pg_temp.arrive(pg_temp.one('truck','x.status in (''planned'',''in_transit'') and exists(select 1 from public.shipment_items i where i.shipment_transport_id=x.id)'))$q$),
 (12,$q$select pg_temp.prepare(pg_temp.one('order','x.status in (''draft'',''reserved'') and exists(select 1 from public.sale_items i where i.sale_id=x.id)'))$q$),
 (4,$q$select pg_temp.close_costs(pg_temp.one('shipment'))$q$),
 (4,$q$select pg_temp.use_up(pg_temp.one('balance','x.quantity_on_hand>0 and x.quantity_reserved=0'))$q$);

select set_config('walk.seed',:'walk_seed',true), set_config('walk.steps',:'walk_steps',true) \g /dev/null
do $$
declare v_seed int; v_step int; v_op record; v_before text[]; v_new text[]; v_state text; v_message text; v_shipment uuid; v_story text;
begin
 perform set_config('request.jwt.claim.sub','0a000000-0000-4000-8000-000000000001',true);
 v_seed := current_setting('walk.seed')::int; perform setseed(v_seed/1000.0);
  set local role authenticated;
  for v_step in 1..2 loop
   v_shipment := public.create_shipment_with_stages('WALK'||v_seed||v_step,'import','0a100000-0000-4000-8000-000000000001',null,(select id from public.routes where status='active' order by created_at limit 1),
    (select id from public.currencies where code='EUR'),'0a200000-0000-4000-8000-000000000001','0a000000-0000-4000-8000-000000000001',current_date,current_date+14);
   perform public.add_shipment_transport(v_shipment); perform public.add_shipment_transport(v_shipment);
  end loop;
  reset role;
  v_before := guards.broken_rules();
  for v_step in 1..current_setting('walk.steps')::int loop
   select o.* into v_op from walk_ops o order by -ln(1-random())/o.weight limit 1;
   v_state := null; v_new := '{}';
   begin
    set local role authenticated;
    execute v_op.sql;
    reset role;
    set constraints all immediate; set constraints all deferred;
    v_new := array(select unnest(guards.broken_rules()) except select unnest(v_before));
   exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    reset role;
   end;
   insert into walk_log values(v_seed,v_step,v_op.sql,coalesce(v_state||' '||v_message,'сделано'));
   if cardinality(v_new)>0 or (v_state is not null and v_state not in ('P0001','P0002','22023','42501') and v_state not like '23%') or (v_state='42501' and v_message like 'permission denied%') then
    select string_agg(format('%s. %s → %s',step,op,outcome),E'\n' order by step) into v_story from (select * from walk_log where seed=v_seed and (outcome='сделано' or step=v_step) order by step desc limit 25) q;
    raise exception E'После случайных операций % (набор %):\n%', case when cardinality(v_new)>0 then 'учёт не сходится: '||array_to_string(v_new,'; ') else 'сбой базы: '||v_state||' '||v_message end, v_seed, v_story;
   end if;
  end loop;
  -- What is confirmed can be shipped: the stock is reserved, so only a rule named here may stand in the way.
  for v_op in select id from public.sales where status='confirmed' and customer_id='0a100000-0000-4000-8000-000000000002' loop
   v_state := null;
   begin
    set local role authenticated; perform public.fulfill_customer_order(v_op.id); reset role;
   exception when others then get stacked diagnostics v_state = returned_sqlstate, v_message = message_text; reset role; end;
   if v_state is not null and (v_state<>'P0001' or v_message !~ 'карантин|заблокирован|недоступн') then
    raise exception 'Подтверждённый заказ % нельзя отгрузить (набор %): % %', v_op.id, v_seed, v_state, v_message;
   end if;
  end loop;
end $$;
\if :{?walk_stats}
select op, count(*) filter(where outcome='сделано') done, count(*) total, (array_agg(distinct outcome) filter(where outcome<>'сделано'))[1:3] refusals from walk_log group by op order by 2;
\endif
select coalesce(string_agg(distinct id::text,','),'') as walk_done from (select unnest(string_to_array(nullif(:'walk_done',''),',')) id
 union select o.id::text from walk_ops o join walk_log l on l.op=o.sql and l.outcome='сделано') q \gset
select coalesce(string_agg(sql,E'\n'),'') as walk_idle from walk_ops where not id::text = any(string_to_array(:'walk_done',',')) \gset
rollback;
