-- Official exchange rates of the National Bank of Kazakhstan (owner 22.12.2026). The application downloads them
-- (src/lib/finance/national-bank-rates.ts): the button on «Расходы и себестоимость» and a daily request that people
-- switch on. The database only decides what may be added: rates to tenge of the currencies of Nexus, not in the future,
-- never over a rate that is already there. Rates entered by hand stay, and which rate a cost takes does not change.

-- A daily load has no employee behind it.
alter table public.exchange_rates alter column created_by drop not null;
comment on column public.exchange_rates.created_by is 'Employee who added the rate; empty for the daily load of National Bank rates';

create or replace function private.add_national_bank_rates(p_rates jsonb)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record;v_kzt uuid:=(select id from public.currencies where code='KZT');v_base uuid;v_saved numeric;
 v_added integer:=0;v_same integer:=0;v_different jsonb:='[]'::jsonb;
begin
 if jsonb_typeof(p_rates) is distinct from 'array' or jsonb_array_length(p_rates)=0 then raise exception 'В ответе Нацбанка нет курсов';end if;
 if jsonb_array_length(p_rates)>1000 then raise exception 'Слишком много курсов за один раз';end if;
 for r in select x.code,x.rate_date,x.rate from jsonb_to_recordset(p_rates) as x(code text,rate_date date,rate numeric) order by x.rate_date,x.code loop
  if r.code is null or r.rate_date is null or r.rate is null then raise exception 'Курс Нацбанка неполный: нужны валюта, дата и курс';end if;
  select id into v_base from public.currencies where code=r.code and is_active and id<>v_kzt;
  if v_base is null then raise exception 'Валюта % не заведена в Nexus',r.code;end if;
  if round(r.rate,6)<=0 then raise exception 'Курс должен быть больше нуля';end if;
  if r.rate_date>private.business_today() then raise exception 'Дата курса не может быть в будущем';end if;
  insert into public.exchange_rates(base_currency_id,quote_currency_id,rate,source,source_name,rate_date,created_by)
  values(v_base,v_kzt,round(r.rate,6),'official','Нацбанк РК',r.rate_date,(select auth.uid()))
  on conflict (base_currency_id,quote_currency_id,source,rate_date) do nothing;
  if found then v_added:=v_added+1;continue;end if;
  select e.rate into v_saved from public.exchange_rates e
  where e.base_currency_id=v_base and e.quote_currency_id=v_kzt and e.source='official' and e.rate_date=r.rate_date;
  if v_saved=round(r.rate,6) then v_same:=v_same+1;
  else v_different:=v_different||jsonb_build_array(jsonb_build_object('code',r.code,'rate_date',r.rate_date,'saved',v_saved,'bank',r.rate));end if;
 end loop;
 return jsonb_build_object('added',v_added,'same',v_same,'different',v_different);
end $$;
revoke all on function private.add_national_bank_rates(jsonb) from public,anon,authenticated,service_role;

-- The button. The same right as entering a rate by hand.
create or replace function public.load_national_bank_rates(p_rates jsonb)
returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not (select private.has_permission('finance.manage')) then raise exception 'Нет права управлять курсами валют' using errcode='42501';end if;
 return private.add_national_bank_rates(p_rates);
end $$;
revoke all on function public.load_national_bank_rates(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.load_national_bank_rates(jsonb) to authenticated;

-- The daily request, with the server key only.
create or replace function public.run_national_bank_rates(p_rates jsonb)
returns jsonb
language sql security definer set search_path='' as $$select private.add_national_bank_rates(p_rates)$$;
revoke all on function public.run_national_bank_rates(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.run_national_bank_rates(jsonb) to service_role;

-- Which currencies to ask for and which of the last days (today included) lack an official rate of any of them, so a
-- day the bank's site was down is made up for later.
create or replace function public.national_bank_rate_gaps(p_days integer)
returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_kzt uuid:=(select id from public.currencies where code='KZT');v_today date:=private.business_today();
begin
 if p_days is null or p_days not between 1 and 31 then raise exception 'Число дней — от 1 до 31';end if;
 return jsonb_build_object(
  'codes',(select coalesce(jsonb_agg(c.code order by c.code),'[]'::jsonb) from public.currencies c where c.is_active and c.id<>v_kzt),
  'days',(select coalesce(jsonb_agg(d.day order by d.day),'[]'::jsonb) from (select v_today-n as day from generate_series(0,p_days-1) n) d
   where exists(select 1 from public.currencies c where c.is_active and c.id<>v_kzt and not exists(
    select 1 from public.exchange_rates e where e.base_currency_id=c.id and e.quote_currency_id=v_kzt and e.source='official' and e.rate_date=d.day))));
end $$;
revoke all on function public.national_bank_rate_gaps(integer) from public,anon,authenticated,service_role;
grant execute on function public.national_bank_rate_gaps(integer) to service_role;

-- A calculation could be approved only while the whole table of rates stayed as it was. With a rate arriving every
-- morning no calculation would live until the next day. Now it is compared by the rates it uses: of the day of the
-- customs declaration for the goods, and of the day of each planned expense. A line without an approved declaration is
-- not compared: such a calculation is preliminary and cannot be approved, and goods in the currency of the calculation
-- or with a cost entered as an expense use no rate.
create or replace function private.shipment_item_declaration_date(p_shipment_item_id uuid)
returns date
language plpgsql stable security definer set search_path='' as $$
declare v_day date;v_basis text;
begin
 select d.rate_date,d.basis into v_day,v_basis from private.shipment_item_rate_date(p_shipment_item_id) d;
 return case when v_basis='customs_declaration' then v_day end;
exception when raise_exception then
 -- Declarations with different dates or a date in the future: the calculation itself stops there, and the comparison
 -- below sees the declarations.
 return null;
end $$;
revoke all on function private.shipment_item_declaration_date(uuid) from public,anon,authenticated,service_role;

-- 202610200500 with the last part (rates) replaced.
create or replace function private.shipment_cost_inputs_digest(p_shipment_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select md5('purchase-quantity-v2|'||coalesce(string_agg(part,'|' order by part),'')) from (
  select concat_ws(':','item',i.id,coalesce(coalesce(i.received_quantity,i.shipped_quantity,i.confirmed_quantity,i.ordered_quantity)::text,'-'),
   coalesce(i.ordered_quantity::text,'-'),coalesce(i.confirmed_quantity::text,'-'),coalesce(i.shipped_quantity::text,'-'),coalesce(i.unit_price::text,'-'),coalesce(i.currency_id::text,'-'),coalesce(i.shipment_transport_id::text,'-')) part
  from public.shipment_items i where i.shipment_id=p_shipment_id
  union all
  select concat_ws(':','expense',e.id,e.expense_type,e.amount,e.currency_id,e.incurred_at,
   case when e.is_planned then 'plan' when e.status in ('allocated','paid') then 'fact' else 'open' end)
  from public.expenses e where e.shipment_id=p_shipment_id and e.status not in ('cancelled','reversed')
  union all
  select concat_ws(':','allocation',a.id,a.shipment_item_id,a.allocated_amount,a.currency_id)
  from public.expense_allocations a join public.expenses e on e.id=a.expense_id
  where e.shipment_id=p_shipment_id and not e.is_planned and e.status in ('allocated','paid')
  union all
  select concat_ws(':','declaration',d.id,d.document_date,d.status,d.archived_at,d.current_version,l.id,l.entity_type,l.entity_id,l.removed_at,
   (select jsonb_agg(jsonb_build_array(dl.id,dl.entity_type,dl.entity_id,dl.removed_at) order by dl.id)::text from public.document_links dl where dl.document_id=d.id))
  from public.documents d join public.document_types dt on dt.id=d.document_type_id
  join public.document_links l on l.document_id=d.id
  where dt.code='customs_declaration' and ((l.entity_type='shipment' and l.entity_id=p_shipment_id)
   or (l.entity_type='shipment_transport' and l.entity_id in(select id from public.shipment_transports where shipment_id=p_shipment_id)))
  union all
  select concat_ws(':','rate',u.currency_id,c.id,u.on_date,f.rate_id,f.rate)
  from (
   select i.currency_id,private.shipment_item_declaration_date(i.id) as on_date from public.shipment_items i
   where i.shipment_id=p_shipment_id and i.currency_id is not null
   union
   select e.currency_id,e.incurred_at from public.expenses e
   where e.shipment_id=p_shipment_id and e.is_planned and e.status not in ('cancelled','reversed') and e.expense_type<>'goods_cost'
  ) u join public.currencies c on c.id<>u.currency_id
  cross join lateral private.finance_rate(u.currency_id,c.id,u.on_date) f
  where u.on_date is not null
 ) parts
$$;
revoke all on function private.shipment_cost_inputs_digest(uuid) from public,anon,authenticated,service_role;
