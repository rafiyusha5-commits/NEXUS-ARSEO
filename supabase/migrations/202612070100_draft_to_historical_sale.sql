-- An ordinary draft whose goods already left is conducted as a historical sale on its own planned date (owner, 07.12.2026).
-- The order is not re-created: number, lines and prices stay. The sale then follows the historical path of
-- 202611010200 (stock, batches received after the date, OSG on the date, receivables on the date); nothing is shipped here.
begin;
create table if not exists public.sale_historical_conversions (
 id uuid primary key,
 sale_id uuid not null unique references public.sales(id) on delete restrict,
 previous_sale_date date not null,
 shipment_date date not null,
 reference text not null check(length(btrim(reference)) between 1 and 200),
 reason text not null check(length(btrim(reason)) between 1 and 500),
 converted_by uuid not null references public.profiles(id) on delete restrict,
 converted_at timestamptz not null default clock_timestamp()
);
create index if not exists sale_historical_conversions_actor_idx on public.sale_historical_conversions(converted_by);
alter table public.sale_historical_conversions enable row level security;
revoke all on public.sale_historical_conversions from public,anon,authenticated,service_role;
grant select on public.sale_historical_conversions to authenticated;
drop policy if exists sale_historical_conversions_read on public.sale_historical_conversions;
create policy sale_historical_conversions_read on public.sale_historical_conversions for select to authenticated using (
 (select private.has_permission('sales.view')) and exists(select 1 from public.sales s where s.id=sale_id
 and private.can_access_counterparty_record('view',s.customer_id))
);

create or replace function public.convert_draft_to_historical_sale(
 p_sale_id uuid,p_request_id uuid,p_expected_date date,p_reference text,p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare s public.sales; c public.sale_historical_conversions; ref text:=nullif(btrim(p_reference),''); reason text:=nullif(btrim(p_reason),'');
begin
 if not private.can_record_historical_sale() then
  raise exception 'Задним числом проводит только администратор с правами продаж и склада' using errcode='42501';end if;
 if p_sale_id is null or p_request_id is null or p_expected_date is null or not isfinite(p_expected_date) then
  raise exception 'Обновите страницу и повторите';end if;
 if ref is null or length(ref)>200 or reason is null or length(reason)>500 then
  raise exception 'Укажите документ-основание (до 200 символов) и причину (до 500 символов)';end if;
 -- Same sale row lock as reservation, confirmation, date correction and fulfillment.
 select * into s from public.sales where id=p_sale_id for update;
 if not found or not private.can_access_counterparty_record('view',s.customer_id) then
  raise exception 'Заказ не найден' using errcode='42501';end if;
 if not private.can_record_historical_sale() then
  raise exception 'Задним числом проводит только администратор с правами продаж и склада' using errcode='42501';end if;
 select * into c from public.sale_historical_conversions where id=p_request_id;
 if found then
  if row(c.sale_id,c.shipment_date,c.reference,c.reason,c.converted_by)
    is distinct from row(p_sale_id,p_expected_date,ref,reason,auth.uid()) then
   raise exception 'Повторный запрос содержит другие данные';end if;
  return s.id;
 end if;
 if s.status<>'draft' or s.historical_shipment_date is not null or s.shipped_at is not null then
  raise exception 'Задним числом проводится только обычный черновик';end if;
 if exists(select 1 from public.inventory_reservations r join public.sale_items i on i.id=r.sale_item_id
   where i.sale_id=s.id and r.status in ('active','fulfilled'))
   or exists(select 1 from public.inventory_movements m where m.sale_id=s.id) then
  raise exception 'У заказа есть резервы или складские движения. Задним числом проводится черновик без резервов';end if;
 if s.planned_shipment_date is distinct from p_expected_date then
  raise exception 'Дата заказа уже изменилась. Обновите страницу';end if;
 if s.planned_shipment_date>=private.business_today() then
  raise exception 'Задним числом проводится только прошедшая отгрузка: сегодняшнюю и будущую отгружайте обычным порядком';end if;
 if s.currency_id is null then raise exception 'У заказа не указана валюта';end if;
 -- The historical rule of 202611010200: order date, plan and dispatch are one day. The previous order date is kept below.
 update public.sales set historical_shipment_date=s.planned_shipment_date,historical_reference=ref,historical_reason=reason,
  historical_request_id=p_request_id,sale_date=s.planned_shipment_date,updated_at=clock_timestamp() where id=s.id;
 insert into public.sale_historical_conversions(id,sale_id,previous_sale_date,shipment_date,reference,reason,converted_by)
  values(p_request_id,s.id,s.sale_date,s.planned_shipment_date,ref,reason,auth.uid());
 return s.id;
exception when unique_violation then raise exception 'Историческая продажа по этому документу уже существует';
end $$;

revoke all on function public.convert_draft_to_historical_sale(uuid,uuid,date,text,text) from public,anon,authenticated,service_role;
grant execute on function public.convert_draft_to_historical_sale(uuid,uuid,date,text,text) to authenticated;
commit;
