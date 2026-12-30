-- Agent «Сверка»: the weights of documents that speak of the cargo, and only of them (owner request 30.12.2026).
--
-- Most errors of one import compared the net weight printed on a sticker (one piece of goods) or written in
-- an order of a customer (his part of the goods) with the weight of the whole shipment, and two more called an error the
-- gross weight of a CMR in which the supplier had left out the cartons and the pallets. Now:
--   * stickers and declarations of conformity take no part in the check, as in the reconciliation (16.12.2026,
--     src/lib/documents/reconcile.ts); the end of validity on their cards is still watched;
--   * weights and pallets are read from the documents of the cargo: invoice, packing list, specification, CMR, waybill,
--     TTN, SNT, transport order, customs papers. A document of the type «Прочий документ» takes part only when it was read
--     as a waybill, an invoice or a transport order: a table of goods there is an order of a customer or a warehouse sheet;
--   * a gross weight that agrees with the goods in their own packaging is explained (severity 'info'): «указан без коробов
--     и паллет». The tolerance is the same, 2 % or 50 kg. An explanation is not counted and sends no notification;
--   * everything else is as before: a weight that agrees neither with cartons and pallets nor without them is an error.
-- Reads only; no rows are changed. Needs 202610200200 and 202610280100. Safe to repeat.

-- Mirrors OUTSIDE_RECONCILIATION of src/lib/documents/reconcile.ts (tests/document-check/rules.test.ts).
create or replace function private.document_check_is_outside(p_type_code text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_type_code in ('sticker_layout', 'conformity_declaration'), false)
$$;
revoke all on function private.document_check_is_outside(text) from public, anon, authenticated, service_role;

create or replace function private.document_check_speaks_of_cargo(p_type_code text, p_source_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_type_code in ('invoice', 'packing_list', 'specification', 'cmr', 'waybill', 'ttn', 'snt', 'transport_order',
                                  'customs_declaration', 'customs_document')
                  or p_type_code = 'other' and p_source_kind in ('waybill', 'invoice', 'transport_order'), false)
$$;
revoke all on function private.document_check_speaks_of_cargo(text, text) from public, anon, authenticated, service_role;

-- Gross weight of the goods in their own packaging, without cartons and pallets. One row per vehicle and one total row, as
-- private.document_check_load; a total with any unknown line is unknown.
create or replace function private.document_check_goods_weight(p_shipment_id uuid)
returns table (transport_id uuid, is_total boolean, goods_kg numeric)
language sql stable security definer set search_path = '' as $$
  with lines as (
    select i.shipment_transport_id as transport_id,
           case when pc.gross_weight_kg > 0
                then coalesce(i.shipped_quantity, i.confirmed_quantity, i.ordered_quantity)
                     * case when i.uom = 'piece' then 1 else sel.units_per_parent end * pc.gross_weight_kg end as kg
    from public.shipment_items i
    left join public.product_packaging sel on sel.product_id = i.product_id and sel.uom = i.uom
    left join public.product_packaging pc on pc.product_id = i.product_id and pc.uom = 'piece'
    where i.shipment_id = p_shipment_id
  )
  select l.transport_id, grouping(l.transport_id) = 1, case when bool_and(l.kg is not null) then round(sum(l.kg), 3) end
  from lines l
  group by grouping sets ((l.transport_id), ())
$$;
revoke all on function private.document_check_goods_weight(uuid) from public, anon, authenticated, service_role;

create or replace function private.document_check_findings(p_shipment_id uuid, p_today date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select sh.id, sh.type, sh.status, sh.process_template_id, sh.route_id, sh.contract_id, sh.planned_arrival_date,
           sh.status in ('planning', 'in_production', 'preparing_transport', 'in_transit', 'customs', 'on_hold') as pre_arrival,
           sh.status in ('customs', 'receiving', 'sales') as shipment_at_customs
    from public.shipments sh
    where sh.id = p_shipment_id and sh.status not in ('closed', 'cancelled')
  ), tr as (
    select t.* from public.shipment_transports t join s on t.shipment_id = s.id where t.status <> 'cancelled'
  ), vehicles as (
    select count(*)::integer as n, case when count(*) = 1 then (array_agg(tr.id))[1] end as single_id from tr
  ), customs_runs as (
    -- Customs stages that have started, for the whole shipment (transport null) or for one vehicle.
    select run.shipment_transport_id
    from public.shipment_stage_runs run
    join public.shipment_stages st on st.id = run.stage_id
    join s on run.shipment_id = s.id
    where st.status_category = 'customs' and run.status in ('in_progress', 'completed')
  ), customs as (
    select s.shipment_at_customs
           or exists (select 1 from tr where tr.status in ('at_customs', 'arrived', 'unloaded'))
           or exists (select 1 from customs_runs) as started
    from s
  ), link_docs as (
    -- Documents with an active link to this shipment or one of its vehicles.
    select distinct l.document_id
    from public.document_links l
    join s on (l.entity_type = 'shipment' and l.entity_id = s.id)
           or (l.entity_type = 'shipment_transport' and l.entity_id in (select tr.id from tr))
    where l.removed_at is null
  ), src as (
    -- Recognition results of the current version of a linked document only: an unlinked document or a
    -- replaced file is not checked with old values.
    select e.document_id, e.source_kind, e.status, e.shipment_transport_id as bound_id,
           coalesce(e.shipment_transport_id, (select single_id from vehicles)) as transport_id,
           d.title, d.document_number, dt.code as type_code,
           case when e.status = 'confirmed' then e.confirmed_data else e.extracted_data end as data
    from public.shipment_source_extractions e
    join s on e.shipment_id = s.id
    join public.documents d on d.id = e.document_id and d.archived_at is null and d.status <> 'rejected'
    -- Stickers and declarations of conformity speak of one product, not of the cargo (owner decisions 16.12 and 30.12.2026).
    join public.document_types dt on dt.id = d.document_type_id and not private.document_check_is_outside(dt.code)
    join public.document_versions v on v.id = e.document_version_id and v.document_id = e.document_id and v.is_current and v.version_number = d.current_version
    where (e.shipment_transport_id is null or e.shipment_transport_id in (select id from tr)) and e.status in ('extracted', 'needs_review', 'confirmed', 'failed')
      and e.document_id in (select document_id from link_docs)
      and exists(select 1 from public.document_links context_link where context_link.document_id=e.document_id
        and context_link.removed_at is null and (
          context_link.entity_type='shipment' and context_link.entity_id=e.shipment_id
          or context_link.entity_type='shipment_transport' and context_link.entity_id=e.shipment_transport_id))
  ), unread_versions as (
    -- Linked documents recognised before whose current version has no finished recognition yet.
    select d.id, d.title
    from public.documents d
    join public.document_types dt on dt.id = d.document_type_id and not private.document_check_is_outside(dt.code)
    join public.document_versions v on v.document_id = d.id and v.is_current and v.version_number = d.current_version
    where d.archived_at is null and d.status <> 'rejected' and d.id in (select document_id from link_docs)
      and exists (select 1 from public.shipment_source_extractions e where e.shipment_id = p_shipment_id and e.document_id = d.id)
      and not exists (select 1 from public.shipment_source_extractions e
                      where e.shipment_id = p_shipment_id and e.document_id = d.id and e.document_version_id = v.id
                        and e.status in ('extracted', 'needs_review', 'confirmed', 'failed'))
  ), plates as (
    select src.*, p.field, p.label, nullif(btrim(src.data ->> p.field), '') as value
    from src
    cross join (values ('vehicle_plate', 'Госномер автомобиля'), ('trailer_plate', 'Госномер прицепа')) p(field, label)
    where src.status <> 'failed'
  ), weights as (
    select src.document_id, src.title, src.bound_id, w.field, w.label,
           private.document_check_number(src.data ->> w.field) as doc_value,
           l.item_count,
           case w.field when 'gross_weight_kg' then g.goods_kg end as goods_only,
           case w.field when 'gross_weight_kg' then l.gross_kg when 'net_weight_kg' then l.net_kg else l.pallets end as expected
    from src
    cross join (values ('gross_weight_kg', 'Вес брутто'), ('net_weight_kg', 'Вес нетто'), ('pallet_count', 'Количество паллет')) w(field, label)
    -- A document bound to a vehicle is compared with that vehicle, any other with the whole shipment.
    left join lateral (
      select * from private.document_check_load(p_shipment_id) dl
      where (src.bound_id is not null and not dl.is_total and dl.transport_id = src.bound_id)
         or (src.bound_id is null and dl.is_total)
    ) l on true
    left join lateral (
      select * from private.document_check_goods_weight(p_shipment_id) dg
      where (src.bound_id is not null and not dg.is_total and dg.transport_id = src.bound_id)
         or (src.bound_id is null and dg.is_total)
    ) g on true
    where src.status <> 'failed' and private.document_check_speaks_of_cargo(src.type_code, src.source_kind)
  ), req as (
    select r.document_type_id, r.applies_to, array_agg(r.stage_id) filter (where r.stage_id is not null) as stage_ids
    from public.document_requirements r
    join s on (r.shipment_type is null or r.shipment_type = s.type)
          and (r.process_template_id is null or r.process_template_id = s.process_template_id)
          and (r.route_id is null or r.route_id = s.route_id)
    where r.is_active and r.is_mandatory
    group by r.document_type_id, r.applies_to
  ), linked as (
    select d.id, d.document_type_id, d.title, d.valid_until, l.entity_type, l.entity_id
    from public.document_links l
    join public.documents d on d.id = l.document_id
    join s on (l.entity_type = 'shipment' and l.entity_id = s.id)
           or (l.entity_type = 'shipment_transport' and l.entity_id in (select tr.id from tr))
    where l.removed_at is null and d.archived_at is null and d.status <> 'rejected'
  ), findings as (
    -- Recognition still waiting for an employee.
    select private.document_check_finding('document_not_read', 'warning',
             'Документ не прочитан: данные из него не сверены', null, null, src.document_id, src.title) as f
    from src where src.status = 'failed'
    union all
    select private.document_check_finding('document_version_not_read', 'warning',
             'Загружена новая версия документа, она ещё не распознана: данные из неё не сверены', null, null, u.id, u.title)
    from unread_versions u
    union all
    select private.document_check_finding('document_needs_review', 'warning',
             'Документы расходятся между собой: значения ждут проверки сотрудником', null, null, src.document_id, src.title)
    from src where src.status = 'needs_review'

    -- Plates of a known vehicle.
    union all
    select case when nullif(btrim(c.card), '') is null
             then private.document_check_finding('plate_missing_in_card', 'warning',
                    pl.label || ' указан в документе, но не заполнен в карточке автомобиля',
                    t.id, t.sequence_no, pl.document_id, pl.title, pl.field, pl.value, null)
             else private.document_check_finding('plate_mismatch', 'error',
                    pl.label || ' в документе не совпадает с карточкой автомобиля',
                    t.id, t.sequence_no, pl.document_id, pl.title, pl.field, pl.value, c.card) end
    from plates pl
    join tr t on t.id = pl.transport_id
    cross join lateral (select case pl.field when 'vehicle_plate' then t.vehicle_plate else t.trailer_plate end as card) c
    where pl.value is not null
      and (nullif(btrim(c.card), '') is null or private.document_check_key(c.card) is distinct from private.document_check_key(pl.value))

    -- Plates of a document not bound to a vehicle while there are several (or none).
    union all
    select case when v.n = 0
             then private.document_check_finding('vehicle_missing', 'warning',
                    pl.label || ' указан в документе, но в поставке нет автомобиля',
                    null, null, pl.document_id, pl.title, pl.field, pl.value, null)
             else private.document_check_finding('plate_unknown', 'error',
                    pl.label || ' из документа не найден ни у одного автомобиля поставки',
                    null, null, pl.document_id, pl.title, pl.field, pl.value, null) end
    from plates pl cross join vehicles v
    where pl.value is not null and pl.transport_id is null
      and not exists (select 1 from tr
                      where private.document_check_key(case pl.field when 'vehicle_plate' then tr.vehicle_plate else tr.trailer_plate end)
                            = private.document_check_key(pl.value))

    -- Weights and pallets against the calculation from items and packaging.
    union all
    select case
             when w.item_count is null and w.bound_id is not null
               then private.document_check_finding('cargo_not_allocated', 'warning',
                      w.label || ': на этот автомобиль не распределены товары, сверить нельзя',
                      t.id, t.sequence_no, w.document_id, w.title, w.field, w.doc_value::text, null)
             -- The supplier weighed the goods in their own packaging: an explanation, nothing to correct.
             when abs(w.doc_value - w.goods_only) <= private.document_check_weight_tolerance(w.goods_only)
               then private.document_check_finding('weight_without_packaging', 'info',
                      w.label || ' в документе указан без коробов и паллет, по товару он сходится',
                      t.id, t.sequence_no, w.document_id, w.title, w.field, private.document_check_kg(w.doc_value),
                      private.document_check_kg(w.goods_only) || ' без коробов и паллет'
                        || coalesce(', ' || private.document_check_kg(w.expected) || ' с ними', ''))
             when w.expected is null
               then private.document_check_finding('load_not_calculated', 'warning',
                      w.label || ': сверить нельзя — в карточках товаров не хватает данных упаковки',
                      t.id, t.sequence_no, w.document_id, w.title, w.field, w.doc_value::text, null)
             when w.field = 'pallet_count'
               then private.document_check_finding('pallet_mismatch', 'warning',
                      'Количество паллет в документе не совпадает с расчётом по товарам',
                      t.id, t.sequence_no, w.document_id, w.title, w.field, w.doc_value::text,
                      'около ' || trim(trailing '.' from trim(trailing '0' from round(w.expected, 2)::text)))
             else private.document_check_finding('weight_mismatch', 'error',
                    w.label || ' в документе отличается от расчёта по товарам больше допуска',
                    t.id, t.sequence_no, w.document_id, w.title, w.field, private.document_check_kg(w.doc_value),
                    private.document_check_kg(w.expected) || ' ± ' || private.document_check_kg(private.document_check_weight_tolerance(w.expected)))
           end
    from weights w
    left join tr t on t.id = w.bound_id
    where w.doc_value is not null
      and (select count(*) from public.shipment_items i where i.shipment_id = p_shipment_id) > 0
      and (w.expected is null
           or (w.field = 'pallet_count' and (w.doc_value < floor(w.expected) or w.doc_value > ceil(w.expected)))
           or (w.field <> 'pallet_count' and abs(w.doc_value - w.expected) > private.document_check_weight_tolerance(w.expected)))

    -- Supply contract number.
    union all
    select private.document_check_finding('contract_number_mismatch', 'warning',
             'Номер договора в документе не совпадает с договором поставки в карточке',
             null, null, src.document_id, src.title, 'contract_number', src.data ->> 'contract_number', c.number)
    from src
    join s on true
    join public.contracts c on c.id = s.contract_id
    where src.status <> 'failed' and src.source_kind in ('invoice', 'specification', 'contract')
      -- An order of a customer names the contract with the customer.
      and not (src.type_code = 'other' and src.source_kind = 'specification')
      and private.document_check_key(src.data ->> 'contract_number') is not null
      and private.document_check_key(src.data ->> 'contract_number') is distinct from private.document_check_key(c.number)

    -- Invoice number against the number registered for the same document.
    union all
    select private.document_check_finding('invoice_number_mismatch', 'warning',
             'Номер инвойса в тексте не совпадает с номером, под которым документ зарегистрирован',
             null, null, src.document_id, src.title, 'invoice_number', src.data ->> 'invoice_number', src.document_number)
    from src
    where src.status <> 'failed' and src.source_kind = 'invoice'
      and private.document_check_key(src.data ->> 'invoice_number') is not null
      and private.document_check_key(src.document_number) is not null
      and private.document_check_key(src.data ->> 'invoice_number') <> private.document_check_key(src.document_number)

    -- Mandatory documents of the shipment.
    union all
    select private.document_check_finding('document_missing',
             case when cu.started or exists (select 1 from public.shipment_stage_runs run
                                             where run.shipment_id = p_shipment_id and run.stage_id = any(rq.stage_ids)
                                               and run.status in ('in_progress', 'completed'))
                  then 'error' else 'warning' end,
             'Нет обязательного документа «' || dt.name_ru || '»' || case when cu.started then '' else ' — нужен до таможенного оформления' end,
             null, null, null, null, dt.code, dt.name_ru, null)
    from req rq
    join public.document_types dt on dt.id = rq.document_type_id
    cross join customs cu
    where rq.applies_to = 'shipment'
      and not exists (select 1 from linked where linked.document_type_id = rq.document_type_id)

    -- Mandatory documents of every vehicle. A shipment document counts when there is one vehicle.
    union all
    select private.document_check_finding('document_missing',
             case when tc.started then 'error' else 'warning' end,
             'Нет обязательного документа «' || dt.name_ru || '» для автомобиля №' || t.sequence_no
               || case when tc.started then '' else ' — нужен до таможенного оформления' end,
             t.id, t.sequence_no, null, null, dt.code, dt.name_ru, null)
    from req rq
    join public.document_types dt on dt.id = rq.document_type_id
    cross join tr t
    cross join s
    cross join vehicles v
    cross join lateral (
      select s.shipment_at_customs or t.status in ('at_customs', 'arrived', 'unloaded')
             or exists (select 1 from customs_runs cr where cr.shipment_transport_id is null or cr.shipment_transport_id = t.id)
             or exists (select 1 from public.shipment_stage_runs run
                        where run.shipment_id = p_shipment_id and run.stage_id = any(rq.stage_ids)
                          and (run.shipment_transport_id is null or run.shipment_transport_id = t.id)
                          and run.status in ('in_progress', 'completed')) as started
    ) tc
    where rq.applies_to = 'shipment_transport'
      and not exists (select 1 from linked
                      where linked.document_type_id = rq.document_type_id
                        and ((linked.entity_type = 'shipment_transport' and linked.entity_id = t.id)
                             or (linked.entity_type = 'shipment' and v.n = 1)))

    -- Documents that have expired or expire before the planned arrival (only until the cargo arrives).
    union all
    select private.document_check_finding(
             case when x.valid_until < p_today then 'document_expired' else 'document_expires_before_arrival' end, 'error',
             case when x.valid_until < p_today then 'Срок действия документа истёк'
                  else 'Срок действия документа закончится до планового прибытия' end,
             null, null, x.id, x.title, 'valid_until', x.valid_until::text, x.arrival::text)
    from (
      select ln.id, ln.title, ln.valid_until,
             max(case when ln.entity_type = 'shipment_transport' then coalesce(t.planned_arrival_date, s.planned_arrival_date)
                      else s.planned_arrival_date end) as arrival,
             bool_and(ln.entity_type = 'shipment_transport' and t.status in ('arrived', 'unloaded')) as all_arrived
      from linked ln
      cross join s
      left join tr t on ln.entity_type = 'shipment_transport' and t.id = ln.entity_id
      where ln.valid_until is not null
      group by ln.id, ln.title, ln.valid_until
    ) x
    cross join s
    where s.pre_arrival and not x.all_arrived
      and (x.valid_until < p_today or (x.arrival is not null and x.valid_until < x.arrival))

    -- The supply contract of the shipment.
    union all
    select private.document_check_finding(
             case when c.valid_to < p_today then 'contract_expired' else 'contract_expires_before_arrival' end, 'error',
             case when c.valid_to < p_today then 'Договор поставки истёк'
                  else 'Договор поставки закончится до планового прибытия' end,
             null, null, null, null, 'contract_valid_to', c.valid_to::text, s.planned_arrival_date::text)
    from s
    join public.contracts c on c.id = s.contract_id
    where s.pre_arrival and c.valid_to is not null
      and (c.valid_to < p_today or (s.planned_arrival_date is not null and c.valid_to < s.planned_arrival_date))
  ), unique_findings as (
    select distinct on (f ->> 'key') f from findings order by f ->> 'key'
  )
  select coalesce(jsonb_agg(f order by case f ->> 'severity' when 'error' then 0 when 'warning' then 1 else 2 end,
                                       (f ->> 'transport_no')::integer nulls first, f ->> 'code', f ->> 'key'), '[]'::jsonb)
  from unique_findings
$$;
revoke all on function private.document_check_findings(uuid, date) from public, anon, authenticated, service_role;

-- As in 202609276400, except that explanations are neither counted nor reported.
create or replace function private.refresh_document_check(p_shipment_id uuid, p_source text, p_today date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
  v_findings jsonb;
  v_keys text[];
  v_previous text[];
  v_new text[];
  v_errors integer;
  v_warnings integer;
  v_status text;
  v_title text;
  v_body text;
  v_recipient uuid;
begin
  select shipment_number into v_number from public.shipments where id = p_shipment_id;
  if not found then
    return null;
  end if;
  v_findings := private.document_check_findings(p_shipment_id, p_today);
  -- An explanation is not a problem: it is neither counted nor reported.
  select coalesce(array_agg(f ->> 'key' order by f ->> 'key') filter (where f ->> 'severity' <> 'info'), '{}'),
         count(*) filter (where f ->> 'severity' = 'error'),
         count(*) filter (where f ->> 'severity' = 'warning')
    into v_keys, v_errors, v_warnings
  from jsonb_array_elements(v_findings) f;
  v_status := case when v_errors > 0 then 'error' when v_warnings > 0 then 'warning' else 'ok' end;

  -- One run per shipment at a time: the row lock orders concurrent runs.
  insert into public.shipment_document_checks (shipment_id, status, source)
  values (p_shipment_id, 'ok', p_source)
  on conflict (shipment_id) do nothing;
  select notified_keys into v_previous from public.shipment_document_checks where shipment_id = p_shipment_id for update;
  v_new := array(select unnest(v_keys) except select unnest(v_previous) order by 1);

  update public.shipment_document_checks
  set status = v_status, error_count = v_errors, warning_count = v_warnings, notified_keys = v_keys,
      source = p_source, checked_at = now()
  where shipment_id = p_shipment_id;

  if cardinality(v_new) > 0 then
    v_title := 'Сверка ' || v_number || ': '
      || case when v_errors > 0 then 'найдены ошибки' else 'есть замечания' end;
    -- Only the kind of problem goes into the text: plates, weights and document names stay in the card.
    select 'Ошибок: ' || v_errors || ', предупреждений: ' || v_warnings || '. Новое: '
           || string_agg(m, '; ' order by m) || case when count(*) < cardinality(v_new) then '; …' else '' end
      into v_body
    from (
      select distinct f ->> 'message' as m
      from jsonb_array_elements(v_findings) f
      where f ->> 'key' = any(v_new)
      limit 3
    ) messages;
    for v_recipient in
      select distinct ur.user_id
      from public.user_roles ur
      join public.app_roles r on r.id = ur.role_id
      where r.code = any(private.document_check_recipient_roles())
    loop
      -- user_has_permission() also requires an active employee.
      if private.user_has_permission(v_recipient, 'shipments.view') and private.user_has_permission(v_recipient, 'documents.view') then
        perform private.notify(v_recipient, 'discrepancy', v_title, v_body, 'shipment_document_check', p_shipment_id, p_shipment_id,
                               -- Repeats are prevented by notified_keys under the row lock; the key only keeps
                               -- one event from being stored twice for a recipient.
                               'document_check:' || p_shipment_id || ':' || md5(array_to_string(v_new, '|') || '@' || clock_timestamp()::text));
      end if;
    end loop;
  end if;
  return v_findings;
end;
$$;
revoke all on function private.refresh_document_check(uuid, text, date) from public, anon, authenticated, service_role;
