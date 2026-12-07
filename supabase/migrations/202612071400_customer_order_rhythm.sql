-- Customers who stopped ordering (2026-12-07): the usual interval between the orders of every customer against the
-- days since the last one; a list for the employees who work with customers and a tile of the executive dashboard.
-- Defaults accepted by the owner damirator1-afk on 07.12.2026 («Давай 1 и 2»), see docs/customer-order-rhythm.md:
--   * an order is a customer order that went beyond a draft (reserved, confirmed or shipped), on its order date;
--     several orders of one day (orders per store of a chain) are one order day;
--   * the usual interval is the median of the intervals between the last 13 order days (up to 12 intervals); it is
--     known from 3 order days, with fewer the customer is «мало заказов» and never flagged;
--   * «задерживается» — more than 1.5 usual intervals and at least 7 days more than usual since the last order;
--     «перестал заказывать» — more than 3 usual intervals and at least 30 days more than usual;
--   * a draft order of the last 30 days, newer than the last order, means the customer is ordering now: not flagged;
--   * archived customers are not shown;
--   * what the customer usually orders in a month: the average order day of the last 13, in tenge at the official
--     rate of the order date, × 30.44 / the usual interval; without a price or a rate it is not estimated.
-- Access: sales.view and customers.view (the employees who see orders and customers); the tile also needs the right
-- of the dashboard. The employee of the list is the author of the last order («мои клиенты»).
begin;

create or replace function public.customer_order_rhythm()
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_today date := private.business_today();
  v_kzt uuid := (select id from public.currencies where code = 'KZT');
  v_result jsonb;
begin
  if not (select private.has_permission('sales.view')) or not (select private.has_permission('customers.view')) then
    raise exception 'Нет доступа к ритму заказов клиентов' using errcode = '42501';
  end if;

  with orders as (
    -- An order counts from «зарезервирован»: a draft is not an order yet, a cancelled one is not one at all.
    select s.id, s.customer_id, s.sale_date, s.currency_id, s.created_by, s.created_at,
           sum(i.quantity * i.unit_price) as amount, bool_or(i.unit_price is null) or count(i.id) = 0 as no_price
      from public.sales s
      join public.counterparties c on c.id = s.customer_id and c.status <> 'archived'
      left join public.sale_items i on i.sale_id = s.id
     where s.status in ('reserved', 'confirmed', 'shipped') and s.sale_date <= v_today
     group by s.id
  ), rates as (
    select q.cur, q.d, r.rate
      from (select distinct o.currency_id as cur, o.sale_date as d from orders o where o.currency_id is not null) q
      cross join lateral private.official_conversion(q.cur, v_kzt, q.d) r
  ), days as (
    -- Several orders of one day (orders per store of a chain, 202611220500) are one order day.
    select o.customer_id, o.sale_date as d,
           sum(o.amount * r.rate) as amount_kzt,
           bool_or(o.no_price or o.currency_id is null or r.rate is null) as incomplete,
           (array_agg(o.created_by order by o.created_at desc, o.id desc))[1] as created_by
      from orders o left join rates r on r.cur = o.currency_id and r.d = o.sale_date
     group by o.customer_id, o.sale_date
  ), numbered as (
    select x.*, row_number() over (partition by x.customer_id order by x.d desc) as n,
           x.d - lead(x.d) over (partition by x.customer_id order by x.d desc) as gap
      from days x
  ), rhythm as (
    -- The last 13 order days give up to 12 intervals; the usual interval is their median.
    select r.customer_id, count(*) as order_days, min(r.d) as first_order, max(r.d) as last_order,
           round((percentile_cont(0.5) within group (order by r.gap) filter (where r.n <= 12 and r.gap is not null))::numeric, 1) as usual_days,
           round(avg(r.amount_kzt) filter (where r.n <= 13), 2) as avg_order_kzt,
           coalesce(bool_or(r.incomplete) filter (where r.n <= 13), false) as incomplete,
           (array_agg(r.created_by) filter (where r.n = 1))[1] as manager_id
      from numbered r group by r.customer_id
  ), drafts as (
    select s.customer_id, max((s.created_at at time zone 'Asia/Almaty')::date) as draft_on
      from public.sales s
     where s.status = 'draft' and s.created_at >= now() - interval '30 days'
     group by s.customer_id
  ), customer_rows as (
    select r.*, v_today - r.last_order as days_since, d.draft_on,
           coalesce(nullif(btrim(c.short_name), ''), c.legal_name) as customer, p.full_name as manager,
           case when r.order_days < 3 then 'few_orders'
                when d.draft_on > r.last_order then 'draft'
                when v_today - r.last_order > r.usual_days * 3 and v_today - r.last_order - r.usual_days >= 30 then 'stopped'
                when v_today - r.last_order > r.usual_days * 1.5 and v_today - r.last_order - r.usual_days >= 7 then 'late'
                else 'ok' end as state,
           case when r.order_days >= 3 and r.usual_days > 0 and not r.incomplete
                then round(r.avg_order_kzt * 30.44 / r.usual_days, 2) end as month_kzt
      from rhythm r
      join public.counterparties c on c.id = r.customer_id
      left join drafts d on d.customer_id = r.customer_id
      left join public.profiles p on p.id = r.manager_id
  )
  select jsonb_build_object(
    'date', v_today, 'currency', 'KZT',
    'rules', jsonb_build_object('late', 1.5, 'late_days', 7, 'stopped', 3, 'stopped_days', 30, 'window', 13, 'min_orders', 3, 'draft_days', 30),
    'totals', jsonb_build_object(
      'customers', count(*), 'stopped', count(*) filter (where x.state = 'stopped'), 'late', count(*) filter (where x.state = 'late'),
      'ok', count(*) filter (where x.state = 'ok'), 'draft', count(*) filter (where x.state = 'draft'),
      'few_orders', count(*) filter (where x.state = 'few_orders'),
      'at_risk_month_kzt', coalesce(sum(x.month_kzt) filter (where x.state in ('stopped', 'late')), 0)::text,
      'at_risk_incomplete', count(*) filter (where x.state in ('stopped', 'late') and x.month_kzt is null)),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'customer_id', x.customer_id, 'customer', x.customer, 'state', x.state,
      'order_days', x.order_days, 'first_order', x.first_order, 'last_order', x.last_order, 'days_since', x.days_since,
      'usual_days', x.usual_days::text,
      'expected_on', case when x.usual_days is not null then x.last_order + ceil(x.usual_days)::integer end,
      'times_usual', case when x.usual_days > 0 then round(x.days_since / x.usual_days, 1)::text end,
      'avg_order_kzt', x.avg_order_kzt::text, 'month_kzt', x.month_kzt::text, 'incomplete', x.incomplete,
      'draft_on', x.draft_on, 'manager_id', x.manager_id, 'manager', x.manager)
      order by case x.state when 'stopped' then 0 when 'late' then 1 when 'draft' then 2 when 'ok' then 3 else 4 end,
               x.month_kzt desc nulls last, x.days_since desc, x.customer), '[]'::jsonb))
    into v_result
    from customer_rows x;
  return v_result;
end $$;
revoke all on function public.customer_order_rhythm() from public, anon, authenticated, service_role;
grant execute on function public.customer_order_rhythm() to authenticated;

-- The dashboard of 202611280400 with the tile «Клиенты перестали заказывать» after the debts of customers; the other
-- tiles are unchanged.
-- One tile for the current employee; null when the employee has no rights to its data. p_month: any day of the month
-- (null: this month).
create or replace function public.executive_dashboard_tile(p_tile text, p_month date default null)
returns jsonb
language plpgsql stable security invoker set search_path = '' set jit = off as $$
declare
  v_today date := (now() at time zone 'Asia/Almaty')::date;
  v_month date := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Almaty')::date))::date;
  v_month_end date;
  v_prev date;
  v_prev_end date;
  v jsonb;
  w jsonb;
  x jsonb;
  v_result jsonb;
begin
  if not (select private.has_permission('dashboard.executive.view')) then
    raise exception 'Нет доступа к дашборду руководителя' using errcode = '42501';
  end if;
  if p_tile is null or p_tile not in ('revenue', 'receivables', 'customers', 'payables', 'cash', 'shelf_life', 'shipments', 'decisions') then
    raise exception 'Неизвестная плитка дашборда';
  end if;
  if v_month > v_today or v_month < v_today - 3660 then
    raise exception 'Выберите месяц не позже текущего';
  end if;
  v_month_end := (v_month + interval '1 month')::date - 1;
  v_prev := (v_month - interval '1 month')::date;
  v_prev_end := v_month - 1;

  -- No rights to the data: no tile.
  if (p_tile = 'revenue' and not ((select private.has_permission('reports.view')) and (select private.has_permission('prices.purchase.view'))))
     or (p_tile = 'receivables' and not (select private.has_permission('receivables.view')))
     or (p_tile in ('payables', 'cash') and not (select private.has_permission('finance.view')))
     or (p_tile = 'shelf_life' and not ((select private.has_permission('reports.view')) and (select private.has_permission('inventory.view'))))
     or (p_tile = 'shipments' and not ((select private.has_permission('reports.view')) and (select private.has_permission('shipments.view'))))
     or (p_tile = 'customers' and not ((select private.has_permission('sales.view')) and (select private.has_permission('customers.view')))) then
    return null;
  end if;

  begin
    if p_tile = 'revenue' then
      -- The totals of the profitability report; margin and share by its own formulas (profit / revenue with full data).
      v := public.profitability_report('customer', v_month, v_month_end) -> 'totals';
      w := public.profitability_report('customer', v_prev, v_prev_end) -> 'totals';
      v_result := jsonb_build_object(
        'revenue_net', v ->> 'revenue_net', 'profit', v ->> 'profit', 'complete_revenue', v ->> 'complete_revenue',
        'margin_pct', case when (v ->> 'complete_revenue')::numeric <> 0
                           then round((v ->> 'profit')::numeric / (v ->> 'complete_revenue')::numeric * 100, 2)::text end,
        'complete_share_pct', case when (v ->> 'revenue_net')::numeric <> 0
                                   then round((v ->> 'complete_revenue')::numeric / (v ->> 'revenue_net')::numeric * 100, 2)::text end,
        'lines', (v ->> 'lines')::integer, 'incomplete_lines', (v ->> 'incomplete_lines')::integer,
        'previous', jsonb_build_object(
          'revenue_net', w ->> 'revenue_net', 'profit', w ->> 'profit',
          'margin_pct', case when (w ->> 'complete_revenue')::numeric <> 0
                             then round((w ->> 'profit')::numeric / (w ->> 'complete_revenue')::numeric * 100, 2)::text end),
        'incomplete', (v ->> 'incomplete_lines')::integer > 0,
        'link', format('/analytics/profitability?group=customer&from=%s&to=%s', v_month, v_month_end));

    elsif p_tile = 'receivables' then
      -- Overdue customer debts of the receivables register, per currency, and the five largest debtors (by the tenge
      -- estimate).
      v := public.customer_receivables();
      with a as (
        select c ->> 'customer_id' as customer_id, c ->> 'customer' as customer, g ->> 'currency' as currency,
               (g ->> 'overdue')::numeric as overdue, (g ->> 'max_days_overdue')::integer as days
          from jsonb_array_elements(v) c
          cross join jsonb_array_elements(c -> 'aging') g
         where (g ->> 'overdue')::numeric > 0
      ), r as (
        select a.currency, public.dashboard_rate_kzt((select id from public.currencies where code = a.currency)) as rate
          from (select distinct currency from a) a
      ), t as (
        select a.customer_id, a.customer, sum(a.overdue * r.rate) as kzt, max(a.days) as days,
               jsonb_agg(jsonb_build_object('currency', a.currency, 'overdue', a.overdue::text) order by a.currency) as amounts
          from a join r on r.currency = a.currency
         group by a.customer_id, a.customer
      )
      select jsonb_build_object(
        'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', s.currency, 'overdue', s.overdue::text,
                                                                     'kzt', case when r.rate is not null then round(s.overdue * r.rate, 2)::text end)
                                                  order by case when s.currency = 'KZT' then 0 else 1 end, s.currency)
                                  from (select currency, sum(overdue) as overdue from a group by currency) s
                                  join r on r.currency = s.currency), '[]'::jsonb),
        'overdue_kzt', (select round(sum(a.overdue * r.rate), 2)::text from a join r on r.currency = a.currency),
        'customers', (select count(distinct customer_id) from a),
        'top', coalesce((select jsonb_agg(jsonb_build_object('customer_id', x.customer_id, 'customer', x.customer, 'kzt', round(x.kzt, 2)::text,
                                                             'days', x.days, 'amounts', x.amounts) order by x.kzt desc nulls last, x.customer)
                           from (select * from t order by t.kzt desc nulls last, t.customer limit 5) x), '[]'::jsonb),
        'incomplete', exists (select 1 from r where r.rate is null),
        'link', '/finance/receivables')
        into v_result;

    elsif p_tile = 'payables' then
      -- Overdue of the payables register; due in the next 14 days by the payment calendar (planned date, else due date),
      -- its payments side only.
      v := public.payables_summary();
      w := public.cash_payables_due(14);
      with o as (
        select s ->> 'currency' as currency, sum((s ->> 'overdue_amount')::numeric) as overdue, sum((s ->> 'rest')::numeric) as rest
          from jsonb_array_elements(v) s group by 1
      ), d as (
        select c ->> 'currency' as currency, (c ->> 'amount')::numeric as due from jsonb_array_elements(w -> 'currencies') c
      ), k as (
        select coalesce(o.currency, d.currency) as currency, coalesce(o.overdue, 0) as overdue, coalesce(d.due, 0) as due, coalesce(o.rest, 0) as rest
          from o full join d on d.currency = o.currency
      ), r as (
        select k.*, public.dashboard_rate_kzt((select id from public.currencies where code = k.currency)) as rate
          from k where k.overdue <> 0 or k.due <> 0 or k.rest <> 0
      )
      select jsonb_build_object(
        'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', r.currency, 'overdue', r.overdue::text, 'due_14', r.due::text,
                                                                     'rest', r.rest::text,
                                                                     'overdue_kzt', case when r.rate is not null then round(r.overdue * r.rate, 2)::text end,
                                                                     'due_14_kzt', case when r.rate is not null then round(r.due * r.rate, 2)::text end)
                                                  order by case when r.currency = 'KZT' then 0 else 1 end, r.currency)
                                  from r), '[]'::jsonb),
        'overdue_kzt', (select round(sum(r.overdue * r.rate), 2)::text from r),
        'due_14_kzt', (select round(sum(r.due * r.rate), 2)::text from r),
        'goods', (w ->> 'goods')::boolean,
        'incomplete', not (w ->> 'goods')::boolean or exists (select 1 from r where r.rate is null),
        'link', '/finance/payables')
        into v_result;

    elsif p_tile = 'cash' then
      -- The nearest cash gap of the payment calendar (13 weeks), per currency.
      w := public.cash_calendar('week', 13);
      select jsonb_build_object(
        'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', c ->> 'currency', 'first_gap', c ->> 'first_gap',
                                                                     'first_gap_with_plan', c ->> 'first_gap_with_plan',
                                                                     'opening', c -> 'opening' ->> 'amount',
                                                                     'balance_known', c -> 'opening' ->> 'amount' is not null)
                                                  order by ord)
                                  from jsonb_array_elements(w -> 'currencies') with ordinality e(c, ord)), '[]'::jsonb),
        'nearest', (select jsonb_build_object('currency', c ->> 'currency', 'date', c ->> 'first_gap',
                                              'week', date_trunc('week', (c ->> 'first_gap')::date)::date)
                      from jsonb_array_elements(w -> 'currencies') c
                     where c ->> 'first_gap' is not null
                     order by (c ->> 'first_gap')::date, c ->> 'currency' limit 1),
        'receivables', (w ->> 'receivables')::boolean, 'goods', (w ->> 'goods')::boolean,
        'incomplete', not (w ->> 'receivables')::boolean or not (w ->> 'goods')::boolean
                      or exists (select 1 from jsonb_array_elements(w -> 'currencies') c where c -> 'opening' ->> 'amount' is null),
        'link', '/finance/cash')
        into v_result;

    elsif p_tile = 'shelf_life' then
      -- Stock at risk by shelf life (at cost) and the losses of the month against the previous one.
      v := public.loss_risk('bucket') -> 'buckets';
      w := public.loss_report('reason', v_month, v_month_end) -> 'totals';
      x := public.loss_report('reason', v_prev, v_prev_end) -> 'totals';
      v_result := jsonb_build_object(
        'risk', jsonb_build_object(
          'expired_kzt', v -> 'expired' ->> 'cost_kzt', 'critical_kzt', v -> 'critical' ->> 'cost_kzt', 'warning_kzt', v -> 'warning' ->> 'cost_kzt',
          'expired_pieces', coalesce(v -> 'expired' ->> 'pieces', '0'), 'critical_pieces', coalesce(v -> 'critical' ->> 'pieces', '0'),
          'warning_pieces', coalesce(v -> 'warning' ->> 'pieces', '0'),
          -- Expired and up to 30 days: the headline of the tile.
          'urgent_kzt', case when (select private.has_permission('prices.purchase.view'))
                             then (coalesce((v -> 'expired' ->> 'cost_kzt')::numeric, 0) + coalesce((v -> 'critical' ->> 'cost_kzt')::numeric, 0))::text end,
          'urgent_pieces', (coalesce((v -> 'expired' ->> 'pieces')::numeric, 0) + coalesce((v -> 'critical' ->> 'pieces')::numeric, 0))::text,
          'incomplete', coalesce((v -> 'expired' ->> 'incomplete')::integer, 0) + coalesce((v -> 'critical' ->> 'incomplete')::integer, 0)
                        + coalesce((v -> 'warning' ->> 'incomplete')::integer, 0)),
        'losses', jsonb_build_object('cost_kzt', w ->> 'cost_kzt', 'pieces', w ->> 'pieces', 'lines', (w ->> 'lines')::integer,
                                     'incomplete_lines', (w ->> 'incomplete_lines')::integer),
        'previous', jsonb_build_object('cost_kzt', x ->> 'cost_kzt', 'pieces', x ->> 'pieces'),
        'amounts', (select private.has_permission('prices.purchase.view')),
        'incomplete', (w ->> 'incomplete_lines')::integer > 0
                      or coalesce((v -> 'expired' ->> 'incomplete')::integer, 0) + coalesce((v -> 'critical' ->> 'incomplete')::integer, 0)
                         + coalesce((v -> 'warning' ->> 'incomplete')::integer, 0) > 0,
        'link', format('/analytics/losses?from=%s&to=%s', v_month, v_month_end));

    elsif p_tile = 'shipments' then
      -- Operational analytics (shipments, late stages) and the vehicles on the road of open shipments.
      v := public.operational_summary();
      v_result := jsonb_build_object(
        'active', (v -> 'shipments' ->> 'active')::integer, 'late', (v -> 'shipments' ->> 'late')::integer,
        'in_transit', coalesce((v -> 'shipments' -> 'by_status' ->> 'in_transit')::integer, 0)
                      + coalesce((v -> 'shipments' -> 'by_status' ->> 'customs')::integer, 0),
        'vehicles_on_road', (select count(*) from public.shipment_transports t join public.shipments s on s.id = t.shipment_id
                              where t.status in ('in_transit', 'at_customs') and s.status not in ('closed', 'cancelled')),
        'stages_late', (v -> 'stages' ->> 'late')::integer, 'stages_blocked', (v -> 'stages' ->> 'blocked')::integer,
        'incomplete', false,
        'link', '/analytics');

    elsif p_tile = 'customers' then
      -- Customers who order later than usual (customer_order_rhythm, 202612071400): how many are late or stopped, what
      -- they usually order in a month, the five who usually order the most.
      v := public.customer_order_rhythm();
      select jsonb_build_object(
        'stopped', (v -> 'totals' ->> 'stopped')::integer, 'late', (v -> 'totals' ->> 'late')::integer,
        'month_kzt', v -> 'totals' ->> 'at_risk_month_kzt',
        'top', coalesce((select jsonb_agg(jsonb_build_object('customer_id', x.r ->> 'customer_id', 'customer', x.r ->> 'customer',
                                                             'state', x.r ->> 'state', 'days_since', (x.r ->> 'days_since')::integer,
                                                             'usual_days', x.r ->> 'usual_days', 'month_kzt', x.r ->> 'month_kzt')
                                          order by (x.r ->> 'month_kzt')::numeric desc nulls last, x.r ->> 'customer')
                           from (select r from jsonb_array_elements(v -> 'rows') r
                                  where r ->> 'state' in ('stopped', 'late')
                                  order by (r ->> 'month_kzt')::numeric desc nulls last, r ->> 'customer' limit 5) x), '[]'::jsonb),
        'incomplete', (v -> 'totals' ->> 'at_risk_incomplete')::integer > 0,
        'link', '/sales/lapsed-customers')
        into v_result;

    else
      -- What waits for a decision of this employee: unread approvals, price reviews and blocked orders, overdue tasks,
      -- open orders with a line without a price (with access to orders).
      v_result := jsonb_build_object(
        'approvals', (select count(*) from public.notifications n where n.recipient_user_id = auth.uid() and not n.is_read and n.type = 'approval_request'),
        'price_reviews', (select count(*) from public.notifications n where n.recipient_user_id = auth.uid() and not n.is_read and n.type = 'price_review'),
        'blocked_orders', (select count(*) from public.notifications n where n.recipient_user_id = auth.uid() and not n.is_read and n.type = 'order_blocked'),
        'tasks_overdue', case when (select private.has_permission('tasks.view')) then
                            (select count(*) from public.tasks t where t.status not in ('done', 'cancelled') and t.due_at < now()) end,
        'unpriced_orders', case when (select private.has_permission('sales.view')) then
                              (select count(distinct s.id) from public.sales s join public.sale_items i on i.sale_id = s.id
                                where s.status in ('draft', 'reserved', 'confirmed') and i.unit_price is null) end,
        'incomplete', false,
        'link', '/notifications');
      v_result := v_result || jsonb_build_object('total', (v_result ->> 'approvals')::integer + (v_result ->> 'price_reviews')::integer
                                                          + (v_result ->> 'blocked_orders')::integer + coalesce((v_result ->> 'tasks_overdue')::integer, 0)
                                                          + coalesce((v_result ->> 'unpriced_orders')::integer, 0));
    end if;
  exception
    when others then
      return jsonb_build_object('tile', p_tile, 'status', 'error', 'month', v_month);
  end;
  return v_result || jsonb_build_object('tile', p_tile, 'status', 'ok', 'month', v_month, 'previous_month', v_prev);
end $$;
revoke all on function public.executive_dashboard_tile(text, date) from public, anon, authenticated, service_role;
grant execute on function public.executive_dashboard_tile(text, date) to authenticated;

-- All tiles of the employee in one answer (the assistant, an export): the same tile function, tiles without rights left out.
create or replace function public.executive_dashboard(p_month date default null)
returns jsonb
language plpgsql stable security invoker set search_path = '' set jit = off as $$
declare
  v_tiles jsonb := '[]'::jsonb;
  v_tile jsonb;
  k text;
begin
  if not (select private.has_permission('dashboard.executive.view')) then
    raise exception 'Нет доступа к дашборду руководителя' using errcode = '42501';
  end if;
  foreach k in array array['revenue', 'receivables', 'customers', 'payables', 'cash', 'shelf_life', 'shipments', 'decisions'] loop
    v_tile := public.executive_dashboard_tile(k, p_month);
    if v_tile is not null then
      v_tiles := v_tiles || jsonb_build_array(v_tile);
    end if;
  end loop;
  return jsonb_build_object('month', date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Almaty')::date))::date, 'tiles', v_tiles);
end $$;
revoke all on function public.executive_dashboard(date) from public, anon, authenticated, service_role;
grant execute on function public.executive_dashboard(date) to authenticated;

commit;
