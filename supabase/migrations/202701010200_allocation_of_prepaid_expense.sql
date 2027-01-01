-- An expense paid in full before it is spread over the products (owner request 01.01.2027: «записывай распределение по
-- брутто»; transport is often paid in advance). Since 202611170400 such an expense becomes paid the moment it is spread,
-- and two functions that compare the result took this for a failure and refused to save:
--   * save_exact_expense_allocation, «Точные суммы» (from 202611050100, one condition changed);
--   * private.confirm_assistant_before_cost, the allocation prepared by the assistant (from 202610240700, one condition changed).
-- In every other case the payment of the expense must stay as it was, as before. Rights do not change, no rows change.
-- Safe to repeat.
begin;

create or replace function public.save_exact_expense_allocation(p_request_id uuid,p_expense_id uuid,p_currency_id uuid,
 p_source_document_id uuid,p_expected_stamp text,p_lines jsonb,p_basis_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c jsonb;r jsonb;seen uuid[]:='{}';item_id uuid;amount numeric;total numeric:=0;canonical jsonb:='[]';
 payload jsonb;prior private.expense_allocation_revisions;after_rows jsonb;old_paid jsonb;
begin
 perform private.exact_allocation_access(p_expense_id);
 if not private.has_permission('costing.calculate') then raise exception 'Нет права распределять расходы' using errcode='42501';end if;
 if p_request_id is null or p_expected_stamp is null or p_expected_stamp !~ '^[0-9a-f]{64}$'
 or p_basis_note is null or length(btrim(p_basis_note)) not between 10 and 2000 then raise exception 'Укажите основание и источник распределения';end if;
 if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Нужен список товарных строк';end if;
 if jsonb_array_length(p_lines) not between 1 and 200 then raise exception 'Нужно от 1 до 200 строк';end if;
 for r in select value from jsonb_array_elements(p_lines) loop
  if jsonb_typeof(r) is distinct from 'object' or not(r ?& array['item_id','amount']) or r-array['item_id','amount']<>'{}'
   or jsonb_typeof(r->'item_id') is distinct from 'string' or jsonb_typeof(r->'amount') is distinct from 'string'
   or (r->>'amount') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' then raise exception 'Укажите неотрицательные суммы с точностью до сотых';end if;
  item_id:=(r->>'item_id')::uuid;amount:=(r->>'amount')::numeric;
  if item_id=any(seen) then raise exception 'Товарная строка повторяется';end if;
  seen:=array_append(seen,item_id);total:=total+amount;
  canonical:=canonical||jsonb_build_array(jsonb_build_object('item_id',item_id,'amount',amount::numeric(14,2)::text));
 end loop;
 select jsonb_agg(x order by x->>'item_id') into canonical from jsonb_array_elements(canonical) x;
 payload:=jsonb_build_object('expense',p_expense_id,'currency',p_currency_id,'source',p_source_document_id,'stamp',p_expected_stamp,'lines',canonical,'note',btrim(p_basis_note));
 -- Same leading lock order as costing and assistant allocation. No network inside transaction.
 lock table public.expenses,public.shipment_items,public.expense_allocations in exclusive mode;
 lock table public.documents,public.document_links,public.exchange_rates,public.products,public.product_packaging,public.document_versions in share mode;
 perform 1 from public.shipments where id=(select shipment_id from public.expenses where id=p_expense_id) for share;
 perform 1 from public.currencies where id in(p_currency_id,(select currency_id from public.expenses where id=p_expense_id)) order by id for share;
 perform private.exact_allocation_access(p_expense_id);
 if not private.has_permission('costing.calculate') then raise exception 'Нет права распределять расходы' using errcode='42501';end if;
 select * into prior from private.expense_allocation_revisions where id=p_request_id;
 if found then
  if prior.created_by<>auth.uid() or prior.request_payload<>payload then raise exception 'Идентификатор уже использован для другого распределения';end if;
  return prior.id;
 end if;
 c:=private.exact_allocation_context(p_expense_id,p_currency_id,p_source_document_id);
 if c->>'stamp' is distinct from p_expected_stamp then raise exception 'Данные изменились. Откройте распределение заново' using errcode='40001';end if;
 if total<=0 or total<>(c->>'total')::numeric then raise exception 'Сумма строк должна совпадать с положительным расходом: %',c->>'total';end if;
 if jsonb_array_length(c->'lines')<>array_length(seen,1) or exists(select 1 from jsonb_array_elements(c->'lines') x where not((x->>'item_id')::uuid=any(seen)))
 then raise exception 'Укажите каждую доступную позицию этой поставки ровно один раз';end if;
 old_paid:=c#>'{snapshot,expense}';
 if c->>'status'='draft' then perform public.confirm_expense(p_expense_id);end if;
 delete from public.expense_allocations where expense_id=p_expense_id;
 insert into public.expense_allocations(expense_id,shipment_item_id,allocation_method,allocation_basis,allocation_share,allocated_amount,currency_id)
 select p_expense_id,(x->>'item_id')::uuid,'manual',(x->>'amount')::numeric,(x->>'amount')::numeric/total,(x->>'amount')::numeric,p_currency_id
 from jsonb_array_elements(canonical) x;
 update public.expenses set status=case when status='paid' then status else 'allocated' end,exchange_rate_id=(c->>'rate_id')::uuid,updated_at=now() where id=p_expense_id;
 select jsonb_agg(jsonb_build_object('item_id',a.shipment_item_id,'amount',a.allocated_amount::text,'sku',p.internal_sku) order by a.shipment_item_id)
 into after_rows from public.expense_allocations a join public.shipment_items i on i.id=a.shipment_item_id join public.products p on p.id=i.product_id where expense_id=p_expense_id;
 if (select jsonb_agg(jsonb_build_object('item_id',a.shipment_item_id,'amount',a.allocated_amount::text) order by a.shipment_item_id) from public.expense_allocations a where expense_id=p_expense_id) is distinct from canonical
 -- Paid in full before it was spread: the trigger expenses_paid_on_allocation has just made the expense paid, with the author
 -- and the time of its last payment. Otherwise the payment of the expense must stay as it was.
 or not exists(select 1 from public.expenses e where e.id=p_expense_id and case when e.status='paid' and c->>'status'<>'paid'
  then private.expense_paid_amount(e.id)>=e.amount
  else jsonb_build_array(e.paid_at,e.paid_by) is not distinct from jsonb_build_array(old_paid->'paid_at',old_paid->'paid_by') end) then raise exception 'Результат распределения не совпал с подтверждённым';end if;
 insert into private.expense_allocation_revisions(id,expense_id,created_by,currency_id,source_document_id,basis_note,request_payload,before_snapshot,after_allocations)
 values(p_request_id,p_expense_id,auth.uid(),p_currency_id,p_source_document_id,btrim(p_basis_note),payload,c->'snapshot',after_rows);
 return p_request_id;
exception when invalid_text_representation then raise exception 'Некорректные идентификаторы или суммы';
end $$;
revoke all on function public.save_exact_expense_allocation(uuid,uuid,uuid,uuid,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.save_exact_expense_allocation(uuid,uuid,uuid,uuid,text,jsonb,text) to authenticated;

create or replace function private.confirm_assistant_before_cost(p_request_id uuid,p_review_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.assistant_operations;e public.expenses;v jsonb;actual jsonb;expected jsonb;after_e public.expenses;prepaid boolean;
begin
 select * into r from private.assistant_operations where id=p_request_id and created_by=auth.uid() for update;
 if not found or p_review_token is null or r.review_token<>p_review_token then raise exception 'ASSISTANT_OPERATION_DENIED' using errcode='42501';end if;
 if r.kind<>'expense_allocate' then return private.confirm_assistant_before_expense_allocation(p_request_id,p_review_token);end if;
 perform private.require_assistant_expense_allocation_access((r.payload->>'expense_id')::uuid);
 if r.result_expense_id is not null then return public.review_assistant_operation(r.id);end if;
 if r.expires_at<clock_timestamp() then raise exception 'ASSISTANT_OPERATION_EXPIRED';end if;
 -- Same leading table order as native costing. Freeze inserts as well as updates.
 lock table public.expenses,public.shipment_items,public.expense_allocations in exclusive mode;
 lock table public.documents,public.document_links,public.exchange_rates,public.products,public.product_packaging in share mode;
 select * into e from public.expenses where id=(r.payload->>'expense_id')::uuid for update;
 perform 1 from public.shipments where id=e.shipment_id for share;
 perform 1 from public.currencies where id in(e.currency_id,(r.payload->>'target_currency_id')::uuid) order by id for share;
 perform 1 from public.counterparties where id in(e.payee_counterparty_id,e.attributed_customer_id) order by id for share;
 perform 1 from public.profiles where id=auth.uid() for share;
 perform private.require_assistant_expense_allocation_access(e.id);
 if r.expires_at<clock_timestamp() then raise exception 'ASSISTANT_OPERATION_EXPIRED';end if;
 v:=private.assistant_allocation_preview(r.payload);
 if v<>r.preview then raise exception 'ASSISTANT_OPERATION_STALE';end if;
 begin
  perform public.allocate_expense(e.id,r.payload->>'method',(r.payload->>'target_currency_id')::uuid);
  select jsonb_agg(jsonb_build_object('item',a.shipment_item_id,'basis',a.allocation_basis,'share',a.allocation_share,'amount',a.allocated_amount,'currency',a.currency_id,'method',a.allocation_method) order by a.shipment_item_id)
  into actual from public.expense_allocations a where a.expense_id=e.id;
  select jsonb_agg(jsonb_build_object('item',(l->>'item_id')::uuid,'basis',(l->>'basis')::numeric,'share',(l->>'share')::numeric,'amount',(l->>'amount')::numeric,'currency',(r.payload->>'target_currency_id')::uuid,'method',r.payload->>'method') order by l->>'item_id')
  into expected from jsonb_array_elements(v->'lines')l;
  select * into after_e from public.expenses where id=e.id;
  -- Paid in full before it was spread: the trigger expenses_paid_on_allocation makes the expense paid at once.
  prepaid:=e.status='confirmed' and private.expense_paid_amount(e.id)>=e.amount;
  if actual is distinct from expected or after_e.status<>(case when prepaid then 'paid' when e.status='confirmed' then 'allocated' else e.status end)
   or not prepaid and (after_e.paid_at is distinct from e.paid_at or after_e.paid_by is distinct from e.paid_by)
  then raise exception 'Native allocation differs from preview';end if;
 exception when others then raise exception 'ASSISTANT_ALLOCATION_REFUSED';end;
 update private.assistant_operations set confirmed_at=clock_timestamp(),result_expense_id=e.id where id=r.id;
 return public.review_assistant_operation(r.id);
end $$;
revoke all on function private.confirm_assistant_before_cost(uuid,uuid) from public,anon,authenticated,service_role;

commit;
