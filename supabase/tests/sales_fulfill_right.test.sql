-- 202612220100: the shipment of a customer order has its own right, sales.fulfill, used together with inventory.move.
-- Logistics posts the shipment without changing prices, lines or the state of the order; whoever could ship before keeps
-- the ability; a personal denial stays authoritative. Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
set local timezone='UTC';
do $$begin assert current_date<date '2099-01-01','Explicitly revise fixed fixture dates';end$$;
\ir fixtures/order_fulfillment.sql
insert into auth.users(id,email,raw_user_meta_data) select ('ef000000-0000-4000-8000-0000000000'||n)::uuid,n||'@example.invalid',
  jsonb_build_object('full_name','Synthetic '||n) from unnest(array['11','12','13','14','15','16','17','18','19']) n;
insert into public.user_roles(user_id,role_id) select ('ef000000-0000-4000-8000-0000000000'||v.n)::uuid,r.id from (values
 ('11','logistics_director'),('12','senior_logistics_manager'),('13','logistics_specialist'),('14','commercial_director'),('15','director'),
 ('16','administrator'),('17','commercial_director'),('17','logistics_specialist'),('18','executive_director')) v(n,role) join public.app_roles r on r.code=v.role;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'ef000000-0000-4000-8000-000000000015',id,'deny','Synthetic deny','ef000000-0000-4000-8000-000000000001' from public.permissions where code='sales.fulfill';
create function pg_temp.act(p_user text) returns void language sql as $$
 select set_config('request.jwt.claim.sub','ef000000-0000-4000-8000-0000000000'||p_user,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded: %',p_pattern,p_sql;
end $$;
create function pg_temp.sale() returns uuid language sql stable security definer as $$ select id from tests.fulfillment_context where k='sale' $$;
create function pg_temp.item() returns uuid language sql stable security definer as $$ select id from tests.fulfillment_context where k='item' $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The roles that hold the right after the migration: every role with sales.manage, and the two logistics heads.
do $$begin
 assert (select array_agg(r.code order by r.code) from public.role_permissions rp join public.app_roles r on r.id=rp.role_id
   join public.permissions p on p.id=rp.permission_id where p.code='sales.fulfill' and rp.granted)
  =array['administrator','commercial_director','director','executive_director','logistics_director','senior_logistics_manager'],'default roles';
 assert (select module='sales' and action='fulfill' and name='Клиентские заказы: отгрузка' from public.permissions where code='sales.fulfill');
end$$;

-- 2. Refused: no sales.fulfill (specialist), no inventory.move (commercial director), a personal denial (director).
-- The same from the phone: the specialist picks, but does not post the shipment.
set local role authenticated;
select pg_temp.act('13');
select pg_temp.fails('select public.fulfill_customer_order(pg_temp.sale())','Недостаточно прав для отгрузки');
select pg_temp.act('14');
select pg_temp.fails('select public.fulfill_customer_order(pg_temp.sale())','Недостаточно прав для отгрузки');
select pg_temp.act('15');
select pg_temp.fails('select public.fulfill_customer_order(pg_temp.sale())','Недостаточно прав для отгрузки');
-- An employee without any role.
select pg_temp.act('19');
select pg_temp.fails('select public.fulfill_customer_order(pg_temp.sale())','Недостаточно прав для отгрузки');

-- 3. The right to ship gives nothing else on the order: no price, line, confirmation, return, date or cancellation.
select pg_temp.act('11');
select pg_temp.fails('select public.set_customer_order_item_price(pg_temp.item(),1,''Синтетическая причина'')','прав');
select pg_temp.fails('select public.add_customer_order_item(pg_temp.sale(),''ef300000-0000-4000-8000-000000000001'',1,''piece'',1,60)','прав');
select pg_temp.fails('select public.confirm_customer_order(pg_temp.sale())','прав');
select pg_temp.fails('select public.return_customer_order_to_preparation(pg_temp.sale(),''Синтетическая причина'')','прав');
select pg_temp.fails('select public.reschedule_customer_order(pg_temp.sale(),date ''2099-01-25'',''Синтетическая причина'')','прав');
select pg_temp.fails('select public.cancel_customer_order(pg_temp.sale(),''Синтетическая причина'')','прав');
select pg_temp.fails('select public.create_customer_order(''ef100000-0000-4000-8000-000000000002'',null,''ef200000-0000-4000-8000-000000000001'',''2099-01-20'',null,''x'')','прав');
do $$begin
 assert not public.can_record_historical_sale(),'a past sale stays with the administrator';
end$$;

-- 4. Everyone who may ship does: logistics heads, the directors, the administrator, two roles that make the pair together.
reset role;
savepoint before_shipping;
do $$declare v_user text;begin
 foreach v_user in array array['11','12','16','17','18'] loop
  begin
   perform pg_temp.act(v_user);
   set local role authenticated;
   perform public.fulfill_customer_order(pg_temp.sale());
   reset role;
   assert (select status='shipped' and shipped_by=('ef000000-0000-4000-8000-0000000000'||v_user)::uuid from public.sales where id=pg_temp.sale()),v_user;
   assert (select count(*)=2 and sum(quantity)=150 from public.inventory_movements where sale_id=pg_temp.sale()),v_user;
   raise exception 'SYNTHETIC_ROLLBACK';
  exception when others then if sqlerrm<>'SYNTHETIC_ROLLBACK' then raise exception 'user %: %',v_user,sqlerrm;end if;
  end;
 end loop;
end$$;

-- 5. The assistant asks for the same right: logistics may, a specialist and a denied director may not.
do $$begin
 perform pg_temp.act('12');perform private.require_assistant_order_access();
 perform pg_temp.act('13');perform pg_temp.fails('select private.require_assistant_order_access()','ASSISTANT_OPERATION_DENIED');
 perform pg_temp.act('15');perform pg_temp.fails('select private.require_assistant_order_access()','ASSISTANT_OPERATION_DENIED');
end$$;

-- 6. First application on a base with its own settings: a custom role and personal exceptions to sales.manage carry over,
-- so nobody gains or loses the shipment; a second application gives nothing back that was taken away since.
delete from public.permissions where code='sales.fulfill';
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by,expires_at,revoked_at,revoked_by)
 select ('ef000000-0000-4000-8000-0000000000'||v.n)::uuid,p.id,v.effect,'Synthetic exception','ef000000-0000-4000-8000-000000000001',v.expires,v.revoked,
   case when v.revoked is not null then 'ef000000-0000-4000-8000-000000000001'::uuid end
 from (values ('15','deny',null::timestamptz,null::timestamptz),('13','allow',now()+interval '1 day',null),('18','deny',null,now())) v(n,effect,expires,revoked)
 cross join public.permissions p where p.code='sales.manage';
update public.role_permissions set granted=false where role_id=(select id from public.app_roles where code='commercial_director')
 and permission_id=(select id from public.permissions where code='sales.manage');
create temp table could_ship as select u.id,private.user_has_permission(u.id,'sales.manage') and private.user_has_permission(u.id,'inventory.move') as may from public.profiles u;
\i :repo_root/supabase/migrations/202612220100_sales_fulfill_right.sql
do $$begin
 assert not exists(select 1 from could_ship c where c.may and not (private.user_has_permission(c.id,'sales.fulfill') and private.user_has_permission(c.id,'inventory.move'))),
  'nobody loses the shipment';
 assert (select array_agg(c.id::text order by c.id::text) from could_ship c where not c.may and c.id::text like 'ef000000-%'
   and private.user_has_permission(c.id,'sales.fulfill') and private.user_has_permission(c.id,'inventory.move'))
  =array['ef000000-0000-4000-8000-000000000011','ef000000-0000-4000-8000-000000000012'],'only the logistics heads gain it';
 assert not private.user_has_permission('ef000000-0000-4000-8000-000000000015','sales.fulfill'),'the denial of sales.manage carries over';
 assert (select o.effect='allow' and o.expires_at is not null and o.granted_by='ef000000-0000-4000-8000-000000000001' from public.user_permission_overrides o
   join public.permissions p on p.id=o.permission_id where p.code='sales.fulfill' and o.user_id='ef000000-0000-4000-8000-000000000013'),'an exception keeps its term and author';
 assert not exists(select 1 from public.user_permission_overrides o join public.permissions p on p.id=o.permission_id
   where p.code='sales.fulfill' and o.user_id='ef000000-0000-4000-8000-000000000018'),'a revoked exception does not';
 assert not exists(select 1 from public.role_permissions rp join public.app_roles r on r.id=rp.role_id join public.permissions p on p.id=rp.permission_id
   where p.code='sales.fulfill' and r.code='commercial_director'),'a role without sales.manage is not given the right';
end$$;
update public.role_permissions set granted=false where permission_id=(select id from public.permissions where code='sales.fulfill');
delete from public.user_permission_overrides where permission_id=(select id from public.permissions where code='sales.fulfill');
\i :repo_root/supabase/migrations/202612220100_sales_fulfill_right.sql
do $$begin
 assert not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where p.code='sales.fulfill' and rp.granted),'repeat grants nothing to roles';
 assert not exists(select 1 from public.user_permission_overrides o join public.permissions p on p.id=o.permission_id where p.code='sales.fulfill'),'repeat grants nothing to people';
end$$;
rollback;
\echo sales_fulfill_right: logistics ships and changes nothing else, everyone keeps the shipment, denials hold: passed
