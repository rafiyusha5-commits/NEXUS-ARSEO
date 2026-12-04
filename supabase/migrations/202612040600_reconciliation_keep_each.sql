-- «Сверка поставки», 2026-12-04 (2): two things the first day of use showed.
-- * keep_each: «Разные значения верны — у каждого своё». The documents keep their own readings; nothing is written over
--   them. A supplier contract and a carrier contract are both «номер договора» and both right.
-- * transport_contract_number / transport_contract_date: the carrier's contract is compared apart from the supply
--   contract (the screen decides which documents are about transport). The documents still store contract_number.
-- Replaces decide_shipment_reconciliation of 202612040500; only adds a column with a default.
begin;

alter table public.shipment_reconciliation_decisions add column if not exists keep_each boolean not null default false;

-- p_decisions: [{transport_id: uuid|null, field, value, basis: {extraction id: reading}, auto: boolean, keep_each: boolean}],
-- at most 300.
-- A repeated field replaces the earlier decision. Returns the number of decisions written.
create or replace function public.decide_shipment_reconciliation(p_shipment_id uuid, p_decisions jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb; v_transport uuid; v_field text; v_value text; v_basis jsonb; v_count integer := 0;
  v_allowed constant text[] := array['order_number','invoice_number','contract_number','cmr_number','ttn_number','packing_list_number','waybill_number','esf_number','driver_name','driver_document','driver_phone','vehicle_plate','vehicle_make','trailer_plate','trailer_make','carrier_name','loading_address','unloading_address','seals','temperature_setpoint','pallet_count','gross_weight_kg','net_weight_kg','incoterms','order_date','shipping_date','invoice_date','contract_date',
    'loading_city','loading_country','unloading_country','goods_category','payment_terms','supplier_address','seller_correspondence_address','seller_phone','customer_address','customer_kpp','bank_details','sender_signatory',
    'transport_contract_number','transport_contract_date'];
begin
  if not (select private.is_employee()) or not (select private.has_permission('source_documents.review')) then
    raise exception 'Нет права принимать данные сверки' using errcode = '42501';
  end if;
  if not (select private.has_permission('shipments.view')) or not (select private.has_permission('documents.view')) then
    raise exception 'Нет доступа к поставке или документам' using errcode = '42501';
  end if;
  if jsonb_typeof(p_decisions) <> 'array' or jsonb_array_length(p_decisions) not between 1 and 300 then
    raise exception 'Передайте от 1 до 300 решений' using errcode = 'P0001';
  end if;
  perform 1 from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Поставка не найдена' using errcode = 'P0001'; end if;

  for d in select value from jsonb_array_elements(p_decisions) loop
    if jsonb_typeof(d) <> 'object' then raise exception 'Некорректное решение сверки' using errcode = 'P0001'; end if;
    v_field := d->>'field';
    if v_field is null or not (v_field = any(v_allowed)) then raise exception 'Недопустимое поле сверки: %', coalesce(v_field, '—') using errcode = 'P0001'; end if;
    if jsonb_typeof(d->'value') not in ('string', 'number') then raise exception 'Некорректное значение поля %', v_field using errcode = 'P0001'; end if;
    v_value := btrim(d->>'value');
    if length(v_value) not between 1 and 500 then raise exception 'Значение поля % пустое или слишком длинное', v_field using errcode = 'P0001'; end if;
    v_transport := null;
    if d ? 'transport_id' and jsonb_typeof(d->'transport_id') <> 'null' then
      if (d->>'transport_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Некорректный автомобиль' using errcode = 'P0001'; end if;
      v_transport := (d->>'transport_id')::uuid;
      if not exists (select 1 from public.shipment_transports t where t.id = v_transport and t.shipment_id = p_shipment_id and t.status <> 'cancelled') then
        raise exception 'Автомобиль не относится к поставке' using errcode = 'P0001';
      end if;
    end if;
    v_basis := coalesce(d->'basis', '{}'::jsonb);
    if jsonb_typeof(v_basis) <> 'object' or (select count(*) from jsonb_object_keys(v_basis)) > 100 then raise exception 'Некорректная основа решения' using errcode = 'P0001'; end if;
    if exists (select 1 from jsonb_each(v_basis) b
               where b.key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  or jsonb_typeof(b.value) <> 'string' or length(b.value#>>'{}') > 500
                  or not exists (select 1 from public.shipment_source_extractions e where e.id = b.key::uuid and e.shipment_id = p_shipment_id)) then
      raise exception 'Основа решения ссылается на документы другой поставки' using errcode = 'P0001';
    end if;
    if jsonb_typeof(coalesce(d->'auto', 'false'::jsonb)) <> 'boolean' or jsonb_typeof(coalesce(d->'keep_each', 'false'::jsonb)) <> 'boolean' then
      raise exception 'Некорректный признак решения' using errcode = 'P0001';
    end if;

    insert into public.shipment_reconciliation_decisions as r (shipment_id, transport_id, field, value, basis, auto, keep_each)
    values (p_shipment_id, v_transport, v_field, v_value, v_basis, coalesce((d->>'auto')::boolean, false), coalesce((d->>'keep_each')::boolean, false))
    on conflict (shipment_id, coalesce(transport_id, '00000000-0000-0000-0000-000000000000'::uuid), field) do update
      set value = excluded.value, basis = excluded.basis, auto = excluded.auto, keep_each = excluded.keep_each, decided_by = auth.uid(), decided_at = clock_timestamp();
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function public.decide_shipment_reconciliation(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.decide_shipment_reconciliation(uuid, jsonb) to authenticated;

commit;
