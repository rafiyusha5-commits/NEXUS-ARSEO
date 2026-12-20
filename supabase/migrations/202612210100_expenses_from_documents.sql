-- Expenses from the documents of a shipment (owner request 20.12.2026, variant 2 of the agent's proposal): the
-- «Расходы» tab of a shipment proposes an expense for every expense document of the shipment (transport order, payment
-- invoice, act, customs declaration) with its amount, currency, date and payee from the card; the employee checks the
-- line and creates the expense. Owner decisions: a transport order is an actual expense; «черновики не нужны» — an
-- expense created this way is confirmed at once by anyone who may create expenses (finance.draft or finance.manage),
-- logistics included.
--
-- create_expense and confirm_expense are not changed: the assistant keeps its draft-then-confirm flow.
-- * create_confirmed_expense: the checks of create_expense, plus: the document must be one of this shipment (linked to
--   it or to one of its vehicles, not archived) and must not already carry a live expense of the same type;
-- * skip_expense_document: «Не расход» — the document is no longer proposed for that expense type.
begin;

create or replace function public.create_confirmed_expense(p_shipment_id uuid, p_expense_type text, p_payee_counterparty_id uuid,
  p_amount numeric, p_currency_id uuid, p_incurred_at date, p_is_planned boolean, p_document_id uuid, p_notes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_user uuid := (select auth.uid());
begin
  if not ((select private.has_permission('finance.manage')) or (select private.has_permission('finance.draft'))) then
    raise exception 'Нет права создавать расходы';
  end if;
  if p_expense_type = 'goods_cost' and not (select private.has_permission('prices.purchase.view')) then
    raise exception 'Нет права указывать стоимость товара' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_expense_type is null or p_expense_type not in
     ('goods_cost','transport','logistics','broker_fee','customs_duty','tax','stickering','marking','bank_fee','promo','return','other') then
    raise exception 'Проверьте сумму и вид расхода';
  end if;
  if p_currency_id is null or not exists (select 1 from public.currencies where id = p_currency_id and is_active) then
    raise exception 'Выберите валюту';
  end if;
  if p_incurred_at is null then raise exception 'Укажите дату расхода'; end if;
  if not exists (select 1 from public.shipments where id = p_shipment_id and status <> 'cancelled') then
    raise exception 'Поставка не найдена';
  end if;
  if p_document_id is not null then
    -- Only a document of this shipment: linked to it or to one of its vehicles.
    if not exists (select 1 from public.document_links l join public.documents d on d.id = l.document_id
                    where l.document_id = p_document_id and l.removed_at is null and d.archived_at is null
                      and ((l.entity_type = 'shipment' and l.entity_id = p_shipment_id)
                        or (l.entity_type = 'shipment_transport' and l.entity_id in
                              (select t.id from public.shipment_transports t where t.shipment_id = p_shipment_id)))) then
      raise exception 'Документ не относится к этой поставке';
    end if;
    -- One live expense of a type per document (a declaration may carry a duty and a VAT expense).
    perform pg_advisory_xact_lock(hashtext('nexus_expense_document_' || p_document_id::text || p_expense_type));
    if exists (select 1 from public.expenses where document_id = p_document_id and expense_type = p_expense_type
                and status not in ('cancelled', 'reversed')) then
      raise exception 'По этому документу такой расход уже есть';
    end if;
  end if;
  insert into public.expenses(shipment_id, expense_type, payee_counterparty_id, amount, currency_id, incurred_at, is_planned,
                              document_id, notes, status, confirmed_by, confirmed_at)
  values (p_shipment_id, p_expense_type, p_payee_counterparty_id, p_amount, p_currency_id, p_incurred_at, coalesce(p_is_planned, false),
          p_document_id, nullif(btrim(p_notes), ''), 'confirmed', v_user, now())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.create_confirmed_expense(uuid,text,uuid,numeric,uuid,date,boolean,uuid,text) from public, anon, service_role;
grant execute on function public.create_confirmed_expense(uuid,text,uuid,numeric,uuid,date,boolean,uuid,text) to authenticated;

-- «Не расход»: the document is not proposed again for this expense type.
create table if not exists public.expense_document_skips (
  document_id uuid not null references public.documents(id) on delete cascade,
  expense_type text not null,
  skipped_by uuid not null default auth.uid() references auth.users(id),
  skipped_at timestamptz not null default now(),
  primary key (document_id, expense_type)
);
comment on table public.expense_document_skips is
  'Documents an employee marked «Не расход» for an expense type: the «Расходы» tab of a shipment no longer proposes them (202612210100).';
alter table public.expense_document_skips enable row level security;
revoke all on table public.expense_document_skips from anon, authenticated;
grant select on table public.expense_document_skips to authenticated;
drop policy if exists "expense document skips read" on public.expense_document_skips;
create policy "expense document skips read" on public.expense_document_skips for select to authenticated using (
  (select private.has_permission('finance.view')) or (select private.has_permission('finance.draft')) or (select private.has_permission('finance.manage')));
create index if not exists expense_document_skips_skipped_by_idx on public.expense_document_skips(skipped_by);

create or replace function public.skip_expense_document(p_document_id uuid, p_expense_type text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not ((select private.has_permission('finance.manage')) or (select private.has_permission('finance.draft'))) then
    raise exception 'Нет права создавать расходы';
  end if;
  if p_expense_type is null or p_expense_type not in
     ('goods_cost','transport','logistics','broker_fee','customs_duty','tax','stickering','marking','bank_fee','promo','return','other') then
    raise exception 'Проверьте вид расхода';
  end if;
  if not exists (select 1 from public.documents where id = p_document_id and archived_at is null) then
    raise exception 'Документ не найден';
  end if;
  insert into public.expense_document_skips(document_id, expense_type) values (p_document_id, p_expense_type)
  on conflict (document_id, expense_type) do nothing;
end $$;
revoke all on function public.skip_expense_document(uuid,text) from public, anon, service_role;
grant execute on function public.skip_expense_document(uuid,text) to authenticated;

commit;
