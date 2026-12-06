-- Chains' acts of completed works read into payments to chains (2026-12-06), on top of trade spend (202612051000).
-- The chains and their agents invoice the retro bonus, promotions and marketing with acts (АВР, form Р-1) in PDF. The
-- application reads an act (executor's BIN, number, date, contract, lines with the cost with VAT and the VAT in it)
-- and records it here for checking. Nexus suggests for every line the customer (the chain named in the line — an agent
-- lists the chains it invoices for — or else the executor found by its BIN), the kind of payment, the period, and for a
-- promo bonus the approved promotions of that customer over that period: the chains often do not name the promotion
-- (owner, 06.12.2026). The employee checks each line and posts the act: its lines become draft payments to chains,
-- which the Director or the Executive Director approves as before. A line may be left out (already entered by hand).
-- Logistics, advertising, equipment rent count as marketing (owner, 06.12.2026). An act is recorded once: the same
-- file, or the same number and date from the same executor, is a duplicate.
begin;

create table if not exists public.trade_acts (
  id uuid primary key default gen_random_uuid(),
  file_name text not null check (length(file_name) between 1 and 255),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  executor_bin text not null check (executor_bin ~ '^[0-9]{12}$'),
  executor_name text not null check (length(executor_name) between 1 and 300),
  executor_id uuid references public.counterparties(id) on delete restrict,
  act_number text not null check (length(act_number) between 1 and 100),
  act_date date not null,
  contract text check (contract is null or length(contract) <= 500),
  total numeric(14, 2) check (total is null or total > 0),
  vat_total numeric(14, 2) check (vat_total is null or vat_total >= 0),
  status text not null default 'new' check (status in ('new', 'posted', 'dismissed')),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  posted_by uuid references public.profiles(id) on delete restrict,
  posted_at timestamptz,
  dismissed_by uuid references public.profiles(id) on delete restrict,
  dismissed_at timestamptz,
  dismissal_reason text check (dismissal_reason is null or length(dismissal_reason) between 3 and 500),
  updated_at timestamptz not null default now(),
  check (status <> 'posted' or (posted_by is not null and posted_at is not null)),
  check (status <> 'dismissed' or (dismissed_by is not null and dismissed_at is not null and dismissal_reason is not null))
);
create unique index if not exists trade_acts_file_unique on public.trade_acts(file_sha256) where status <> 'dismissed';
create unique index if not exists trade_acts_document_unique on public.trade_acts(executor_bin, act_number, act_date) where status <> 'dismissed';
create index if not exists trade_acts_status_idx on public.trade_acts(status, act_date desc);
create index if not exists trade_acts_executor_idx on public.trade_acts(executor_id);
create index if not exists trade_acts_created_by_idx on public.trade_acts(created_by);
create index if not exists trade_acts_posted_by_idx on public.trade_acts(posted_by);
create index if not exists trade_acts_dismissed_by_idx on public.trade_acts(dismissed_by);

create table if not exists public.trade_act_lines (
  id uuid primary key default gen_random_uuid(),
  act_id uuid not null references public.trade_acts(id) on delete restrict,
  line_no integer not null check (line_no between 1 and 999),
  description text not null check (length(description) <= 1000),
  amount numeric(14, 2) not null check (amount > 0),
  vat_amount numeric(14, 2) not null check (vat_amount >= 0 and vat_amount < amount),
  kind text not null check (kind in ('retro_bonus', 'data_fee', 'marketing_payment', 'promo_bonus')),
  period_start date not null,
  period_end date not null,
  chain_name text check (chain_name is null or length(chain_name) <= 300),
  decision text check (decision is null or decision in ('payment', 'skipped')),
  trade_payment_id uuid unique references public.trade_payments(id) on delete restrict,
  unique (act_id, line_no),
  check (period_end >= period_start),
  check (decision is distinct from 'payment' or trade_payment_id is not null)
);

alter table public.trade_acts enable row level security;
alter table public.trade_act_lines enable row level security;
revoke all on public.trade_acts, public.trade_act_lines from public, anon, authenticated, service_role;
grant select on public.trade_acts, public.trade_act_lines to authenticated;
drop policy if exists "trade acts visible" on public.trade_acts;
create policy "trade acts visible" on public.trade_acts for select to authenticated
  using ((select private.has_permission('trade_spend.view')));
drop policy if exists "trade act lines visible" on public.trade_act_lines;
create policy "trade act lines visible" on public.trade_act_lines for select to authenticated
  using (exists (select 1 from public.trade_acts a where a.id = act_id));

drop trigger if exists audit_trade_acts_changes on public.trade_acts;
create trigger audit_trade_acts_changes after insert or update on public.trade_acts
  for each row execute function private.write_access_audit();
drop trigger if exists audit_trade_act_lines_changes on public.trade_act_lines;
create trigger audit_trade_act_lines_changes after insert or update on public.trade_act_lines
  for each row execute function private.write_access_audit();

-- A name to compare chains by: lower case, Kazakh letters and Latin look-alikes as Russian ones («Тестi Сауда» and
-- «Тесті Сауда» are one chain), without punctuation and the legal form (ТОО, АО, ИП).
create or replace function private.party_name_key(p_name text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(
           ' ' || regexp_replace(translate(lower(coalesce(p_name, '')), 'іәөұүқғңһёaeopcxyiktmbh', 'иаоуукгнхеаеорсхуиктмвн'),
                                 '[^0-9a-zа-я]+', ' ', 'g') || ' ',
           ' (товарищество с ограниченнои ответственностью|товарищество с ограниченной ответственностью|тоо|ао|ип) ', ' ', 'g'),
         ' +', ' ', 'g'))
$$;
revoke all on function private.party_name_key(text) from public, anon, authenticated, service_role;

-- The customer a chain named in a line is: the one customer whose name is that name, or else the one whose name
-- contains it. Null when there is none or more than one.
create or replace function private.customer_by_chain_name(p_chain text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_key text := private.party_name_key(p_chain); v_ids uuid[];
begin
  if length(v_key) < 3 then return null; end if;
  select array_agg(c.id) into v_ids from public.counterparties c
   where 'customer' = any(c.roles) and c.status = 'active'
     and (private.party_name_key(c.legal_name) = v_key or private.party_name_key(c.short_name) = v_key);
  if cardinality(v_ids) = 1 then return v_ids[1]; end if;
  if v_ids is not null then return null; end if;
  select array_agg(c.id) into v_ids from public.counterparties c
   where 'customer' = any(c.roles) and c.status = 'active'
     and (position(v_key in private.party_name_key(c.legal_name)) > 0 or position(v_key in private.party_name_key(c.short_name)) > 0);
  return case when cardinality(v_ids) = 1 then v_ids[1] end;
end $$;
revoke all on function private.customer_by_chain_name(text) from public, anon, authenticated, service_role;

-- p_act: {executor_bin, executor_name, number, date, contract, total, vat_total,
--         lines: [{no, description, amount, vat, kind, period_start, period_end, chain}]}, as the application read it.
create or replace function public.register_trade_act(p_file_name text, p_file_sha256 text, p_act jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_existing uuid; v_bin text; v_number text; v_date date; v_lines jsonb; l jsonb;
begin
  perform private.require_trade_spend('manage');
  if p_file_name is null or length(btrim(p_file_name)) not between 1 and 255 then raise exception 'Не указано имя файла'; end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'Не указан отпечаток файла'; end if;
  if p_act is null or jsonb_typeof(p_act) <> 'object' then raise exception 'Акт не прочитан'; end if;
  v_bin := p_act ->> 'executor_bin';
  v_number := btrim(coalesce(p_act ->> 'number', ''));
  if v_bin is null or v_bin !~ '^[0-9]{12}$' then raise exception 'В акте нет БИН исполнителя'; end if;
  if length(v_number) not between 1 and 100 then raise exception 'В акте нет номера'; end if;
  if coalesce(p_act ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'В акте нет даты'; end if;
  v_date := (p_act ->> 'date')::date;
  v_lines := p_act -> 'lines';
  if v_lines is null or jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) not between 1 and 200 then
    raise exception 'В акте нет строк услуг';
  end if;

  select id into v_existing from public.trade_acts
   where status <> 'dismissed' and (file_sha256 = p_file_sha256 or (executor_bin = v_bin and act_number = v_number and act_date = v_date))
   limit 1;
  if v_existing is not null then return jsonb_build_object('act_id', v_existing, 'duplicate', true); end if;

  insert into public.trade_acts(file_name, file_sha256, executor_bin, executor_name, executor_id, act_number, act_date, contract,
                                total, vat_total, created_by)
  values (btrim(p_file_name), p_file_sha256, v_bin, left(coalesce(nullif(btrim(p_act ->> 'executor_name'), ''), v_bin), 300),
          (select c.id from public.counterparties c where c.tax_id = v_bin order by c.status = 'active' desc, c.id limit 1),
          v_number, v_date, nullif(left(btrim(coalesce(p_act ->> 'contract', '')), 500), ''),
          case when coalesce(p_act ->> 'total', '') ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' and (p_act ->> 'total')::numeric > 0 then (p_act ->> 'total')::numeric end,
          case when coalesce(p_act ->> 'vat_total', '') ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then (p_act ->> 'vat_total')::numeric end,
          auth.uid())
  returning id into v_id;

  for l in select value from jsonb_array_elements(v_lines) loop
    if jsonb_typeof(l) <> 'object' or coalesce(l ->> 'no', '') !~ '^[0-9]{1,3}$'
       or coalesce(l ->> 'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' or coalesce(l ->> 'vat', '') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
       or coalesce(l ->> 'period_start', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(l ->> 'period_end', '') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(l ->> 'kind', '') not in ('retro_bonus', 'data_fee', 'marketing_payment', 'promo_bonus') then
      raise exception 'Строка акта прочитана с ошибкой';
    end if;
    insert into public.trade_act_lines(act_id, line_no, description, amount, vat_amount, kind, period_start, period_end, chain_name)
    values (v_id, (l ->> 'no')::integer, left(coalesce(l ->> 'description', ''), 1000), (l ->> 'amount')::numeric, (l ->> 'vat')::numeric,
            l ->> 'kind', (l ->> 'period_start')::date, (l ->> 'period_end')::date, nullif(left(btrim(coalesce(l ->> 'chain', '')), 300), ''));
  end loop;
  return jsonb_build_object('act_id', v_id, 'duplicate', false);
end $$;

-- The acts waiting for checking, with the suggestions for every line, and the acts handled in the last 60 days.
create or replace function public.trade_acts_open() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_trade_spend('view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'file_name', a.file_name, 'executor_bin', a.executor_bin, 'executor_name', a.executor_name,
      'executor_id', a.executor_id, 'executor', (select coalesce(c.short_name, c.legal_name) from public.counterparties c where c.id = a.executor_id),
      'act_number', a.act_number, 'act_date', a.act_date, 'contract', a.contract, 'total', a.total::text, 'vat_total', a.vat_total::text,
      'status', a.status, 'dismissal_reason', a.dismissal_reason, 'created_at', a.created_at,
      'lines_total', (select sum(l.amount)::text from public.trade_act_lines l where l.act_id = a.id),
      'similar_payments', (select count(*) from public.trade_payments p where p.status <> 'cancelled'
                              and p.document_number = a.act_number and p.document_date = a.act_date
                              and not exists (select 1 from public.trade_act_lines l where l.trade_payment_id = p.id)),
      'lines', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'line_no', s.line_no, 'description', s.description, 'amount', s.amount::text, 'vat_amount', s.vat_amount::text,
          'kind', s.kind, 'period_start', s.period_start, 'period_end', s.period_end, 'chain_name', s.chain_name,
          'decision', s.decision, 'trade_payment_id', s.trade_payment_id,
          'payment_status', (select p.status from public.trade_payments p where p.id = s.trade_payment_id),
          'customer_id', s.customer_id, 'chain_found', s.chain_found,
          'promotions', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'version', g.version,
                                   'starts_on', g.starts_on, 'ends_on', g.ends_on) order by g.starts_on, g.name), '[]'::jsonb)
                           from public.commercial_programs g
                          where s.customer_id is not null and g.kind = 'promotion' and g.status in ('approved', 'ordered')
                            and (g.customer_id is null or g.customer_id = s.customer_id)
                            and g.starts_on <= s.period_end and g.ends_on >= s.period_start))
          order by s.line_no), '[]'::jsonb)
        from (select l.*, m.customer_id, m.chain_found
                from public.trade_act_lines l
                cross join lateral (select private.customer_by_chain_name(l.chain_name) as chain_customer) h
                cross join lateral (select coalesce(h.chain_customer, a.executor_id) as customer_id,
                                           h.chain_customer is not null as chain_found) m
               where l.act_id = a.id) s))
      order by a.status = 'new' desc, a.act_date desc, a.created_at desc)
      from public.trade_acts a
     where a.status = 'new' or a.updated_at >= now() - interval '60 days'), '[]'::jsonb);
end $$;

-- Posting an act: p_lines has a decision for every line of it,
-- [{line_id, customer_id, kind, period_start, period_end, program_id}] with kind 'skip' for a line left out.
-- Each other line becomes a draft payment to the chain through create_trade_payment, with all its checks.
create or replace function public.post_trade_act(p_act_id uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare a public.trade_acts; l public.trade_act_lines; d jsonb; v_payment uuid; v_count integer := 0; v_kzt uuid;
begin
  perform private.require_trade_spend('manage');
  select * into a from public.trade_acts where id = p_act_id for update;
  if not found then raise exception 'Акт не найден'; end if;
  if a.status <> 'new' then raise exception 'Акт уже разобран'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'Нет решений по строкам акта'; end if;
  select id into v_kzt from public.currencies where code = 'KZT';
  if v_kzt is null then raise exception 'В справочнике нет тенге'; end if;
  for l in select * from public.trade_act_lines where act_id = a.id order by line_no for update loop
    d := null;
    select value into d from jsonb_array_elements(p_lines) where value ->> 'line_id' = l.id::text limit 1;
    if d is null then raise exception 'Не решено, что делать со строкой % акта', l.line_no; end if;
    if d ->> 'kind' = 'skip' then
      update public.trade_act_lines set decision = 'skipped' where id = l.id;
      continue;
    end if;
    if coalesce(d ->> 'customer_id', '') !~ '^[0-9a-f-]{36}$' then raise exception 'Строка %: выберите сеть', l.line_no; end if;
    if coalesce(d ->> 'period_start', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(d ->> 'period_end', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Строка %: проверьте период', l.line_no;
    end if;
    begin
      v_payment := public.create_trade_payment((d ->> 'customer_id')::uuid, d ->> 'kind', (d ->> 'period_start')::date,
        (d ->> 'period_end')::date, l.amount, v_kzt, true,
        case when coalesce(d ->> 'program_id', '') ~ '^[0-9a-f-]{36}$' then (d ->> 'program_id')::uuid end,
        a.act_number, a.act_date, left(format('Акт %s № %s от %s, строка %s: %s', a.executor_name, a.act_number,
                                             to_char(a.act_date, 'DD.MM.YYYY'), l.line_no, l.description), 1000));
    exception when raise_exception then
      raise exception 'Строка %: %', l.line_no, sqlerrm;
    end;
    update public.trade_act_lines set decision = 'payment', trade_payment_id = v_payment where id = l.id;
    v_count := v_count + 1;
  end loop;
  update public.trade_acts set status = 'posted', posted_by = auth.uid(), posted_at = now(), updated_at = now() where id = a.id;
  return v_count;
end $$;

-- An act read by mistake (not ours, already entered by hand) is set aside with a reason; it may then be read again.
create or replace function public.dismiss_trade_act(p_act_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.trade_acts; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_trade_spend('manage');
  select * into a from public.trade_acts where id = p_act_id for update;
  if not found then raise exception 'Акт не найден'; end if;
  if a.status <> 'new' then raise exception 'Отложить можно только неразобранный акт'; end if;
  if length(v_reason) < 3 then raise exception 'Укажите причину'; end if;
  update public.trade_acts set status = 'dismissed', dismissed_by = auth.uid(), dismissed_at = now(),
         dismissal_reason = left(v_reason, 500), updated_at = now()
   where id = a.id;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.register_trade_act(text,text,jsonb)', 'public.trade_acts_open()', 'public.post_trade_act(uuid,jsonb)',
    'public.dismiss_trade_act(uuid,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
