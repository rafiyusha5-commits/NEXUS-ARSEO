-- Results of promotions and the chains' sales reports (2026-12-05), second step of trade spend (202612051000).
-- Owner decisions of 05.12.2026 (damirator1-afk), docs/promo-results.md:
--   * a promotion is ours: we give a chain a discount on some products for a period; after it the chain sends a sales
--     report (расшифровка) of what it sold in the promotion and asks to be compensated. The compensation of a piece is
--     the discount of the promotion line × our price to that chain: Nexus computes what the report should come to and
--     shows where the chain's figures differ; an approved report becomes the promo bonus of the promotion;
--   * the result of a promotion compares our shipments to the chain during it with the usual ones: the average of the
--     8 weeks before the promotion; the extra pieces earn the gross profit per piece of the promotion; the promotion
--     pays off when that extra profit is above its costs (promo bonuses and marketing payments of the promotion).
-- Approval as for trade spend: the Director or the Executive Director (trade_spend.approve). Profit figures only for
-- those who see the profitability report (reports.view and prices.purchase.view); pieces and money for the others.
begin;

create table if not exists public.promo_claims (
  id uuid primary key default gen_random_uuid(),
  commercial_program_id uuid not null references public.commercial_programs(id) on delete restrict,
  customer_id uuid not null references public.counterparties(id) on delete restrict,
  document_number text check (document_number is null or length(document_number) between 1 and 100),
  document_date date,
  note text check (note is null or length(note) <= 1000),
  status text not null default 'draft' check (status in ('draft', 'approved', 'cancelled')),
  trade_payment_id uuid unique references public.trade_payments(id) on delete restrict,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id) on delete restrict,
  approved_at timestamptz,
  cancelled_by uuid references public.profiles(id) on delete restrict,
  cancelled_at timestamptz,
  cancellation_reason text check (cancellation_reason is null or length(cancellation_reason) between 3 and 500),
  updated_at timestamptz not null default now(),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null and trade_payment_id is not null)),
  check (status <> 'cancelled' or (cancelled_by is not null and cancelled_at is not null and cancellation_reason is not null))
);
create index if not exists promo_claims_program_idx on public.promo_claims(commercial_program_id, status);
create index if not exists promo_claims_customer_idx on public.promo_claims(customer_id);
create index if not exists promo_claims_created_by_idx on public.promo_claims(created_by);
create index if not exists promo_claims_approved_by_idx on public.promo_claims(approved_by);
create index if not exists promo_claims_cancelled_by_idx on public.promo_claims(cancelled_by);

create table if not exists public.promo_claim_lines (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.promo_claims(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity_pieces numeric(14, 3) not null check (quantity_pieces > 0),
  claimed_amount numeric(14, 2) not null check (claimed_amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (claim_id, product_id)
);
create index if not exists promo_claim_lines_product_idx on public.promo_claim_lines(product_id);

alter table public.promo_claims enable row level security;
alter table public.promo_claim_lines enable row level security;
revoke all on public.promo_claims, public.promo_claim_lines from public, anon, authenticated, service_role;
grant select on public.promo_claims, public.promo_claim_lines to authenticated;
drop policy if exists "promo claims visible" on public.promo_claims;
create policy "promo claims visible" on public.promo_claims for select to authenticated
  using ((select private.has_permission('trade_spend.view')) and private.can_access_counterparty_record('view', customer_id));
drop policy if exists "promo claim lines visible" on public.promo_claim_lines;
create policy "promo claim lines visible" on public.promo_claim_lines for select to authenticated
  using (exists (select 1 from public.promo_claims c where c.id = claim_id));

drop trigger if exists audit_promo_claims_changes on public.promo_claims;
create trigger audit_promo_claims_changes after insert or update on public.promo_claims
  for each row execute function private.write_access_audit();
drop trigger if exists audit_promo_claim_lines_changes on public.promo_claim_lines;
create trigger audit_promo_claim_lines_changes after insert or update on public.promo_claim_lines
  for each row execute function private.write_access_audit();

-- The promotion a claim or a result is about: an approved promotion the employee may see.
create or replace function private.require_promotion(p_program_id uuid) returns public.commercial_programs
language plpgsql stable security definer set search_path = '' as $$
declare p public.commercial_programs;
begin
  select * into p from public.commercial_programs where id = p_program_id;
  if not found or p.kind <> 'promotion' or p.status not in ('approved', 'ordered')
     or (p.customer_id is not null and not private.can_access_counterparty_record('view', p.customer_id)) then
    raise exception 'Утверждённое промо не найдено';
  end if;
  return p;
end $$;
revoke all on function private.require_promotion(uuid) from public, anon, authenticated, service_role;

create or replace function private.lock_draft_claim(p_claim_id uuid) returns public.promo_claims
language plpgsql security definer set search_path = '' as $$
declare c public.promo_claims;
begin
  select * into c from public.promo_claims where id = p_claim_id for update;
  if not found then raise exception 'Расшифровка не найдена'; end if;
  perform private.require_trade_customer(c.customer_id);
  if c.status <> 'draft' then raise exception 'Менять можно только черновик расшифровки'; end if;
  return c;
end $$;
revoke all on function private.lock_draft_claim(uuid) from public, anon, authenticated, service_role;

-- Claims -------------------------------------------------------------------------------------------------------------
create or replace function public.create_promo_claim(p_program_id uuid, p_customer_id uuid, p_document_number text, p_document_date date, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.commercial_programs; v_id uuid;
begin
  perform private.require_trade_spend('manage');
  p := private.require_promotion(p_program_id);
  perform private.require_trade_customer(p_customer_id);
  if p.customer_id is not null and p.customer_id <> p_customer_id then raise exception 'Промо проводится для другого клиента'; end if;
  insert into public.promo_claims(commercial_program_id, customer_id, document_number, document_date, note, created_by)
  values (p.id, p_customer_id, nullif(btrim(p_document_number), ''), p_document_date, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- A line of the chain's report: pieces sold in the promotion and the amount the chain asks for them. One line per
-- product; saving it again replaces it. Only products of the promotion with a discount.
create or replace function public.set_promo_claim_line(p_claim_id uuid, p_product_id uuid, p_quantity_pieces numeric, p_claimed_amount numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.promo_claims; v_id uuid;
begin
  perform private.require_trade_spend('manage');
  c := private.lock_draft_claim(p_claim_id);
  if not exists (select 1 from public.commercial_program_lines l
                  where l.commercial_program_id = c.commercial_program_id and l.product_id = p_product_id and coalesce(l.discount_pct, 0) > 0) then
    raise exception 'Этого товара нет в промо или у него не указана скидка';
  end if;
  if p_quantity_pieces is null or p_quantity_pieces <= 0 or round(p_quantity_pieces, 3) <> p_quantity_pieces then
    raise exception 'Количество — больше нуля, в штуках';
  end if;
  if p_claimed_amount is null or p_claimed_amount <= 0 or round(p_claimed_amount, 2) <> p_claimed_amount then
    raise exception 'Сумма — больше нуля, до копеек';
  end if;
  insert into public.promo_claim_lines(claim_id, product_id, quantity_pieces, claimed_amount)
  values (c.id, p_product_id, p_quantity_pieces, p_claimed_amount)
  on conflict (claim_id, product_id) do update set quantity_pieces = excluded.quantity_pieces, claimed_amount = excluded.claimed_amount, updated_at = now()
  returning id into v_id;
  update public.promo_claims set updated_at = now() where id = c.id;
  return v_id;
end $$;

create or replace function public.remove_promo_claim_line(p_line_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_claim uuid;
begin
  perform private.require_trade_spend('manage');
  select claim_id into v_claim from public.promo_claim_lines where id = p_line_id;
  if v_claim is null then raise exception 'Строка не найдена'; end if;
  perform private.lock_draft_claim(v_claim);
  delete from public.promo_claim_lines where id = p_line_id;
end $$;

-- What the report should come to, line by line: pieces × discount of the promotion line × our price per piece to the
-- chain (with VAT, as the chain is invoiced: the average of our shipments to it of that product in the promotion and the
-- 8 weeks before). And what we shipped it in that time: a chain cannot have sold more in the promotion than it got.
create or replace function private.promo_claim_check(p_claim_id uuid)
returns table(line_id uuid, product_id uuid, quantity_pieces numeric, claimed_amount numeric, discount_pct numeric,
              price_per_piece numeric, expected_amount numeric, shipped_pieces numeric)
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare c public.promo_claims; p public.commercial_programs;
begin
  select * into c from public.promo_claims where id = p_claim_id;
  select * into p from public.commercial_programs where id = c.commercial_program_id;
  return query
  with lines as (
    select x.product_id, x.kind, x.pieces, x.revenue_gross_kzt
      from private.profit_lines(p.starts_on - 56, p.ends_on) x
     where x.customer_id = c.customer_id and x.product_id in (select l.product_id from public.promo_claim_lines l where l.claim_id = c.id)
  )
  select l.id, l.product_id, l.quantity_pieces, l.claimed_amount, d.discount_pct, pr.price,
         round(l.quantity_pieces * d.discount_pct / 100 * pr.price, 2), coalesce(sh.pieces, 0)
    from public.promo_claim_lines l
    cross join lateral (select max(pl.discount_pct) as discount_pct from public.commercial_program_lines pl
                         where pl.commercial_program_id = c.commercial_program_id and pl.product_id = l.product_id) d
    left join lateral (select sum(y.revenue_gross_kzt) / nullif(sum(y.pieces), 0) as price from lines y
                        where y.product_id = l.product_id and y.kind = 'sale' and y.revenue_gross_kzt is not null) pr on true
    left join lateral (select sum(y.pieces) as pieces from lines y where y.product_id = l.product_id) sh on true
   where l.claim_id = c.id;
end $$;
revoke all on function private.promo_claim_check(uuid) from public, anon, authenticated, service_role;

-- The claims of a promotion with their check.
create or replace function public.promo_claims_of(p_program_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
begin
  perform private.require_trade_spend('view');
  perform private.require_promotion(p_program_id);
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'customer_id', c.customer_id,
      'customer', (select coalesce(x.short_name, x.legal_name) from public.counterparties x where x.id = c.customer_id),
      'document_number', c.document_number, 'document_date', c.document_date, 'note', c.note, 'status', c.status,
      'cancellation_reason', c.cancellation_reason,
      'payment_status', (select t.status from public.trade_payments t where t.id = c.trade_payment_id),
      'claimed', (select coalesce(sum(l.claimed_amount), 0)::text from public.promo_claim_lines l where l.claim_id = c.id),
      'lines', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', k.line_id, 'product_id', k.product_id,
          'product', (select pr.internal_sku || ' · ' || coalesce(pr.name->>'ru', '') from public.products pr where pr.id = k.product_id),
          'quantity_pieces', k.quantity_pieces::text, 'claimed_amount', k.claimed_amount::text, 'discount_pct', k.discount_pct::text,
          'price_per_piece', round(k.price_per_piece, 2)::text, 'expected_amount', k.expected_amount::text,
          'difference', case when k.expected_amount is not null then (k.claimed_amount - k.expected_amount)::text end,
          'shipped_pieces', k.shipped_pieces::text,
          'flags', to_jsonb(array_remove(array[
             case when k.price_per_piece is null then 'no_price' end,
             case when k.expected_amount is not null and k.claimed_amount > k.expected_amount + greatest(1, k.expected_amount * 0.01) then 'claimed_more' end,
             case when k.quantity_pieces > k.shipped_pieces then 'more_than_shipped' end], null)))
          order by k.product_id), '[]'::jsonb) from private.promo_claim_check(c.id) k))
      order by c.created_at desc), '[]'::jsonb)
    from public.promo_claims c
   where c.commercial_program_id = p_program_id and private.can_access_counterparty_record('view', c.customer_id));
end $$;

-- An approved report becomes the promo bonus of the promotion (approved, waiting for payment), for the amount the chain
-- asked: the check shows the differences; an approver who does not accept them cancels the report and enters the right one.
create or replace function public.approve_promo_claim(p_claim_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.promo_claims; p public.commercial_programs; v_total numeric; v_payment uuid;
begin
  perform private.require_trade_spend('approve');
  select * into c from public.promo_claims where id = p_claim_id for update;
  if not found then raise exception 'Расшифровка не найдена'; end if;
  perform private.require_trade_customer(c.customer_id);
  if c.status <> 'draft' then raise exception 'Утвердить можно только черновик расшифровки'; end if;
  p := private.require_promotion(c.commercial_program_id);
  select sum(claimed_amount) into v_total from public.promo_claim_lines where claim_id = c.id;
  if v_total is null then raise exception 'В расшифровке нет строк'; end if;
  insert into public.trade_payments(customer_id, kind, period_start, period_end, amount, currency_id, amount_includes_vat,
                                    commercial_program_id, document_number, document_date, note, status, created_by, approved_by, approved_at)
  values (c.customer_id, 'promo_bonus', p.starts_on, p.ends_on, v_total, (select id from public.currencies where code = 'KZT'), true,
          p.id, c.document_number, c.document_date, 'Расшифровка сети по промо «' || p.name || '»', 'approved', c.created_by, auth.uid(), now())
  returning id into v_payment;
  update public.promo_claims set status = 'approved', approved_by = auth.uid(), approved_at = now(), trade_payment_id = v_payment, updated_at = now()
   where id = c.id;
  return v_payment;
end $$;

-- A draft is cancelled by those who keep reports; an approved one by an approver, with its promo bonus, unless paid.
create or replace function public.cancel_promo_claim(p_claim_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.promo_claims; v_reason text := btrim(p_reason); v_paid text;
begin
  select * into c from public.promo_claims where id = p_claim_id for update;
  if not found then raise exception 'Расшифровка не найдена'; end if;
  perform private.require_trade_spend(case when c.status = 'approved' then 'approve' else 'manage' end);
  perform private.require_trade_customer(c.customer_id);
  if c.status = 'cancelled' then raise exception 'Расшифровка уже отменена'; end if;
  if coalesce(length(v_reason), 0) not between 3 and 500 then raise exception 'Укажите причину отмены'; end if;
  if c.trade_payment_id is not null then
    select status into v_paid from public.trade_payments where id = c.trade_payment_id for update;
    if v_paid = 'paid' then raise exception 'Бонус по расшифровке уже оплачен: отменить нельзя'; end if;
    update public.trade_payments set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(),
           -- The payment's reason has the same 500-character limit as the report's own.
           cancellation_reason = left('Отменена расшифровка: ' || v_reason, 500), updated_at = now()
     where id = c.trade_payment_id and status <> 'cancelled';
  end if;
  update public.promo_claims set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancellation_reason = v_reason, updated_at = now()
   where id = c.id;
end $$;

-- The promo bonus of an approved report is cancelled only with the report (cancel_promo_claim): cancelled on its own
-- on the tab of payments, it would leave the report approved with no bonus. Otherwise as in 202612051000.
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
  if exists (select 1 from public.promo_claims c where c.trade_payment_id = t.id and c.status = 'approved') then
    raise exception 'Это акционный бонус по расшифровке сети: отмените саму расшифровку на вкладке «Итоги промо»';
  end if;
  if coalesce(length(v_reason), 0) not between 3 and 500 then raise exception 'Укажите причину отмены'; end if;
  update public.trade_payments
     set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancellation_reason = v_reason, updated_at = now()
   where id = t.id;
end $$;

-- Results ------------------------------------------------------------------------------------------------------------
-- Each approved promotion that meets the dates, by product: our shipments (minus returns) to its chain, or to every
-- customer for a promotion of all, during it against the average of the 8 weeks before; the planned extra pieces of the
-- promotion; revenue and gross profit of the promotion; the extra profit = extra pieces × gross profit per piece of the
-- promotion; its costs = approved and paid promo bonuses and marketing payments of the promotion, without VAT.
create or replace function public.promo_results(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare v_profit boolean; v_from date; v_to date;
begin
  perform private.require_trade_spend('view');
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3660 then raise exception 'Укажите период до 10 лет'; end if;
  v_profit := (select private.has_permission('reports.view')) and (select private.has_permission('prices.purchase.view'));
  select min(p.starts_on) - 56, max(p.ends_on) into v_from, v_to
    from public.commercial_programs p
   where p.kind = 'promotion' and p.status in ('approved', 'ordered') and p.starts_on <= p_to and p.ends_on >= p_from;
  return (
    with programs as (
      select p.* from public.commercial_programs p
       where p.kind = 'promotion' and p.status in ('approved', 'ordered') and p.starts_on <= p_to and p.ends_on >= p_from
         and (p.customer_id is null or private.can_access_counterparty_record('view', p.customer_id))
    ), lines as (
      select x.* from private.profit_lines(coalesce(v_from, p_from), coalesce(v_to, p_from)) x
       where v_from is not null and x.product_id in (select l.product_id from public.commercial_program_lines l where l.commercial_program_id in (select id from programs))
    ), products as (
      select p.id as program_id, l.product_id, max(l.discount_pct) as discount_pct,
             sum(l.promo_uplift_quantity * coalesce(private.uom_pieces(l.product_id, l.uom), 0)) as planned_uplift,
             p.starts_on, p.ends_on, p.customer_id, (p.ends_on - p.starts_on + 1) as days
        from programs p join public.commercial_program_lines l on l.commercial_program_id = p.id
       group by p.id, l.product_id, p.starts_on, p.ends_on, p.customer_id
    ), figures as (
      select pr.*,
             coalesce(sum(x.pieces) filter (where x.line_date between pr.starts_on - 56 and pr.starts_on - 1), 0) as base_pieces,
             coalesce(sum(x.pieces) filter (where x.line_date between pr.starts_on and pr.ends_on), 0) as promo_pieces,
             coalesce(sum(x.revenue_net_kzt) filter (where x.line_date between pr.starts_on and pr.ends_on), 0) as revenue_net,
             coalesce(sum(x.revenue_net_kzt) filter (where x.line_date between pr.starts_on and pr.ends_on and x.status = 'approved'), 0) as complete_revenue,
             coalesce(sum(x.cost_kzt) filter (where x.line_date between pr.starts_on and pr.ends_on and x.status = 'approved'), 0) as cost,
             coalesce(sum(x.pieces) filter (where x.line_date between pr.starts_on and pr.ends_on and x.status = 'approved'), 0) as complete_pieces
        from products pr
        left join lines x on x.product_id = pr.product_id and (pr.customer_id is null or x.customer_id = pr.customer_id)
       group by pr.program_id, pr.product_id, pr.discount_pct, pr.planned_uplift, pr.starts_on, pr.ends_on, pr.customer_id, pr.days
    ), measured as (
      select f.*, round(f.base_pieces / 56.0 * f.days, 3) as usual_pieces,
             f.promo_pieces - round(f.base_pieces / 56.0 * f.days, 3) as extra_pieces,
             f.complete_revenue - f.cost as profit,
             case when f.complete_pieces <> 0 then (f.complete_revenue - f.cost) / f.complete_pieces end as profit_per_piece
        from figures f
    ), costs as (
      select t.commercial_program_id as program_id,
             round(coalesce(sum(private.trade_payment_net_kzt(t.id)) filter (where t.kind = 'promo_bonus'), 0), 2) as promo_bonus,
             round(coalesce(sum(private.trade_payment_net_kzt(t.id)) filter (where t.kind = 'marketing_payment'), 0), 2) as marketing,
             count(*) filter (where private.trade_payment_net_kzt(t.id) is null) as no_rate
        from public.trade_payments t
       where t.commercial_program_id in (select id from programs) and t.status in ('approved', 'paid')
       group by t.commercial_program_id
    ), claims as (
      select c.commercial_program_id as program_id, count(*) filter (where c.status = 'draft') as drafts,
             count(*) filter (where c.status = 'approved') as approved
        from public.promo_claims c where c.commercial_program_id in (select id from programs) and c.status <> 'cancelled'
       group by c.commercial_program_id
    ), per_program as (
      select p.id, p.name, p.version, p.customer_id, p.starts_on, p.ends_on, p.status,
             coalesce(co.promo_bonus, 0) as promo_bonus, coalesce(co.marketing, 0) as marketing, coalesce(co.no_rate, 0) as no_rate,
             coalesce(cl.drafts, 0) as claim_drafts, coalesce(cl.approved, 0) as claims_approved,
             (select coalesce(sum(m.planned_uplift), 0) from measured m where m.program_id = p.id) as planned_uplift,
             (select coalesce(sum(m.extra_pieces), 0) from measured m where m.program_id = p.id) as extra_pieces,
             (select coalesce(sum(m.promo_pieces), 0) from measured m where m.program_id = p.id) as promo_pieces,
             (select coalesce(sum(m.usual_pieces), 0) from measured m where m.program_id = p.id) as usual_pieces,
             (select coalesce(sum(m.revenue_net), 0) from measured m where m.program_id = p.id) as revenue_net,
             (select coalesce(sum(m.profit), 0) from measured m where m.program_id = p.id) as profit,
             (select round(coalesce(sum(m.extra_pieces * m.profit_per_piece), 0), 2) from measured m where m.program_id = p.id) as extra_profit,
             (select bool_or(m.profit_per_piece is null and m.promo_pieces <> 0) from measured m where m.program_id = p.id) as incomplete
        from programs p left join costs co on co.program_id = p.id left join claims cl on cl.program_id = p.id
    )
    select jsonb_build_object('from', p_from, 'to', p_to, 'currency', 'KZT', 'profit_visible', v_profit,
      'rows', coalesce(jsonb_agg(jsonb_build_object(
          'program_id', r.id, 'name', r.name, 'version', r.version, 'customer_id', r.customer_id,
          'customer', (select coalesce(c.short_name, c.legal_name) from public.counterparties c where c.id = r.customer_id),
          'starts_on', r.starts_on, 'ends_on', r.ends_on, 'finished', r.ends_on < private.business_today(),
          'planned_uplift', r.planned_uplift::text, 'usual_pieces', r.usual_pieces::text, 'promo_pieces', r.promo_pieces::text,
          'extra_pieces', r.extra_pieces::text, 'revenue_net', r.revenue_net::text,
          'promo_bonus', r.promo_bonus::text, 'marketing_payment', r.marketing::text, 'costs', (r.promo_bonus + r.marketing)::text,
          'payments_without_rate', r.no_rate, 'claim_drafts', r.claim_drafts, 'claims_approved', r.claims_approved,
          'profit', case when v_profit then r.profit::text end,
          'extra_profit', case when v_profit then r.extra_profit::text end,
          'result', case when v_profit then (r.extra_profit - r.promo_bonus - r.marketing)::text end,
          'roi_pct', case when v_profit and r.promo_bonus + r.marketing > 0
                          then round((r.extra_profit - r.promo_bonus - r.marketing) / (r.promo_bonus + r.marketing) * 100, 2) end,
          'incomplete', coalesce(r.incomplete, false),
          'products', (select coalesce(jsonb_agg(jsonb_build_object(
              'product_id', m.product_id,
              'product', (select pr.internal_sku || ' · ' || coalesce(pr.name->>'ru', '') from public.products pr where pr.id = m.product_id),
              'discount_pct', m.discount_pct::text, 'planned_uplift', m.planned_uplift::text,
              'base_pieces', m.base_pieces::text, 'usual_pieces', m.usual_pieces::text, 'promo_pieces', m.promo_pieces::text,
              'extra_pieces', m.extra_pieces::text, 'revenue_net', m.revenue_net::text,
              'profit', case when v_profit then m.profit::text end,
              'profit_per_piece', case when v_profit then round(m.profit_per_piece, 2)::text end,
              'extra_profit', case when v_profit then round(m.extra_pieces * m.profit_per_piece, 2)::text end)
              order by m.product_id), '[]'::jsonb) from measured m where m.program_id = r.id))
          order by r.starts_on desc, r.name), '[]'::jsonb))
      from per_program r);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_promo_claim(uuid,uuid,text,date,text)', 'public.set_promo_claim_line(uuid,uuid,numeric,numeric)',
    'public.remove_promo_claim_line(uuid)', 'public.promo_claims_of(uuid)', 'public.approve_promo_claim(uuid)',
    'public.cancel_promo_claim(uuid,text)', 'public.promo_results(date,date)', 'public.cancel_trade_payment(uuid,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
