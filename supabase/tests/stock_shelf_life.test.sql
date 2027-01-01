-- The stock view gives the remaining shelf life of a batch without a production date by the shelf life of the product card
-- (202701010400), with the same formula as the orders.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('b0e00000-0000-4000-8000-000000000001','stock-shelf@test.local','{"full_name":"Stock Shelf"}');
insert into public.user_roles(user_id,role_id) select 'b0e00000-0000-4000-8000-000000000001',id from public.app_roles where code='director';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('b0e10000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Shelf factory','FI','STOCK-SHELF');
insert into public.warehouses(id,code,name,city,country) values
 ('b0e20000-0000-4000-8000-000000000001','SS-WH','{"ru":"Склад сроков"}','Актобе','KZ');
insert into public.products(id,internal_sku,name,manufacturer_id,shelf_life_days) values
 ('b0e30000-0000-4000-8000-000000000001','SS-TERM','{"ru":"Товар со сроком"}','b0e10000-0000-4000-8000-000000000001',200),
 ('b0e30000-0000-4000-8000-000000000002','SS-NO-TERM','{"ru":"Товар без срока"}','b0e10000-0000-4000-8000-000000000001',null);
create temporary table kz as select (now() at time zone 'Asia/Almaty')::date as today;
-- number, product, days since production (null: unknown), days to expiry
insert into public.inventory_batches(product_id,batch_number,manufacture_date,expiry_date,created_by)
select b.product::uuid,b.number,kz.today-b.made,kz.today+b.shift,'b0e00000-0000-4000-8000-000000000001'
from kz cross join (values
 ('SS-DATED','b0e30000-0000-4000-8000-000000000001',300,100),
 ('SS-CARD','b0e30000-0000-4000-8000-000000000001',null,151),
 ('SS-LONGER','b0e30000-0000-4000-8000-000000000001',null,260),
 ('SS-EXPIRED','b0e30000-0000-4000-8000-000000000001',null,-1),
 ('SS-DATED-NO-TERM','b0e30000-0000-4000-8000-000000000002',50,150),
 ('SS-UNKNOWN','b0e30000-0000-4000-8000-000000000002',null,160)) b(number,product,made,shift);
insert into public.inventory_balances(batch_id,warehouse_id,uom,quantity_on_hand)
select id,'b0e20000-0000-4000-8000-000000000001','piece',10 from public.inventory_batches where batch_number like 'SS-%';

grant select on kz to authenticated;
create temporary table seen(batch_number text,pct numeric,state text,days integer,fifo bigint,made date);
grant all on seen to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub','b0e00000-0000-4000-8000-000000000001',false);
insert into seen select batch_number,shelf_life_percent,shelf_life_state,days_remaining,fifo_rank,manufacture_date
from public.inventory_fifo_status where warehouse_id='b0e20000-0000-4000-8000-000000000001';
reset role;

do $$
begin
 assert (select count(*) from seen)=6,'an employee sees all six balances';
 assert (select pct from seen where batch_number='SS-DATED')=25.0,'the production date of the batch goes first: 100 of 400 days, not of 200';
 assert (select pct from seen where batch_number='SS-CARD')=75.5,'without it the term of the product card: 151 of 200 days';
 assert (select made is null from seen where batch_number='SS-CARD'),'the production date itself is not made up';
 assert (select pct from seen where batch_number='SS-LONGER')=100,'never above 100 percent';
 assert (select pct from seen where batch_number='SS-EXPIRED')=0,'an expired batch has 0 percent, not a negative number';
 assert (select pct from seen where batch_number='SS-DATED-NO-TERM')=75.0,'a production date is enough without the term in the card';
 assert (select pct is null from seen where batch_number='SS-UNKNOWN'),'neither is known: the percent stays empty';
 -- The same number as the orders use on the same day.
 assert not exists(select 1 from seen s join public.inventory_batches b on b.batch_number=s.batch_number join public.products p on p.id=b.product_id cross join kz
  where s.pct is not null and s.pct<>round(private.sale_shelf_life_pct(b.expiry_date,b.manufacture_date,p.shelf_life_days,kz.today),1)),
  'the stock view and the orders agree';
 -- The state and the order of FIFO do not depend on the percent.
 assert (select string_agg(batch_number||'='||state||'/'||days||'/'||coalesce(fifo::text,'-'),',' order by batch_number collate "C") from seen)
  ='SS-CARD=normal/151/2,SS-DATED=normal/100/1,SS-DATED-NO-TERM=normal/150/1,SS-EXPIRED=expired/-1/-,SS-LONGER=normal/260/3,SS-UNKNOWN=normal/160/2',
  format('states and FIFO order stay: %s',(select string_agg(batch_number||'='||state||'/'||days||'/'||coalesce(fifo::text,'-'),',' order by batch_number collate "C") from seen));
 assert (select reloptions @> array['security_invoker=true'] from pg_class where oid='public.inventory_fifo_status'::regclass),
  'the view still reads with the rights of the employee';
 assert has_table_privilege('authenticated','public.inventory_fifo_status','select') and not has_table_privilege('anon','public.inventory_fifo_status','select'),
  'the rights of the view stay';
end $$;
rollback;
