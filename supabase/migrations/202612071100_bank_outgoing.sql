-- Payments out of a bank statement into payables (owner decisions of 07.12.2026, damirator1-afk; docs/bank-outgoing.md):
--   * Nexus proposes, a person confirms: the recipient is found by its BIN, the expense by the number of the invoice or
--     act in the purpose of payment and by the amount; an employee with the right to pay (finance.pay) records the
--     payment. Nothing is paid by the import itself;
--   * a payment to the owner of the statement (own accounts, a deposit) is marked as such at once;
--   * an operation is identified as in 202612071000: account, currency, date and time to the minute, the bank's document
--     number, direction and amount. Loading the same or an overlapping statement adds nothing.
-- Until now payments were entered by hand in payables: a payment already entered for the same recipient, amount and
-- days is offered to be linked to the bank line instead of being paid a second time.
-- The payments are the existing ones (202611170400, 202611170700): record_expense_payment and record_advance_payment,
-- with their checks (currency, recipient, remaining amount, goods cost visibility, history never edited).
begin;

create table if not exists public.bank_outgoing_lines (
  id uuid primary key default gen_random_uuid(),
  operation_key text not null unique check (operation_key ~ '^[0-9a-f]{64}$'),
  bank text not null check (length(bank) between 1 and 100),
  account_number text not null check (account_number ~ '^[A-Z0-9]{1,64}$'),
  currency_id uuid not null references public.currencies(id) on delete restrict,
  operation_date date not null,
  operation_time text check (operation_time is null or operation_time ~ '^\d{2}:\d{2}$'),
  posting_date date not null,
  doc_number text not null check (length(doc_number) between 1 and 64),
  amount numeric(16, 2) not null check (amount > 0),
  knp text check (knp is null or knp ~ '^\d{3}$'),
  purpose text check (purpose is null or length(purpose) <= 2000),
  recipient_name text check (recipient_name is null or length(recipient_name) <= 500),
  recipient_bin text check (recipient_bin is null or recipient_bin ~ '^\d{12}$'),
  recipient_bic text check (recipient_bic is null or length(recipient_bic) <= 16),
  recipient_account text check (recipient_account is null or length(recipient_account) <= 64),
  owner_bin text check (owner_bin is null or owner_bin ~ '^\d{12}$'),
  file_name text not null check (length(file_name) between 1 and 255),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'unmatched' check (status in ('unmatched', 'paid', 'ignored')),
  payment_id uuid unique references public.payments(id) on delete restrict,
  linked_existing boolean not null default false,
  category text check (category in ('own', 'tax', 'salary', 'bank_fee', 'loan', 'other')),
  note text check (note is null or length(note) <= 500),
  resolved_by uuid references public.profiles(id) on delete restrict,
  resolved_at timestamptz,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  check ((status = 'paid') = (payment_id is not null)),
  check ((status = 'ignored') = (category is not null)),
  check (status = 'unmatched' or (resolved_by is not null and resolved_at is not null)),
  check (category is distinct from 'other' or nullif(btrim(note), '') is not null),
  check (not linked_existing or status = 'paid')
);
create index if not exists bank_outgoing_open_idx on public.bank_outgoing_lines(status, posting_date desc);
create index if not exists bank_outgoing_currency_idx on public.bank_outgoing_lines(currency_id);
create index if not exists bank_outgoing_bin_idx on public.bank_outgoing_lines(recipient_bin);
create index if not exists bank_outgoing_resolved_by_idx on public.bank_outgoing_lines(resolved_by);
create index if not exists bank_outgoing_created_by_idx on public.bank_outgoing_lines(created_by);

alter table public.bank_outgoing_lines enable row level security;
revoke all on public.bank_outgoing_lines from public, anon, authenticated, service_role;
grant select on public.bank_outgoing_lines to authenticated;
drop policy if exists "bank outgoing visible" on public.bank_outgoing_lines;
create policy "bank outgoing visible" on public.bank_outgoing_lines for select to authenticated
  using ((select private.has_permission('finance.view')));
drop trigger if exists audit_bank_outgoing_changes on public.bank_outgoing_lines;
create trigger audit_bank_outgoing_changes after insert or update on public.bank_outgoing_lines
  for each row execute function private.write_access_audit();
comment on table public.bank_outgoing_lines is 'Payments out of bank statements and how they were taken into payables (202612071100)';

-- The recipient of a line: the one active counterparty with this BIN; null when there is none or more than one.
create or replace function private.bank_line_payee(p_bin text) returns uuid
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 1 then (array_agg(c.id))[1] end
    from public.counterparties c
   where p_bin ~ '^\d{12}$' and c.status = 'active' and regexp_replace(coalesce(c.tax_id, ''), '\D', '', 'g') = p_bin
$$;
revoke all on function private.bank_line_payee(text) from public, anon, authenticated, service_role;

-- Numbers written after «№» (or «No», «N» standing alone) in the purpose of payment: «счета №35», «АВР № 258», «по счету N 12/7».
-- A number has a digit in it; «BANK» or «KZT» give none.
create or replace function private.purpose_numbers(p_purpose text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct upper(m[1])), '{}')
    from regexp_matches(coalesce(p_purpose, ''), '(?:^|[^[:alpha:]])(?:№|No\.?|N)\s*([[:alnum:]/-]*[0-9][[:alnum:]/-]*)', 'g') m
$$;
revoke all on function private.purpose_numbers(text) from public, anon, authenticated, service_role;

-- Loading: the payments out of one statement, as src/lib/finance/bank-statement-pdf.ts read them on the server.
create or replace function public.import_bank_outgoing(p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; v_account text; v_currency uuid; v_owner text; v_key text; v_new int := 0; v_duplicates int := 0; v_own int := 0;
  v_bin text; v_id uuid;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права вести оплаты' using errcode = '42501'; end if;
  v_account := upper(regexp_replace(coalesce(p_payload ->> 'account', ''), '\s', '', 'g'));
  if v_account !~ '^[A-Z0-9]{1,64}$' then raise exception 'Не указан счёт выписки'; end if;
  v_currency := private.currency_by_code(p_payload ->> 'currency');
  if v_currency is null then raise exception 'Неизвестная валюта выписки'; end if;
  v_owner := nullif(p_payload ->> 'owner_bin', '');
  if v_owner is not null and v_owner !~ '^\d{12}$' then raise exception 'БИН владельца выписки не из 12 цифр'; end if;
  if coalesce(p_payload ->> 'file_sha256', '') !~ '^[0-9a-f]{64}$' or nullif(btrim(p_payload ->> 'file_name'), '') is null then
    raise exception 'Нет файла или его контрольной суммы';
  end if;
  if jsonb_typeof(p_payload -> 'operations') is distinct from 'array' or jsonb_array_length(p_payload -> 'operations') not between 1 and 2000 then
    raise exception 'Допускается от 1 до 2000 списаний';
  end if;
  perform pg_advisory_xact_lock(726831, 2);
  for r in select value from jsonb_array_elements(p_payload -> 'operations') loop
    if coalesce(r ->> 'operation_id', '') = '' or (r ->> 'posting_date') is null or jsonb_typeof(r -> 'amount') is distinct from 'number' then
      raise exception 'Списание без идентичности, даты или суммы';
    end if;
    v_key := encode(sha256(convert_to(concat_ws('|', v_account, private.currency_code(v_currency), r ->> 'operation_id'), 'UTF8')), 'hex');
    v_bin := nullif(regexp_replace(coalesce(r ->> 'recipient_bin', ''), '\D', '', 'g'), '');
    insert into public.bank_outgoing_lines(operation_key, bank, account_number, currency_id, operation_date, operation_time, posting_date,
      doc_number, amount, knp, purpose, recipient_name, recipient_bin, recipient_bic, recipient_account, owner_bin, file_name, file_sha256,
      status, category, note, resolved_by, resolved_at)
    values (v_key, left(coalesce(nullif(btrim(p_payload ->> 'bank'), ''), 'Банк'), 100), v_account, v_currency, (r ->> 'date')::date,
      nullif(r ->> 'time', ''), (r ->> 'posting_date')::date, left(btrim(r ->> 'doc_number'), 64), (r ->> 'amount')::numeric,
      nullif(r ->> 'knp', ''), left(nullif(btrim(r ->> 'purpose'), ''), 2000), left(nullif(btrim(r ->> 'recipient_name'), ''), 500), v_bin,
      left(nullif(btrim(r ->> 'recipient_bic'), ''), 16), left(nullif(btrim(r ->> 'recipient_account'), ''), 64), v_owner,
      left(btrim(p_payload ->> 'file_name'), 255), p_payload ->> 'file_sha256',
      case when v_bin = v_owner then 'ignored' else 'unmatched' end, case when v_bin = v_owner then 'own' end,
      case when v_bin = v_owner then 'Свои счета: получатель — владелец выписки (перевод на свой счёт или вклад)' end,
      case when v_bin = v_owner then auth.uid() end, case when v_bin = v_owner then now() end)
    on conflict (operation_key) do nothing
    returning id into v_id;
    if v_id is null then v_duplicates := v_duplicates + 1; else v_new := v_new + 1; if v_bin = v_owner then v_own := v_own + 1; end if; end if;
    v_id := null;
  end loop;
  return jsonb_build_object('new', v_new, 'duplicates', v_duplicates, 'own', v_own);
end $$;

-- The lines waiting for a decision, each with what Nexus proposes: a payment already entered by hand for the same
-- recipient and amount (to link), the open expenses of the recipient (an invoice number found in the purpose first,
-- then an expense whose remainder equals the amount). Goods cost only for those who see purchase prices.
create or replace function public.bank_outgoing_review(p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_goods boolean;
begin
  if not (select private.has_permission('finance.view')) then raise exception 'Нет доступа к оплатам' using errcode = '42501'; end if;
  v_goods := (select private.has_permission('prices.purchase.view'));
  return (
    with lines as (
      select l.*, private.bank_line_payee(l.recipient_bin) as payee, private.purpose_numbers(l.purpose) as numbers
        from public.bank_outgoing_lines l where l.status = 'unmatched'
       order by l.posting_date desc, l.operation_time desc nulls last, l.id limit greatest(1, least(coalesce(p_limit, 200), 500))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'bank', l.bank, 'account', l.account_number, 'currency', private.currency_code(l.currency_id), 'date', l.operation_date,
      'time', l.operation_time, 'posting_date', l.posting_date, 'doc_number', l.doc_number, 'amount', l.amount::text, 'knp', l.knp,
      'purpose', l.purpose, 'recipient_name', l.recipient_name, 'recipient_bin', l.recipient_bin,
      'payee', (select jsonb_build_object('id', c.id, 'name', coalesce(c.short_name, c.legal_name)) from public.counterparties c where c.id = l.payee),
      'payee_ambiguous', l.payee is null and l.recipient_bin is not null
        and (select count(*) from public.counterparties c where c.status = 'active' and regexp_replace(coalesce(c.tax_id, ''), '\D', '', 'g') = l.recipient_bin) > 1,
      'existing', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'paid_on', p.paid_on, 'amount', p.amount::text, 'kind', p.kind,
          'note', p.note) order by abs(p.paid_on - l.posting_date), p.created_at), '[]'::jsonb)
        from public.payments p
       where l.payee is not null and p.payee_counterparty_id = l.payee and p.currency_id = l.currency_id and p.amount = l.amount
         and p.paid_on between l.posting_date - 7 and l.posting_date + 7
         and not exists (select 1 from public.bank_outgoing_lines o where o.payment_id = p.id)
         and (v_goods or p.advance_for is distinct from 'goods')
         and (v_goods or not exists (select 1 from public.payment_applications a join public.expenses e on e.id = a.expense_id
                                      where a.payment_id = p.id and e.expense_type = 'goods_cost'))),
      'candidates', (select coalesce(jsonb_agg(x.candidate order by x.number_found desc, x.exact desc, x.fits desc, x.incurred_at, x.id), '[]'::jsonb)
        from (select e.id, e.incurred_at, coalesce(d.document_number = any(l.numbers), false) as number_found,
                     e.amount - private.expense_paid_amount(e.id) = l.amount as exact,
                     e.amount - private.expense_paid_amount(e.id) >= l.amount as fits,
                     jsonb_build_object('expense_id', e.id, 'type', e.expense_type, 'status', e.status, 'amount', e.amount::text,
                       'remaining', (e.amount - private.expense_paid_amount(e.id))::text, 'incurred_at', e.incurred_at, 'due_date', e.due_date,
                       'document_number', d.document_number, 'document_date', d.document_date,
                       'shipment', (select s.shipment_number from public.shipments s where s.id = e.shipment_id), 'notes', e.notes,
                       'number_found', coalesce(d.document_number = any(l.numbers), false),
                       'exact', e.amount - private.expense_paid_amount(e.id) = l.amount,
                       'fits', e.amount - private.expense_paid_amount(e.id) >= l.amount) as candidate
                from public.expenses e left join public.documents d on d.id = e.document_id
               where l.payee is not null and e.payee_counterparty_id = l.payee and e.currency_id = l.currency_id and not e.is_planned
                 and e.status in ('confirmed', 'allocated') and e.amount - private.expense_paid_amount(e.id) > 0
                 and (v_goods or e.expense_type <> 'goods_cost')
               order by 3 desc, 4 desc, 5 desc, e.incurred_at, e.id limit 8) x)
    ) order by l.posting_date desc, l.operation_time desc nulls last, l.id), '[]'::jsonb)
    from lines l);
end $$;

-- A line, locked, still waiting for a decision, with its recipient.
create or replace function private.lock_open_bank_line(p_line_id uuid) returns public.bank_outgoing_lines
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права вести оплаты' using errcode = '42501'; end if;
  select * into l from public.bank_outgoing_lines where id = p_line_id for update;
  if not found then raise exception 'Списание не найдено'; end if;
  if l.status <> 'unmatched' then raise exception 'Списание уже разнесено или отмечено'; end if;
  return l;
end $$;
revoke all on function private.lock_open_bank_line(uuid) from public, anon, authenticated, service_role;

-- The confirmed payment of an expense: the whole amount of the line, on the date it left the account. The line's id is
-- the request of the payment, so a repeated request cannot pay twice.
create or replace function public.pay_expense_from_bank_line(p_line_id uuid, p_expense_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines; e public.expenses; v_payee uuid; v_rest numeric; v_payment uuid;
begin
  l := private.lock_open_bank_line(p_line_id);
  v_payee := private.bank_line_payee(l.recipient_bin);
  if v_payee is null then raise exception 'Получатель с этим БИН не найден в справочнике: укажите БИН в карточке контрагента'; end if;
  select * into e from public.expenses where id = p_expense_id for update;
  if not found then raise exception 'Расход не найден'; end if;
  if e.payee_counterparty_id is distinct from v_payee then raise exception 'Расход другого получателя'; end if;
  if e.currency_id <> l.currency_id then raise exception 'Расход в другой валюте'; end if;
  v_rest := e.amount - private.expense_paid_amount(e.id);
  if l.amount > v_rest then
    raise exception 'Списание % больше остатка расхода %: внесите его как аванс и зачтите в «Кредиторке» на несколько расходов', l.amount, v_rest;
  end if;
  v_payment := public.record_expense_payment(l.id, e.id, l.amount, l.posting_date, null,
    left(format('Выписка %s: п/п № %s от %s', l.bank, l.doc_number, to_char(l.posting_date, 'DD.MM.YYYY')), 1000));
  update public.bank_outgoing_lines set status = 'paid', payment_id = v_payment, resolved_by = auth.uid(), resolved_at = now() where id = l.id;
  return v_payment;
end $$;

-- A payment before the expense exists in Nexus, or for several invoices at once: an advance of the recipient, set off
-- against its expenses in payables (apply_advance).
create or replace function public.advance_from_bank_line(p_line_id uuid, p_advance_for text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines; v_payee uuid; v_payment uuid;
begin
  l := private.lock_open_bank_line(p_line_id);
  v_payee := private.bank_line_payee(l.recipient_bin);
  if v_payee is null then raise exception 'Получатель с этим БИН не найден в справочнике: укажите БИН в карточке контрагента'; end if;
  v_payment := public.record_advance_payment(l.id, v_payee, l.currency_id, l.amount, l.posting_date, p_advance_for, null,
    left(format('Выписка %s: п/п № %s от %s', l.bank, l.doc_number, to_char(l.posting_date, 'DD.MM.YYYY')), 1000));
  update public.bank_outgoing_lines set status = 'paid', payment_id = v_payment, resolved_by = auth.uid(), resolved_at = now() where id = l.id;
  return v_payment;
end $$;

-- The payment was already entered by hand: the line is linked to it, nothing new is paid.
create or replace function public.link_bank_line_to_payment(p_line_id uuid, p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines; p public.payments; v_payee uuid;
begin
  l := private.lock_open_bank_line(p_line_id);
  v_payee := private.bank_line_payee(l.recipient_bin);
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Оплата не найдена'; end if;
  if v_payee is null or p.payee_counterparty_id is distinct from v_payee or p.currency_id <> l.currency_id or p.amount <> l.amount then
    raise exception 'Оплата другого получателя, валюты или суммы';
  end if;
  if p.paid_on not between l.posting_date - 7 and l.posting_date + 7 then raise exception 'Оплата внесена другой датой: больше недели от списания'; end if;
  if exists (select 1 from public.bank_outgoing_lines where payment_id = p.id) then raise exception 'Эта оплата уже связана с другим списанием'; end if;
  if not (select private.has_permission('prices.purchase.view')) and (p.advance_for = 'goods' or exists (select 1 from public.payment_applications a
      join public.expenses e on e.id = a.expense_id where a.payment_id = p.id and e.expense_type = 'goods_cost')) then
    raise exception 'Нет доступа к стоимости товара' using errcode = '42501';
  end if;
  update public.bank_outgoing_lines set status = 'paid', payment_id = p.id, linked_existing = true, resolved_by = auth.uid(), resolved_at = now()
   where id = l.id;
end $$;

-- Not an expense of Nexus: own accounts, taxes, salaries, bank fees, loans or other with a reason.
create or replace function public.ignore_bank_outgoing_line(p_line_id uuid, p_category text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  l := private.lock_open_bank_line(p_line_id);
  if p_category is null or p_category not in ('own', 'tax', 'salary', 'bank_fee', 'loan', 'other') then raise exception 'Выберите, что это за списание'; end if;
  if p_category = 'other' and coalesce(length(v_note), 0) < 3 then raise exception 'Укажите, что это за списание'; end if;
  if length(v_note) > 500 then raise exception 'Примечание длиннее 500 символов'; end if;
  update public.bank_outgoing_lines set status = 'ignored', category = p_category, note = v_note, resolved_by = auth.uid(), resolved_at = now()
   where id = l.id;
end $$;

-- A mark is undone; a payment is not (history of payments is never edited: a mistaken one is corrected in payables).
create or replace function public.reset_bank_outgoing_line(p_line_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права вести оплаты' using errcode = '42501'; end if;
  select * into l from public.bank_outgoing_lines where id = p_line_id for update;
  if not found then raise exception 'Списание не найдено'; end if;
  if l.status = 'paid' then raise exception 'Оплата по списанию уже внесена: её не отменить отсюда, исправление — возвратом в «Кредиторке»'; end if;
  if l.status <> 'ignored' then raise exception 'Списание ещё не разнесено'; end if;
  update public.bank_outgoing_lines set status = 'unmatched', category = null, note = null, resolved_by = auth.uid(), resolved_at = now()
   where id = l.id;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.import_bank_outgoing(jsonb)', 'public.bank_outgoing_review(integer)', 'public.pay_expense_from_bank_line(uuid,uuid)',
    'public.advance_from_bank_line(uuid,text)', 'public.link_bank_line_to_payment(uuid,uuid)', 'public.ignore_bank_outgoing_line(uuid,text,text)',
    'public.reset_bank_outgoing_line(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
