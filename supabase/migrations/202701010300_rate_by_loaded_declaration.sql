-- The rate of the purchase is taken on the date of a loaded customs declaration (owner request 01.01.2027: «да, начни с
-- исправления курса»). By the owner's decision of 21.12.2026 a loaded document is a valid one and is no longer approved by
-- hand, but the rule of 202609279100 still waited for the status «approved»: every new shipment was converted by the rate of
-- the day of the calculation and could not be approved. Now, as everywhere else, any document that is not rejected counts.
--   * private.shipment_item_rate_date: the status; a declaration without a date in its card keeps the calculation
--     preliminary instead of giving way to a declaration with another date; the message about different dates says what to
--     do with an export or a transit declaration.
--   * approve_shipment_cost: only the text of one message, which asked to confirm the declaration (from 202611160100).
-- Rights do not change, no rows change: approved calculations stay as they are. Safe to repeat.
begin;

create or replace function private.shipment_item_rate_date(p_shipment_item_id uuid)
returns table(rate_date date, basis text) language plpgsql stable security definer set search_path='' as $$
declare v_shipment uuid;v_transport uuid;v_days date[];v_undated boolean;
begin
 select shipment_id,shipment_transport_id into v_shipment,v_transport from public.shipment_items where id=p_shipment_item_id;
 -- A declaration linked to this vehicle is more specific than a shipment-wide declaration.
 with candidates as (
  select distinct d.id,d.document_date,case when l.entity_type='shipment_transport' then 0 else 1 end priority
  from public.documents d join public.document_types dt on dt.id=d.document_type_id
  join public.document_links l on l.document_id=d.id and l.removed_at is null
  where dt.code='customs_declaration' and d.status<>'rejected' and d.archived_at is null
   and ((l.entity_type='shipment_transport' and l.entity_id=v_transport)
    or (l.entity_type='shipment' and l.entity_id=v_shipment and not exists(
      select 1 from public.document_links other where other.document_id=d.id and other.entity_type='shipment_transport' and other.removed_at is null)))
 ) select array_agg(distinct document_date) filter(where document_date is not null),coalesce(bool_or(document_date is null),false)
  into v_days,v_undated from candidates where priority=(select min(priority) from candidates);
 if cardinality(v_days)>1 then raise exception 'Для позиции указаны таможенные декларации с разными датами: уточните привязки документов, а экспортной или транзитной декларации укажите вид «Таможенный документ»';end if;
 -- A declaration whose card has no date: its day is not known, and the day of another one must not stand in for it.
 if cardinality(v_days)=1 and not v_undated then
  if v_days[1]>(now() at time zone 'Asia/Almaty')::date then raise exception 'Дата таможенной декларации не может быть в будущем';end if;
  return query select v_days[1],'customs_declaration'::text;return;
 end if;
 return query select (now() at time zone 'Asia/Almaty')::date,'calculation'::text;
end $$;
revoke all on function private.shipment_item_rate_date(uuid) from public,anon,authenticated,service_role;

create or replace function public.approve_shipment_cost(p_calculation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare c record;v_batch uuid;begin
 if not (select private.has_permission('costing.approve')) then raise exception 'Нет права утверждать себестоимость';end if;
 if not (select private.has_permission('prices.purchase.view')) then raise exception 'Нет доступа к себестоимости' using errcode='42501';end if;
 lock table public.expenses, public.shipment_items, public.expense_allocations in exclusive mode;
 lock table public.documents, public.document_links, public.document_types, public.exchange_rates in share mode;
 select * into c from public.cost_calculations where id=p_calculation_id and status='draft' for update;if not found then raise exception 'Расчёт не найден или уже утверждён';end if;
 if c.inputs_digest is null then raise exception 'Расчёт сделан по прежним правилам: рассчитайте новую версию';end if;
 -- Table locks protect both existing rows and new inputs until approval commits.
 -- Do not take expense row locks here: writers can already own them while waiting
 -- for the table lock, which would invert the locking order.
 if c.inputs_digest<>private.shipment_cost_inputs_digest(c.shipment_id) then
  raise exception 'После расчёта изменились расходы или позиции поставки, декларация или курсы: рассчитайте новую версию';end if;
 if exists(select 1 from public.cost_calculation_items where calculation_id=c.id and goods_rate_basis='calculation') then
  raise exception 'Расчёт предварительный: укажите дату в карточке таможенной декларации и рассчитайте новую версию';end if;
 update public.cost_calculations set status='superseded' where shipment_id=c.shipment_id and status='approved';
 update public.cost_calculations set status='approved',approved_by=auth.uid(),approved_at=now() where id=c.id;
 for v_batch in select b from private.calculation_cost_batches(c.id) b order by b loop
  perform private.refresh_batch_cost(v_batch);
 end loop;
end $$;
revoke all on function public.approve_shipment_cost(uuid) from public,anon,authenticated,service_role;
grant execute on function public.approve_shipment_cost(uuid) to authenticated;

commit;
