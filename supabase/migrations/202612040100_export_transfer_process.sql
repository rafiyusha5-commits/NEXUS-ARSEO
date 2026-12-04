-- Process templates for export and for moves between own warehouses in Kazakhstan (audit 03.12.2026, Ж6).
-- Until now only the import template (import_eu_kz) was seeded, so creating an export or a transfer stopped with
-- «Активный шаблон процесса не найден». The stages below are a proposal for the owners: names, order and roles can be
-- changed later without touching existing shipments. Both templates are advisory, like the import one.
--
-- Receiving into a warehouse (receive_shipment_transport) creates batches and stock. For an export nothing arrives at
-- our warehouse, and a transfer moves stock that already exists: receiving it would count the goods twice. So receiving
-- is limited to import shipments by a trigger on shipment_transport_receipts, which every receiving path writes first
-- (the full card, the phone and receive_shipment_transport_checked call the same function). Until 04.12.2026 no export
-- or transfer shipment could exist, so no stored receipt is affected.

-- Templates. Not made default if an active default template of that type was already added by hand.
insert into public.process_templates(code, version, name, shipment_type, enforcement_mode, is_default, status)
select t.code, 1, t.name, t.shipment_type, 'advisory',
  not exists (select 1 from public.process_templates p where p.shipment_type = t.shipment_type and p.status = 'active' and p.is_default),
  'active'
from (values
  ('export_kz', '{"ru":"Экспорт из Казахстана","en":"Export from Kazakhstan"}'::jsonb, 'export'),
  ('transfer_kz', '{"ru":"Перемещение между складами Казахстана","en":"Transfer between Kazakhstan warehouses"}'::jsonb, 'domestic_transfer')
) as t(code, name, shipment_type)
on conflict (code, version) do nothing;

-- Export: from our warehouse to a customer abroad (routes KZ → RU, KZ → KG). Customs and closing documents depend on
-- the route and the customer, so they are conditional.
with template as (select id from public.process_templates where code = 'export_kz' and version = 1),
stages(code, name, seq, req, preds, grp, scope, role, category) as (values
  ('order_confirmation', 'Подтверждение заказа клиента', 1, 'required', '{}'::text[], null, 'shipment', 'commercial_director', 'planning'),
  ('goods_selection', 'Подбор товара и партий', 2, 'required', array['order_confirmation'], null, 'shipment', 'senior_logistics_manager', 'planning'),
  ('documents_preparation', 'Подготовка документов: счёт, упаковочный лист, сертификаты', 3, 'required', array['order_confirmation'], 'pre_dispatch', 'shipment', 'senior_logistics_manager', 'preparing_transport'),
  ('transport_preparation', 'Подготовка перевозки', 4, 'required', array['order_confirmation'], 'pre_dispatch', 'shipment', 'senior_logistics_manager', 'preparing_transport'),
  ('warehouse_loading', 'Отбор и погрузка на складе', 5, 'required', array['goods_selection', 'transport_preparation'], null, 'transport', 'logistics_specialist', 'preparing_transport'),
  ('dispatched', 'Отгрузка', 6, 'required', array['warehouse_loading', 'documents_preparation'], null, 'transport', 'logistics_specialist', 'in_transit'),
  ('export_customs', 'Таможенное оформление экспорта', 7, 'conditional', array['dispatched'], null, 'transport', 'logistics_director', 'customs'),
  ('in_transit', 'Перевозка клиенту', 8, 'required', array['dispatched'], null, 'transport', 'logistics_specialist', 'in_transit'),
  ('delivery_confirmation', 'Получение клиентом: CMR с отметкой', 9, 'required', array['in_transit'], null, 'transport', 'senior_logistics_manager', 'sales'),
  ('closing_documents', 'Закрывающие документы от покупателя', 10, 'conditional', array['delivery_confirmation'], null, 'shipment', 'accountant', 'sales'),
  ('closed', 'Закрытие поставки', 11, 'required', array['delivery_confirmation'], null, 'shipment', 'senior_logistics_manager', 'closed')
)
insert into public.shipment_stages(process_template_id, code, name, sequence_order, requirement, predecessor_codes, parallel_group, scope, default_responsible_role, status_category)
select template.id, stages.code, jsonb_build_object('ru', stages.name), stages.seq, stages.req, stages.preds, stages.grp, stages.scope, stages.role, stages.category
from template cross join stages
on conflict (process_template_id, code) do nothing;

-- Transfer between own warehouses: logistics only. The arrival stages deliberately do not reuse the import receiving
-- codes (warehouse_receiving, quantity_check, batch_registration, putaway), which receiving completes automatically.
with template as (select id from public.process_templates where code = 'transfer_kz' and version = 1),
stages(code, name, seq, req, preds, grp, scope, role, category) as (values
  ('transfer_request', 'Заявка на перемещение', 1, 'required', '{}'::text[], null, 'shipment', 'senior_logistics_manager', 'planning'),
  ('goods_selection', 'Подбор товара и партий на складе-отправителе', 2, 'required', array['transfer_request'], null, 'shipment', 'senior_logistics_manager', 'planning'),
  ('transport_preparation', 'Подготовка перевозки', 3, 'required', array['transfer_request'], null, 'shipment', 'senior_logistics_manager', 'preparing_transport'),
  ('warehouse_loading', 'Отбор и погрузка', 4, 'required', array['goods_selection', 'transport_preparation'], null, 'transport', 'logistics_specialist', 'preparing_transport'),
  ('dispatched', 'Отгрузка', 5, 'required', array['warehouse_loading'], null, 'transport', 'logistics_specialist', 'in_transit'),
  ('in_transit', 'Перевозка', 6, 'required', array['dispatched'], null, 'transport', 'logistics_specialist', 'in_transit'),
  ('destination_arrival', 'Прибытие на склад-получатель', 7, 'required', array['in_transit'], null, 'transport', 'logistics_specialist', 'receiving'),
  ('destination_check', 'Сверка количества на складе-получателе', 8, 'required', array['destination_arrival'], null, 'transport', 'logistics_specialist', 'receiving'),
  ('closed', 'Закрытие перемещения', 9, 'required', array['destination_check'], null, 'shipment', 'senior_logistics_manager', 'closed')
)
insert into public.shipment_stages(process_template_id, code, name, sequence_order, requirement, predecessor_codes, parallel_group, scope, default_responsible_role, status_category)
select template.id, stages.code, jsonb_build_object('ru', stages.name), stages.seq, stages.req, stages.preds, stages.grp, stages.scope, stages.role, stages.category
from template cross join stages
on conflict (process_template_id, code) do nothing;

-- Receiving only for import shipments.
create or replace function private.guard_receipt_import_only() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_type text;
begin
  select s.type into v_type from public.shipments s where s.id = new.shipment_id;
  if v_type is distinct from 'import' then
    raise exception 'Приёмка на склад — только для импортной поставки: экспорт и перемещение между своими складами остатки приёмкой не меняют'
      using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.guard_receipt_import_only() from public, anon, authenticated, service_role;
drop trigger if exists shipment_transport_receipts_import_only on public.shipment_transport_receipts;
create trigger shipment_transport_receipts_import_only before insert on public.shipment_transport_receipts
  for each row execute function private.guard_receipt_import_only();
