-- «Кому платим за перевозку» of each truck (owner request 01.01.2027: «к каждому авто нужно добавить название
-- перевозчика, которому мы по факту оплачиваем за перевозку товара из Договор-заявки»). The transport order is signed
-- with a forwarder or a carrier; the company in the CMR (carrier_name, used in the generated CMR and ТТН) may be another.
--   * shipment_transports.freight_payee, 1 to 200 characters, empty for the trucks there are;
--   * update_shipment_transport accepts it (from 202610280100, one field added);
--   * review_shipment_source_extraction accepts it and writes it to the truck of the order (from 202609279200);
--   * decide_shipment_reconciliation accepts it (from 202612040600).
-- No rows change. Safe to repeat.
begin;

alter table public.shipment_transports add column if not exists freight_payee text;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.shipment_transports'::regclass and conname='shipment_transports_freight_payee_check') then
  alter table public.shipment_transports add constraint shipment_transports_freight_payee_check check(freight_payee is null or length(freight_payee) between 1 and 200);
 end if;
end $$;
comment on column public.shipment_transports.freight_payee is 'Company paid for the transport of this vehicle, by its transport order (forwarder or carrier). carrier_name stays the carrier of the CMR.';

create or replace function public.update_shipment_transport(p_transport_id uuid,p_changes jsonb) returns void
language plpgsql security definer set search_path=''
as $$
declare
 t public.shipment_transports%rowtype;s public.shipments%rowtype;v_key text;v_value jsonb;
 v_allowed constant text[]:=array['planned_loading_date','planned_arrival_date','temperature_setpoint','notes','driver_name','driver_phone','driver_document','vehicle_plate','vehicle_make','trailer_plate','trailer_make','carrier_name','freight_payee','purchase_pallet_tare_kg','sale_pallet_tare_kg'];
 v_text text;v_plate text;v_carrier_name text;v_vehicle uuid;v_carrier uuid;v_loading date;v_arrival date;
begin
 if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для изменения перевозки' using errcode='42501';end if;
 if jsonb_typeof(coalesce(p_changes,'{}'::jsonb))<>'object' or p_changes='{}'::jsonb then raise exception 'Укажите, что изменить';end if;
 select * into t from public.shipment_transports where id=p_transport_id for update;
 if not found then raise exception 'Автомобиль не найден';end if;
 select * into s from public.shipments where id=t.shipment_id for update;
 if s.is_locked or s.status in ('on_hold','cancelled','closed') then raise exception 'Поставка в статусе "%" недоступна для изменений',s.status;end if;
 if t.status='cancelled' then raise exception 'Отменённый автомобиль изменять нельзя';end if;
 for v_key,v_value in select key,value from jsonb_each(p_changes) loop
  if not(v_key=any(v_allowed)) then raise exception 'Недопустимое поле автомобиля: %',v_key;end if;
  if jsonb_typeof(v_value) not in('string','null') then raise exception 'Некорректное значение поля %',v_key;end if;
 end loop;
 v_loading:=case when p_changes?'planned_loading_date' then nullif(p_changes->>'planned_loading_date','')::date else t.planned_loading_date end;
 v_arrival:=case when p_changes?'planned_arrival_date' then nullif(p_changes->>'planned_arrival_date','')::date else t.planned_arrival_date end;
 if v_loading is not null and v_arrival is not null and v_arrival<v_loading then raise exception 'Плановое прибытие раньше плановой загрузки';end if;
 v_plate:=case when p_changes?'vehicle_plate' then private.clean_transport_text(p_changes->>'vehicle_plate',40,'Госномер автомобиля') else t.vehicle_plate end;
 v_carrier_name:=case when p_changes?'carrier_name' then private.clean_transport_text(p_changes->>'carrier_name',200,'Перевозчик') else t.carrier_name end;
 if v_plate is not null and exists(select 1 from public.shipment_transports o where o.shipment_id=t.shipment_id and o.id<>t.id and o.status<>'cancelled' and private.normalize_plate(o.vehicle_plate)=private.normalize_plate(v_plate)) then
  raise exception 'Автомобиль с госномером % уже есть в этой поставке',v_plate;
 end if;
 if p_changes?'vehicle_plate' or p_changes?'carrier_name' then
  select r.o_vehicle,r.o_carrier into v_vehicle,v_carrier from private.resolve_transport_links(v_plate,v_carrier_name) r;
 else v_vehicle:=t.vehicle_id;v_carrier:=t.carrier_id;end if;
 -- Weight-only retries do not create audit duplicates. NULL is allowed only explicitly; normal UI requires a weight.
 if p_changes - 'purchase_pallet_tare_kg' - 'sale_pallet_tare_kg' = '{}'::jsonb
 and (not p_changes ? 'purchase_pallet_tare_kg' or nullif(p_changes->>'purchase_pallet_tare_kg','')::numeric is not distinct from t.purchase_pallet_tare_kg)
 and (not p_changes ? 'sale_pallet_tare_kg' or nullif(p_changes->>'sale_pallet_tare_kg','')::numeric is not distinct from t.sale_pallet_tare_kg) then return; end if;
 update public.shipment_transports set
  purchase_pallet_tare_kg=case when p_changes?'purchase_pallet_tare_kg' then nullif(p_changes->>'purchase_pallet_tare_kg','')::numeric else purchase_pallet_tare_kg end,
  sale_pallet_tare_kg=case when p_changes?'sale_pallet_tare_kg' then nullif(p_changes->>'sale_pallet_tare_kg','')::numeric else sale_pallet_tare_kg end,
  planned_loading_date=v_loading,planned_arrival_date=v_arrival,
  temperature_setpoint=case when p_changes?'temperature_setpoint' then private.clean_transport_text(p_changes->>'temperature_setpoint',50,'Температурный режим') else temperature_setpoint end,
  notes=case when p_changes?'notes' then private.clean_transport_text(p_changes->>'notes',500,'Примечание') else notes end,
  driver_name=case when p_changes?'driver_name' then private.clean_transport_text(p_changes->>'driver_name',200,'Водитель') else driver_name end,
  driver_phone=case when p_changes?'driver_phone' then private.clean_transport_text(p_changes->>'driver_phone',60,'Телефон водителя') else driver_phone end,
  driver_document=case when p_changes?'driver_document' then private.clean_transport_text(p_changes->>'driver_document',250,'Документ водителя') else driver_document end,
  vehicle_plate=v_plate,
  vehicle_make=case when p_changes?'vehicle_make' then private.clean_transport_text(p_changes->>'vehicle_make',80,'Марка автомобиля') else vehicle_make end,
  trailer_plate=case when p_changes?'trailer_plate' then private.clean_transport_text(p_changes->>'trailer_plate',40,'Госномер прицепа') else trailer_plate end,
  trailer_make=case when p_changes?'trailer_make' then private.clean_transport_text(p_changes->>'trailer_make',80,'Марка прицепа') else trailer_make end,
  freight_payee=case when p_changes?'freight_payee' then private.clean_transport_text(p_changes->>'freight_payee',200,'Кому платим за перевозку') else freight_payee end,
  carrier_name=v_carrier_name,vehicle_id=v_vehicle,carrier_id=coalesce(v_carrier,case when p_changes?'carrier_name' or p_changes?'vehicle_plate' then null else carrier_id end),updated_at=now()
 where id=t.id;
end $$;

create or replace function public.review_shipment_source_extraction(
 p_extraction_id uuid,p_confirmed_data jsonb,p_apply_to_shipment boolean default true
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare
 e public.shipment_source_extractions%rowtype;s public.shipments%rowtype;t public.shipment_transports%rowtype;
 v_data jsonb:='{}'::jsonb;v_key text;v_value jsonb;v_text text;v_number numeric;v_vehicle uuid;v_carrier uuid;
 v_allowed constant text[]:=array['order_number','invoice_number','contract_number','cmr_number','ttn_number','packing_list_number','waybill_number','esf_number','driver_name','driver_document','driver_phone','vehicle_plate','vehicle_make','trailer_plate','trailer_make','carrier_name','loading_address','unloading_address','seals','temperature_setpoint','pallet_count','gross_weight_kg','net_weight_kg','incoterms','order_date','shipping_date','invoice_date','contract_date',
  'loading_city','loading_country','unloading_country','goods_category','payment_terms','supplier_address','seller_correspondence_address','seller_phone','customer_address','customer_kpp','bank_details','sender_signatory','freight_payee'];
begin
 if not (select private.has_permission('source_documents.review')) then raise exception 'Нет права подтверждать распознанные данные' using errcode='42501';end if;
 if not (select private.has_permission('shipments.view')) or not (select private.has_permission('documents.view')) then raise exception 'Нет доступа к поставке или документам' using errcode='42501';end if;
 select * into e from public.shipment_source_extractions where id=p_extraction_id and status in('extracted','needs_review','confirmed');
 if not found then raise exception 'Результат распознавания не найден или закрыт';end if;
 perform private.lock_shipment_source(e.shipment_id,e.document_id,e.document_version_id,e.shipment_transport_id);
 select * into e from public.shipment_source_extractions where id=p_extraction_id and status in('extracted','needs_review','confirmed') for update;
 if not found then raise exception 'Результат распознавания не найден или закрыт';end if;
 perform private.lock_shipment_source(e.shipment_id,e.document_id,e.document_version_id,e.shipment_transport_id);
 if jsonb_typeof(coalesce(p_confirmed_data,'{}'::jsonb))<>'object' then raise exception 'Подтверждённые данные должны быть объектом';end if;

 for v_key,v_value in select key,value from jsonb_each(coalesce(p_confirmed_data,e.extracted_data)) loop
  if v_key='invoice_items' then continue;end if; -- structured invoice lines are read from the confirmed extraction itself
  if not(v_key=any(v_allowed)) then raise exception 'Недопустимое поле распознавания: %',v_key;end if;
  if jsonb_typeof(v_value) not in('string','number') then raise exception 'Некорректное значение поля %',v_key;end if;
  v_text:=btrim(v_value#>>'{}');
  if v_text='' then continue;end if;
  if length(v_text)>(case when v_key in('loading_address','unloading_address','supplier_address','seller_correspondence_address','customer_address','bank_details') then 500 else 200 end) then raise exception 'Значение поля % слишком длинное',v_key;end if;
  if v_key in('pallet_count','gross_weight_kg','net_weight_kg') then
   begin v_number:=replace(replace(v_text,' ',''),',','.')::numeric;exception when others then raise exception 'Поле % должно быть числом',v_key;end;
   if v_number<0 then raise exception 'Поле % не может быть отрицательным',v_key;end if;
   v_data:=v_data||jsonb_build_object(v_key,v_number);
  elsif v_key in('order_date','shipping_date','invoice_date','contract_date') then
   if v_text!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'Поле % должно быть датой ГГГГ-ММ-ДД',v_key;end if;
   perform v_text::date;v_data:=v_data||jsonb_build_object(v_key,v_text);
  else v_data:=v_data||jsonb_build_object(v_key,v_text);end if;
 end loop;
 if v_data='{}'::jsonb then raise exception 'Укажите хотя бы одно подтверждённое поле';end if;

 select * into s from public.shipments where id=e.shipment_id for update;
 if not found then raise exception 'Поставка не найдена';end if;
 if p_apply_to_shipment then
  if not private.can_write_shipments('update') then raise exception 'Недостаточно прав для заполнения поставки' using errcode='42501';end if;
  if s.is_locked or s.status in('closed','cancelled') then raise exception 'Закрытую или заблокированную поставку нельзя изменить';end if;
  if v_data?'incoterms' then update public.shipments set incoterms=v_data->>'incoterms',updated_at=now() where id=s.id;end if;
  -- The vehicle this document belongs to: the one assigned to the extraction. A shipment with a single active
  -- vehicle needs no assignment. With several vehicles and no assignment nothing can be written safely, so the
  -- employee is asked to choose one instead of the data silently landing on the wrong vehicle.
  if e.shipment_transport_id is not null then
   select * into t from public.shipment_transports where id=e.shipment_transport_id and shipment_id=s.id and status<>'cancelled' for update;
  elsif (select count(*) from public.shipment_transports where shipment_id=s.id and status<>'cancelled')=1 then
   select * into t from public.shipment_transports where shipment_id=s.id and status<>'cancelled' for update;
  elsif (v_data ?| array['driver_name','driver_phone','driver_document','vehicle_plate','vehicle_make','trailer_plate','trailer_make','carrier_name','freight_payee','temperature_setpoint'])
    and exists(select 1 from public.shipment_transports where shipment_id=s.id and status<>'cancelled') then
   raise exception 'В поставке несколько автомобилей: укажите, к какому из них относится документ';
  end if;
  if t.id is not null then
   if v_data?'vehicle_plate' and exists(select 1 from public.shipment_transports o where o.shipment_id=s.id and o.id<>t.id and o.status<>'cancelled' and private.normalize_plate(o.vehicle_plate)=private.normalize_plate(v_data->>'vehicle_plate')) then
    raise exception 'Госномер % уже указан у другого автомобиля поставки',v_data->>'vehicle_plate';
   end if;
   if v_data?'vehicle_plate' or v_data?'carrier_name' then
    select r.o_vehicle,r.o_carrier into v_vehicle,v_carrier from private.resolve_transport_links(v_data->>'vehicle_plate',v_data->>'carrier_name') r;
   end if;
   update public.shipment_transports set
    driver_name=case when v_data?'driver_name' then private.clean_transport_text(v_data->>'driver_name',200,'Водитель') else driver_name end,
    driver_phone=case when v_data?'driver_phone' then private.clean_transport_text(v_data->>'driver_phone',60,'Телефон водителя') else driver_phone end,
    driver_document=case when v_data?'driver_document' then private.clean_transport_text(v_data->>'driver_document',250,'Документ водителя') else driver_document end,
    temperature_setpoint=case when v_data?'temperature_setpoint' then private.clean_transport_text(v_data->>'temperature_setpoint',50,'Температурный режим') else temperature_setpoint end,
    vehicle_plate=case when v_data?'vehicle_plate' then private.clean_transport_text(v_data->>'vehicle_plate',40,'Госномер автомобиля') else vehicle_plate end,
    vehicle_make=case when v_data?'vehicle_make' then private.clean_transport_text(v_data->>'vehicle_make',80,'Марка автомобиля') else vehicle_make end,
    trailer_plate=case when v_data?'trailer_plate' then private.clean_transport_text(v_data->>'trailer_plate',40,'Госномер прицепа') else trailer_plate end,
    trailer_make=case when v_data?'trailer_make' then private.clean_transport_text(v_data->>'trailer_make',80,'Марка прицепа') else trailer_make end,
    carrier_name=case when v_data?'carrier_name' then private.clean_transport_text(v_data->>'carrier_name',200,'Перевозчик') else carrier_name end,
    freight_payee=case when v_data?'freight_payee' then private.clean_transport_text(v_data->>'freight_payee',200,'Кому платим за перевозку') else freight_payee end,
    vehicle_id=coalesce(v_vehicle,vehicle_id),carrier_id=coalesce(v_carrier,carrier_id),updated_at=now()
   where id=t.id;
  end if;
 end if;
 update public.shipment_source_extractions set status='confirmed',confirmed_data=v_data,reviewed_by=(select auth.uid()),reviewed_at=now(),updated_at=now() where id=e.id;
 return e.id;
end $$;

create or replace function public.decide_shipment_reconciliation(p_shipment_id uuid, p_decisions jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb; v_transport uuid; v_field text; v_value text; v_basis jsonb; v_count integer := 0;
  v_allowed constant text[] := array['order_number','invoice_number','contract_number','cmr_number','ttn_number','packing_list_number','waybill_number','esf_number','driver_name','driver_document','driver_phone','vehicle_plate','vehicle_make','trailer_plate','trailer_make','carrier_name','loading_address','unloading_address','seals','temperature_setpoint','pallet_count','gross_weight_kg','net_weight_kg','incoterms','order_date','shipping_date','invoice_date','contract_date',
    'loading_city','loading_country','unloading_country','goods_category','payment_terms','supplier_address','seller_correspondence_address','seller_phone','customer_address','customer_kpp','bank_details','sender_signatory',
    'transport_contract_number','transport_contract_date','freight_payee'];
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

revoke all on function public.update_shipment_transport(uuid,jsonb),public.review_shipment_source_extraction(uuid,jsonb,boolean),public.decide_shipment_reconciliation(uuid,jsonb) from public,anon,service_role;
grant execute on function public.update_shipment_transport(uuid,jsonb),public.review_shipment_source_extraction(uuid,jsonb,boolean),public.decide_shipment_reconciliation(uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
