-- Trade spend of customers (2026-12-05): what a retail chain costs beyond the price, and the profit of a customer after
-- it. Owner decisions of 05.12.2026 (damirator1-afk), docs/trade-spend.md:
--   * kinds: retro bonus and payment for the chain's sales data — a constant percent of the turnover with the customer;
--     marketing payment and promo bonus — amounts the chain invoices (a promo bonus belongs to a promotion of
--     commercial_programs; its check against the chain's sales report is the next step);
--   * the turnover of a percent: shipped minus returns, with VAT (the price of the order line), in tenge at the official
--     rate of the day — the very lines of the profitability report (private.profit_lines, 202611170500);
--   * the period of a percent is a month or a quarter, set per customer;
--   * conditions and payments are approved by the Director or the Executive Director (trade_spend.approve); an approved
--     condition is never edited: it is closed with an end date and a new one is entered.
-- Profit is without VAT, so trade spend enters it without VAT as well: a percent of the turnover without VAT, and an
-- invoiced amount with VAT divided by the VAT rate of the customer's country on the last day of its period.
-- Fixed amounts covering several months enter a period of the report in proportion to the days they share.
begin;

-- Permissions -----------------------------------------------------------------------------------------------------
insert into public.permissions(code, module, action, name, description) values
  ('trade_spend.view', 'trade_spend', 'view', 'Торговые затраты: просмотр',
   'Условия клиентов, выплаты сетям, начисления и прибыль клиентов после торговых затрат'),
  ('trade_spend.manage', 'trade_spend', 'manage', 'Торговые затраты: ведение',
   'Вносить условия клиентов и выплаты сетям, отменять черновики'),
  ('trade_spend.approve', 'trade_spend', 'approve', 'Торговые затраты: утверждение',
   'Утверждать условия и выплаты, закрывать и отменять утверждённые условия')
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id, granted)
select r.id, p.id, true
  from public.app_roles r
  join public.permissions p on (
       (p.code in ('trade_spend.view', 'trade_spend.manage')
        and r.code in ('director', 'executive_director', 'commercial_director', 'accountant', 'marketer'))
    -- The administrator sees every section (private.can_read_operational_archive requires each *.view), keeps none.
    or (p.code = 'trade_spend.view' and r.code = 'administrator')
    or (p.code = 'trade_spend.approve' and r.code in ('director', 'executive_director')))
on conflict (role_id, permission_id) do nothing;

-- Tables ----------------------------------------------------------------------------------------------------------
create table if not exists public.customer_trade_terms (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.counterparties(id) on delete restrict,
  kind text not null check (kind in ('retro_bonus', 'data_fee')),
  percent numeric(6, 3) not null check (percent > 0 and percent <= 100),
  period text not null check (period in ('month', 'quarter')),
  valid_from date not null,
  valid_to date,
  contract_reference text check (contract_reference is null or length(contract_reference) between 1 and 200),
  note text check (note is null or length(note) <= 1000),
  status text not null default 'draft' check (status in ('draft', 'approved', 'cancelled')),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id) on delete restrict,
  approved_at timestamptz,
  ended_by uuid references public.profiles(id) on delete restrict,
  ended_at timestamptz,
  cancelled_by uuid references public.profiles(id) on delete restrict,
  cancelled_at timestamptz,
  cancellation_reason text check (cancellation_reason is null or length(cancellation_reason) between 3 and 500),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null)),
  check (status <> 'cancelled' or (cancelled_by is not null and cancelled_at is not null and cancellation_reason is not null))
);
create index if not exists customer_trade_terms_customer_idx on public.customer_trade_terms(customer_id, kind, status);

create table if not exists public.trade_payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.counterparties(id) on delete restrict,
  kind text not null check (kind in ('retro_bonus', 'data_fee', 'marketing_payment', 'promo_bonus')),
  period_start date not null,
  period_end date not null,
  amount numeric(14, 2) not null check (amount > 0),
  currency_id uuid not null references public.currencies(id) on delete restrict,
  amount_includes_vat boolean not null default true,
  commercial_program_id uuid references public.commercial_programs(id) on delete restrict,
  document_number text check (document_number is null or length(document_number) between 1 and 100),
  document_date date,
  note text check (note is null or length(note) <= 1000),
  status text not null default 'draft' check (status in ('draft', 'approved', 'paid', 'cancelled')),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id) on delete restrict,
  approved_at timestamptz,
  paid_by uuid references public.profiles(id) on delete restrict,
  paid_at timestamptz,
  paid_on date,
  payment_reference text check (payment_reference is null or length(payment_reference) between 1 and 200),
  cancelled_by uuid references public.profiles(id) on delete restrict,
  cancelled_at timestamptz,
  cancellation_reason text check (cancellation_reason is null or length(cancellation_reason) between 3 and 500),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start),
  check (kind <> 'promo_bonus' or commercial_program_id is not null),
  check (kind not in ('retro_bonus', 'data_fee') or commercial_program_id is null),
  check (status not in ('approved', 'paid') or (approved_by is not null and approved_at is not null)),
  check (status <> 'paid' or (paid_by is not null and paid_at is not null and paid_on is not null)),
  check (status <> 'cancelled' or (cancelled_by is not null and cancelled_at is not null and cancellation_reason is not null))
);
create index if not exists trade_payments_customer_idx on public.trade_payments(customer_id, kind, status, period_start);
create index if not exists trade_payments_program_idx on public.trade_payments(commercial_program_id) where commercial_program_id is not null;
-- Every foreign key has an index (all_foreign_key_indexes.test.sql).
create index if not exists customer_trade_terms_created_by_idx on public.customer_trade_terms(created_by);
create index if not exists customer_trade_terms_approved_by_idx on public.customer_trade_terms(approved_by);
create index if not exists customer_trade_terms_ended_by_idx on public.customer_trade_terms(ended_by);
create index if not exists customer_trade_terms_cancelled_by_idx on public.customer_trade_terms(cancelled_by);
create index if not exists trade_payments_currency_idx on public.trade_payments(currency_id);
create index if not exists trade_payments_created_by_idx on public.trade_payments(created_by);
create index if not exists trade_payments_approved_by_idx on public.trade_payments(approved_by);
create index if not exists trade_payments_paid_by_idx on public.trade_payments(paid_by);
create index if not exists trade_payments_cancelled_by_idx on public.trade_payments(cancelled_by);

alter table public.customer_trade_terms enable row level security;
alter table public.trade_payments enable row level security;
revoke all on public.customer_trade_terms, public.trade_payments from public, anon, authenticated, service_role;
grant select on public.customer_trade_terms, public.trade_payments to authenticated;
drop policy if exists "trade terms visible" on public.customer_trade_terms;
create policy "trade terms visible" on public.customer_trade_terms for select to authenticated
  using ((select private.has_permission('trade_spend.view')) and private.can_access_counterparty_record('view', customer_id));
drop policy if exists "trade payments visible" on public.trade_payments;
create policy "trade payments visible" on public.trade_payments for select to authenticated
  using ((select private.has_permission('trade_spend.view')) and private.can_access_counterparty_record('view', customer_id));

drop trigger if exists audit_customer_trade_terms_changes on public.customer_trade_terms;
create trigger audit_customer_trade_terms_changes after insert or update on public.customer_trade_terms
  for each row execute function private.write_access_audit();
drop trigger if exists audit_trade_payments_changes on public.trade_payments;
create trigger audit_trade_payments_changes after insert or update on public.trade_payments
  for each row execute function private.write_access_audit();

-- Checks ----------------------------------------------------------------------------------------------------------
create or replace function private.require_trade_spend(p_action text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.has_permission('trade_spend.' || p_action)) then
    raise exception '%', case p_action when 'view' then 'Нет доступа к торговым затратам'
                                       when 'manage' then 'Нет права вести торговые затраты'
                                       else 'Утверждают торговые затраты Директор или Исполнительный директор' end
      using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_trade_spend(text) from public, anon, authenticated, service_role;

create or replace function private.require_trade_customer(p_customer_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_customer_id is null
     or not exists (select 1 from public.counterparties c where c.id = p_customer_id and 'customer' = any(c.roles))
     or not private.can_access_counterparty_record('view', p_customer_id) then
    raise exception 'Клиент не найден или недоступен' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_trade_customer(uuid) from public, anon, authenticated, service_role;

-- Conditions of a customer ----------------------------------------------------------------------------------------
create or replace function public.create_trade_term(
  p_customer_id uuid, p_kind text, p_percent numeric, p_period text, p_valid_from date, p_valid_to date,
  p_contract_reference text, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_trade_spend('manage');
  perform private.require_trade_customer(p_customer_id);
  if p_kind is null or p_kind not in ('retro_bonus', 'data_fee') then
    raise exception 'Выберите вид условия: ретро-бонус или плата за данные о продажах';
  end if;
  if p_period is null or p_period not in ('month', 'quarter') then raise exception 'Выберите период начисления: месяц или квартал'; end if;
  if p_percent is null or p_percent <= 0 or p_percent > 100 or round(p_percent, 3) <> p_percent then
    raise exception 'Процент — больше нуля, не больше 100, до трёх знаков после запятой';
  end if;
  if p_valid_from is null or (p_valid_to is not null and p_valid_to < p_valid_from) then
    raise exception 'Проверьте даты действия условия';
  end if;
  insert into public.customer_trade_terms(customer_id, kind, percent, period, valid_from, valid_to, contract_reference, note, created_by)
  values (p_customer_id, p_kind, p_percent, p_period, p_valid_from, p_valid_to,
          nullif(btrim(p_contract_reference), ''), nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.approve_trade_term(p_term_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.customer_trade_terms;
begin
  perform private.require_trade_spend('approve');
  select * into t from public.customer_trade_terms where id = p_term_id for update;
  if not found then raise exception 'Условие не найдено'; end if;
  perform private.require_trade_customer(t.customer_id);
  if t.status <> 'draft' then raise exception 'Утвердить можно только черновик условия'; end if;
  -- One approved condition of a kind per customer and day: concurrent approvals of the same customer wait here.
  perform pg_advisory_xact_lock(hashtextextended('trade_term:' || t.customer_id || ':' || t.kind, 20261205));
  if exists (select 1 from public.customer_trade_terms o
              where o.customer_id = t.customer_id and o.kind = t.kind and o.status = 'approved' and o.id <> t.id
                and daterange(o.valid_from, o.valid_to, '[]') && daterange(t.valid_from, t.valid_to, '[]')) then
    raise exception 'У клиента уже есть утверждённое условие этого вида на эти даты: закройте его датой до начала нового';
  end if;
  update public.customer_trade_terms set status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now()
   where id = t.id;
end $$;

-- An approved condition is never edited: it ends on a date (only earlier than now set), and a new one starts after it.
create or replace function public.end_trade_term(p_term_id uuid, p_valid_to date) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.customer_trade_terms;
begin
  perform private.require_trade_spend('approve');
  select * into t from public.customer_trade_terms where id = p_term_id for update;
  if not found then raise exception 'Условие не найдено'; end if;
  perform private.require_trade_customer(t.customer_id);
  if t.status <> 'approved' then raise exception 'Закрыть датой можно только утверждённое условие'; end if;
  if p_valid_to is null or p_valid_to < t.valid_from or (t.valid_to is not null and p_valid_to >= t.valid_to) then
    raise exception 'Дата окончания — не раньше начала действия и раньше нынешней даты окончания';
  end if;
  update public.customer_trade_terms set valid_to = p_valid_to, ended_by = auth.uid(), ended_at = now(), updated_at = now()
   where id = t.id;
end $$;

-- A draft is cancelled by those who keep conditions; an approved condition only by an approver, with a reason: its
-- accruals disappear from the reports (to stop a condition, end it with a date instead).
create or replace function public.cancel_trade_term(p_term_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.customer_trade_terms; v_reason text := btrim(p_reason);
begin
  select * into t from public.customer_trade_terms where id = p_term_id for update;
  if not found then raise exception 'Условие не найдено'; end if;
  perform private.require_trade_spend(case when t.status = 'approved' then 'approve' else 'manage' end);
  perform private.require_trade_customer(t.customer_id);
  if t.status = 'cancelled' then raise exception 'Условие уже отменено'; end if;
  if coalesce(length(v_reason), 0) not between 3 and 500 then raise exception 'Укажите причину отмены'; end if;
  update public.customer_trade_terms
     set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancellation_reason = v_reason, updated_at = now()
   where id = t.id;
end $$;

-- Payments the chains invoice -------------------------------------------------------------------------------------
create or replace function public.create_trade_payment(
  p_customer_id uuid, p_kind text, p_period_start date, p_period_end date, p_amount numeric, p_currency_id uuid,
  p_amount_includes_vat boolean, p_commercial_program_id uuid, p_document_number text, p_document_date date, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_program public.commercial_programs;
begin
  perform private.require_trade_spend('manage');
  perform private.require_trade_customer(p_customer_id);
  if p_kind is null or p_kind not in ('retro_bonus', 'data_fee', 'marketing_payment', 'promo_bonus') then
    raise exception 'Выберите вид выплаты';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end < p_period_start then
    raise exception 'Проверьте период выплаты';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount then raise exception 'Сумма — больше нуля, до копеек'; end if;
  if p_currency_id is null or not exists (select 1 from public.currencies where id = p_currency_id) then
    raise exception 'Выберите валюту';
  end if;
  if p_kind in ('retro_bonus', 'data_fee') and p_commercial_program_id is not null then
    raise exception 'Ретро-бонус и плата за данные не относятся к промо';
  end if;
  if p_kind = 'promo_bonus' and p_commercial_program_id is null then raise exception 'Выберите промо, к которому относится акционный бонус'; end if;
  if p_commercial_program_id is not null then
    select * into v_program from public.commercial_programs where id = p_commercial_program_id;
    if not found or v_program.kind <> 'promotion' or v_program.status not in ('approved', 'ordered') then
      raise exception 'Выплата относится только к утверждённому промо';
    end if;
    if v_program.customer_id is not null and v_program.customer_id <> p_customer_id then
      raise exception 'Промо проводится для другого клиента';
    end if;
  end if;
  insert into public.trade_payments(customer_id, kind, period_start, period_end, amount, currency_id, amount_includes_vat,
                                    commercial_program_id, document_number, document_date, note, created_by)
  values (p_customer_id, p_kind, p_period_start, p_period_end, p_amount, p_currency_id, coalesce(p_amount_includes_vat, true),
          p_commercial_program_id, nullif(btrim(p_document_number), ''), p_document_date, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.approve_trade_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.trade_payments;
begin
  perform private.require_trade_spend('approve');
  select * into t from public.trade_payments where id = p_payment_id for update;
  if not found then raise exception 'Выплата не найдена'; end if;
  perform private.require_trade_customer(t.customer_id);
  if t.status <> 'draft' then raise exception 'Утвердить можно только черновик выплаты'; end if;
  update public.trade_payments set status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now()
   where id = t.id;
end $$;

-- The payment itself is made outside Nexus; this records that it was, by those who pay (finance.pay).
create or replace function public.mark_trade_payment_paid(p_payment_id uuid, p_paid_on date, p_payment_reference text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.trade_payments;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права отмечать оплаты' using errcode = '42501'; end if;
  select * into t from public.trade_payments where id = p_payment_id for update;
  if not found or not (select private.has_permission('trade_spend.view')) then raise exception 'Выплата не найдена'; end if;
  perform private.require_trade_customer(t.customer_id);
  if t.status <> 'approved' then raise exception 'Отметить оплату можно только у утверждённой выплаты'; end if;
  if p_paid_on is null or p_paid_on > private.business_today() then raise exception 'Дата оплаты — не в будущем'; end if;
  update public.trade_payments
     set status = 'paid', paid_by = auth.uid(), paid_at = now(), paid_on = p_paid_on,
         payment_reference = nullif(btrim(p_payment_reference), ''), updated_at = now()
   where id = t.id;
end $$;

create or replace function public.cancel_trade_payment(p_payment_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.trade_payments; v_reason text := btrim(p_reason);
begin
  select * into t from public.trade_payments where id = p_payment_id for update;
  if not found then raise exception 'Выплата не найдена'; end if;
  perform private.require_trade_spend(case when t.status = 'approved' then 'approve' else 'manage' end);
  perform private.require_trade_customer(t.customer_id);
  if t.status = 'paid' then raise exception 'Оплаченную выплату отменить нельзя'; end if;
  if t.status = 'cancelled' then raise exception 'Выплата уже отменена'; end if;
  if coalesce(length(v_reason), 0) not between 3 and 500 then raise exception 'Укажите причину отмены'; end if;
  update public.trade_payments
     set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancellation_reason = v_reason, updated_at = now()
   where id = t.id;
end $$;

-- Figures ---------------------------------------------------------------------------------------------------------
-- An invoiced amount in tenge without VAT: at the official rate and the VAT rate of the customer's country on the last
-- day of its period. Null when a rate is missing: never converted at 1 or counted as zero.
create or replace function private.trade_payment_net_kzt(p_payment_id uuid)
returns numeric
language sql stable security definer set search_path = '' as $$
  select round(p.amount * r.rate / case when p.amount_includes_vat then 1 + v.rate else 1 end, 2)
    from public.trade_payments p
    join public.counterparties c on c.id = p.customer_id
    cross join lateral (select x.rate from private.official_conversion(p.currency_id, (select id from public.currencies where code = 'KZT'), p.period_end) x) r
    left join lateral (select private.vat_rate_on(c.country, p.period_end) as rate) v on true
   where p.id = p_payment_id and (not p.amount_includes_vat or v.rate is not null)
$$;
revoke all on function private.trade_payment_net_kzt(uuid) from public, anon, authenticated, service_role;

-- Accruals of the approved percent conditions by their periods (month or quarter) that meet the requested dates. The
-- base is the turnover of the whole period within the condition's dates; invoiced and paid are the payments of the same
-- customer, kind and period.
create or replace function public.trade_accruals(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare v_kzt uuid := (select id from public.currencies where code = 'KZT');
begin
  perform private.require_trade_spend('view');
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3660 then raise exception 'Укажите период до 10 лет'; end if;
  return (
    with periods as (
      select t.id as term_id, t.customer_id, t.kind, t.percent, t.period, g::date as period_start,
             (g + q.step)::date - 1 as period_end,
             greatest(g::date, t.valid_from) as from_d,
             least((g + q.step)::date - 1, coalesce(t.valid_to, 'infinity'::date)) as to_d
        from public.customer_trade_terms t
       cross join lateral (select case t.period when 'month' then interval '1 month' else interval '3 months' end as step) q
       cross join lateral generate_series(date_trunc(t.period, greatest(t.valid_from, p_from)::timestamp),
                                          least(coalesce(t.valid_to, p_to), p_to)::timestamp, q.step) g
       where t.status = 'approved' and t.valid_from <= p_to and coalesce(t.valid_to, p_to) >= p_from
         and private.can_access_counterparty_record('view', t.customer_id)
    ), span as (
      select min(p.from_d) as a, max(p.to_d) as b from periods p
    ), lines as (
      -- Each line of turnover once, for the whole span of the periods asked.
      select l.customer_id, l.line_date, l.revenue_gross_kzt, l.revenue_net_kzt
        from span s cross join lateral private.profit_lines(s.a, s.b) l
       where s.a is not null and l.customer_id in (select p.customer_id from periods p)
    ), rows as (
      select p.*, b.base_gross, b.base_net, b.incomplete,
             round(b.base_gross * p.percent / 100, 2) as accrual_gross,
             round(b.base_net * p.percent / 100, 2) as accrual_net,
             pay.invoiced, pay.paid, pay.drafts, pay.no_rate
        from periods p
        cross join lateral (
          select coalesce(sum(l.revenue_gross_kzt), 0) as base_gross, coalesce(sum(l.revenue_net_kzt), 0) as base_net,
                 count(*) filter (where l.revenue_gross_kzt is null) as incomplete
            from lines l where l.customer_id = p.customer_id and l.line_date between p.from_d and p.to_d) b
        cross join lateral (
          select coalesce(sum(round(x.amount * r.rate, 2)) filter (where x.status in ('approved', 'paid')), 0) as invoiced,
                 coalesce(sum(round(x.amount * r.rate, 2)) filter (where x.status = 'paid'), 0) as paid,
                 coalesce(sum(round(x.amount * r.rate, 2)) filter (where x.status = 'draft'), 0) as drafts,
                 count(*) filter (where r.rate is null) as no_rate
            from public.trade_payments x
            left join lateral (select c.rate from private.official_conversion(x.currency_id, v_kzt, x.period_end) c) r on true
           where x.customer_id = p.customer_id and x.kind = p.kind and x.period_start = p.period_start
             and x.period_end = p.period_end and x.status <> 'cancelled') pay
    )
    select jsonb_build_object('from', p_from, 'to', p_to, 'currency', 'KZT',
      'rows', coalesce(jsonb_agg(jsonb_build_object(
          'term_id', r.term_id, 'customer_id', r.customer_id,
          'customer', (select coalesce(c.short_name, c.legal_name) from public.counterparties c where c.id = r.customer_id),
          'kind', r.kind, 'percent', r.percent::text, 'period', r.period,
          'period_start', r.period_start, 'period_end', r.period_end, 'from', r.from_d, 'to', r.to_d,
          'finished', r.period_end < private.business_today(),
          'base_gross', r.base_gross::text, 'base_net', r.base_net::text, 'incomplete_lines', r.incomplete,
          'accrual_gross', r.accrual_gross::text, 'accrual_net', r.accrual_net::text,
          'invoiced', r.invoiced::text, 'paid', r.paid::text, 'drafts', r.drafts::text, 'no_rate', r.no_rate,
          'difference', (r.invoiced - r.accrual_gross)::text)
          order by r.period_start desc, r.customer_id, r.kind), '[]'::jsonb))
      from rows r);
end $$;

-- Profit of each customer after trade spend, for the dates of the report. Gross profit, revenue and completeness are
-- those of the profitability report by customer; trade spend: the percents of the approved conditions on each line of
-- the turnover (without VAT), and the approved and paid marketing payments and promo bonuses in proportion to the days
-- their period shares with the report.
create or replace function public.customer_trade_profitability(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
begin
  perform private.require_profitability();
  perform private.require_trade_spend('view');
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3660 then raise exception 'Укажите период до 10 лет'; end if;
  return (
    with l as (
      select x.*,
             (select t.percent from public.customer_trade_terms t
               where t.customer_id = x.customer_id and t.kind = 'retro_bonus' and t.status = 'approved'
                 and x.line_date between t.valid_from and coalesce(t.valid_to, 'infinity'::date) limit 1) as retro_pct,
             (select t.percent from public.customer_trade_terms t
               where t.customer_id = x.customer_id and t.kind = 'data_fee' and t.status = 'approved'
                 and x.line_date between t.valid_from and coalesce(t.valid_to, 'infinity'::date) limit 1) as data_pct
        from private.profit_lines(p_from, p_to) x
    ), sales as (
      select l.customer_id,
             coalesce(sum(l.revenue_net_kzt), 0) as revenue_net,
             coalesce(sum(l.revenue_gross_kzt), 0) as revenue_gross,
             coalesce(sum(l.revenue_net_kzt) filter (where l.status = 'approved'), 0) as complete_revenue,
             coalesce(sum(l.cost_kzt) filter (where l.status = 'approved'), 0) as cost,
             count(*) as lines, count(*) filter (where l.status <> 'approved') as incomplete_lines,
             round(coalesce(sum(l.revenue_net_kzt * l.retro_pct / 100), 0), 2) as retro,
             round(coalesce(sum(l.revenue_net_kzt * l.data_pct / 100), 0), 2) as data_fee
        from l group by l.customer_id
    ), pays as (
      select p.customer_id, p.kind,
             private.trade_payment_net_kzt(p.id) as net,
             (least(p.period_end, p_to) - greatest(p.period_start, p_from) + 1)::numeric / (p.period_end - p.period_start + 1) as share
        from public.trade_payments p
       where p.kind in ('marketing_payment', 'promo_bonus') and p.status in ('approved', 'paid')
         and p.period_start <= p_to and p.period_end >= p_from
    ), spend as (
      select y.customer_id,
             round(coalesce(sum(y.net * y.share) filter (where y.kind = 'marketing_payment'), 0), 2) as marketing,
             round(coalesce(sum(y.net * y.share) filter (where y.kind = 'promo_bonus'), 0), 2) as promo,
             count(*) filter (where y.net is null) as no_rate
        from pays y group by y.customer_id
    ), joined as (
      select coalesce(s.customer_id, sp.customer_id) as customer_id,
             coalesce(s.revenue_net, 0) as revenue_net, coalesce(s.revenue_gross, 0) as revenue_gross,
             coalesce(s.complete_revenue, 0) as complete_revenue, coalesce(s.cost, 0) as cost,
             coalesce(s.lines, 0) as lines, coalesce(s.incomplete_lines, 0) as incomplete_lines,
             coalesce(s.retro, 0) as retro, coalesce(s.data_fee, 0) as data_fee,
             coalesce(sp.marketing, 0) as marketing, coalesce(sp.promo, 0) as promo, coalesce(sp.no_rate, 0) as no_rate
        from sales s full join spend sp on sp.customer_id = s.customer_id
    ), rows as (
      select j.*, j.retro + j.data_fee + j.marketing + j.promo as trade,
             j.complete_revenue - j.cost as profit,
             j.complete_revenue - j.cost - (j.retro + j.data_fee + j.marketing + j.promo) as profit_after
        from joined j
    )
    select jsonb_build_object('from', p_from, 'to', p_to, 'currency', 'KZT',
      'rows', coalesce(jsonb_agg(jsonb_build_object(
          'customer_id', r.customer_id,
          'name', coalesce((select coalesce(c.short_name, c.legal_name) from public.counterparties c where c.id = r.customer_id), '—'),
          'revenue_net', r.revenue_net::text, 'revenue_gross', r.revenue_gross::text,
          'complete_revenue', r.complete_revenue::text, 'cost', r.cost::text, 'profit', r.profit::text,
          'retro_bonus', r.retro::text, 'data_fee', r.data_fee::text, 'marketing_payment', r.marketing::text, 'promo_bonus', r.promo::text,
          'trade_spend', r.trade::text, 'profit_after', r.profit_after::text,
          'margin_pct', case when r.complete_revenue <> 0 then round(r.profit / r.complete_revenue * 100, 2) end,
          'margin_after_pct', case when r.complete_revenue <> 0 then round(r.profit_after / r.complete_revenue * 100, 2) end,
          'trade_share_pct', case when r.revenue_net <> 0 then round(r.trade / r.revenue_net * 100, 2) end,
          'lines', r.lines, 'incomplete_lines', r.incomplete_lines, 'payments_without_rate', r.no_rate)
          order by r.profit_after, r.customer_id), '[]'::jsonb),
      'totals', jsonb_build_object(
          'revenue_net', coalesce(sum(r.revenue_net), 0)::text, 'revenue_gross', coalesce(sum(r.revenue_gross), 0)::text,
          'complete_revenue', coalesce(sum(r.complete_revenue), 0)::text, 'cost', coalesce(sum(r.cost), 0)::text,
          'profit', coalesce(sum(r.profit), 0)::text, 'retro_bonus', coalesce(sum(r.retro), 0)::text,
          'data_fee', coalesce(sum(r.data_fee), 0)::text, 'marketing_payment', coalesce(sum(r.marketing), 0)::text,
          'promo_bonus', coalesce(sum(r.promo), 0)::text, 'trade_spend', coalesce(sum(r.trade), 0)::text,
          'profit_after', coalesce(sum(r.profit_after), 0)::text,
          'lines', coalesce(sum(r.lines), 0), 'incomplete_lines', coalesce(sum(r.incomplete_lines), 0),
          'payments_without_rate', coalesce(sum(r.no_rate), 0)))
      from rows r);
end $$;

-- Grants ----------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_trade_term(uuid,text,numeric,text,date,date,text,text)', 'public.approve_trade_term(uuid)',
    'public.end_trade_term(uuid,date)', 'public.cancel_trade_term(uuid,text)',
    'public.create_trade_payment(uuid,text,date,date,numeric,uuid,boolean,uuid,text,date,text)',
    'public.approve_trade_payment(uuid)', 'public.mark_trade_payment_paid(uuid,date,text)', 'public.cancel_trade_payment(uuid,text)',
    'public.trade_accruals(date,date)', 'public.customer_trade_profitability(date,date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
