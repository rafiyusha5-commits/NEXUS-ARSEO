-- Payments out of a bank statement for goods are seen only with purchase prices (audit 10.12.2026, К2).
-- 202612071100 let anyone with finance.view read every line of public.bank_outgoing_lines. Its review and decisions hid
-- goods expenses and goods payments without prices.purchase.view, but the table itself showed the amount and purpose
-- of a payment for goods: a personal deny of purchase prices did not hide it. Now, without prices.purchase.view:
--   * a line paid as goods (an advance for goods, or a payment applied to a goods_cost expense) is not seen, as the
--     expense and the payment themselves are not;
--   * a line not decided yet whose recipient is a goods supplier (a counterparty with the role manufacturer or
--     supplier, found by its BIN as in the review) is not seen either: it is most likely a payment for goods, and such
--     an employee cannot pay goods anyway;
--   * any other line is seen as before: taxes, salaries, carriers, own accounts, recipients not in the directory.
-- The same rule applies to the review, to every decision on a line and to undoing a mark: a line that is not seen is
-- «not found». The rule is one function, used by the table policy and by the functions.
begin;

create or replace function private.bank_outgoing_line_visible(p_payment_id uuid, p_recipient_bin text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('prices.purchase.view'))
      or case
           when p_payment_id is not null then not exists (
             select 1 from public.payments p
              where p.id = p_payment_id
                and (p.advance_for = 'goods' or exists (select 1 from public.payment_applications a join public.expenses e on e.id = a.expense_id
                                                         where a.payment_id = p.id and e.expense_type = 'goods_cost')))
           else not exists (
             select 1 from public.counterparties c
              where c.id = private.bank_line_payee(p_recipient_bin) and c.roles && array['manufacturer', 'supplier'])
         end
$$;
revoke all on function private.bank_outgoing_line_visible(uuid, text) from public, anon, authenticated, service_role;
-- The table policy runs with the employee's rights and calls it.
grant execute on function private.bank_outgoing_line_visible(uuid, text) to authenticated;

-- Purchase prices are checked once per query first: with them no line needs the function.
drop policy if exists "bank outgoing visible" on public.bank_outgoing_lines;
create policy "bank outgoing visible" on public.bank_outgoing_lines for select to authenticated
  using ((select private.has_permission('finance.view'))
         and ((select private.has_permission('prices.purchase.view')) or private.bank_outgoing_line_visible(payment_id, recipient_bin)));

-- The review: only the lines the employee may see (202612071100 otherwise).
create or replace function public.bank_outgoing_review(p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_goods boolean;
begin
  if not (select private.has_permission('finance.view')) then raise exception 'Нет доступа к оплатам' using errcode = '42501'; end if;
  v_goods := (select private.has_permission('prices.purchase.view'));
  return (
    with lines as (
      select l.*, private.bank_line_payee(l.recipient_bin) as payee, private.purpose_numbers(l.purpose) as numbers
        from public.bank_outgoing_lines l where l.status = 'unmatched' and private.bank_outgoing_line_visible(l.payment_id, l.recipient_bin)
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
revoke all on function public.bank_outgoing_review(integer) from public, anon, authenticated, service_role;
grant execute on function public.bank_outgoing_review(integer) to authenticated;

-- Every decision on a line (pay, advance, link, mark) takes the line here: a line that is not seen is «not found».
create or replace function private.lock_open_bank_line(p_line_id uuid) returns public.bank_outgoing_lines
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права вести оплаты' using errcode = '42501'; end if;
  select * into l from public.bank_outgoing_lines where id = p_line_id for update;
  if not found or not private.bank_outgoing_line_visible(l.payment_id, l.recipient_bin) then raise exception 'Списание не найдено'; end if;
  if l.status <> 'unmatched' then raise exception 'Списание уже разнесено или отмечено'; end if;
  return l;
end $$;
revoke all on function private.lock_open_bank_line(uuid) from public, anon, authenticated, service_role;

-- Undoing a mark: the same rule.
create or replace function public.reset_bank_outgoing_line(p_line_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.bank_outgoing_lines;
begin
  if not (select private.has_permission('finance.pay')) then raise exception 'Нет права вести оплаты' using errcode = '42501'; end if;
  select * into l from public.bank_outgoing_lines where id = p_line_id for update;
  if not found or not private.bank_outgoing_line_visible(l.payment_id, l.recipient_bin) then raise exception 'Списание не найдено'; end if;
  if l.status = 'paid' then raise exception 'Оплата по списанию уже внесена: её не отменить отсюда, исправление — возвратом в «Кредиторке»'; end if;
  if l.status <> 'ignored' then raise exception 'Списание ещё не разнесено'; end if;
  update public.bank_outgoing_lines set status = 'unmatched', category = null, note = null, resolved_by = auth.uid(), resolved_at = now()
   where id = l.id;
end $$;
revoke all on function public.reset_bank_outgoing_line(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reset_bank_outgoing_line(uuid) to authenticated;

commit;
