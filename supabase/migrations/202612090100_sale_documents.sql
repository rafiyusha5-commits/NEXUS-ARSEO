-- Files of a customer order (owner decision 09.12.2026, «Связанные документы», part Б): a waybill, ESF, SNT, CMR and
-- the like are attached to the order itself, not only to the customer. A link to an order is checked like the other
-- links: the employee must see the order (validate_document_link_target runs with the employee's rights, so the RLS of
-- public.sales applies) and must be allowed to create or edit documents (the policies of public.document_links).
-- Files uploaded by employees stay internal; the client portal is not changed.
begin;

alter table public.document_links drop constraint if exists document_links_entity_type_check;
alter table public.document_links add constraint document_links_entity_type_check check (entity_type in (
  'shipment', 'shipment_transport', 'supplier', 'customer',
  'product', 'warehouse', 'contract', 'customer_return', 'sale'
));

create or replace function private.validate_document_link_target()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_found boolean;
begin
  case new.entity_type
    when 'shipment' then
      select exists (select 1 from public.shipments where id = new.entity_id) into v_found;
    when 'shipment_transport' then
      select exists (select 1 from public.shipment_transports where id = new.entity_id) into v_found;
    when 'supplier' then
      select exists (
        select 1 from public.counterparties
        where id = new.entity_id
          and roles && array['manufacturer', 'supplier', 'carrier', 'broker', 'printing_house']
      ) into v_found;
    when 'customer' then
      select exists (
        select 1 from public.counterparties
        where id = new.entity_id and 'customer' = any(roles)
      ) into v_found;
    when 'product' then
      select exists (select 1 from public.products where id = new.entity_id) into v_found;
    when 'warehouse' then
      select exists (select 1 from public.warehouses where id = new.entity_id) into v_found;
    when 'contract' then
      select exists (select 1 from public.contracts where id = new.entity_id) into v_found;
    when 'customer_return' then
      if to_regclass('public.customer_returns') is null then
        raise exception 'Возвраты ещё не реализованы: связь с возвратом недоступна';
      end if;
      execute 'select exists (select 1 from public.customer_returns where id = $1)'
        into v_found using new.entity_id;
    when 'sale' then
      select exists (select 1 from public.sales where id = new.entity_id) into v_found;
    else
      raise exception 'Недопустимый тип связанного объекта: %', new.entity_type;
  end case;

  if not v_found then
    raise exception 'Связанный объект не найден или недоступен';
  end if;
  return new;
end;
$$;
revoke execute on function private.validate_document_link_target() from public;

-- Kinds of documents an order is shipped with that the reference list did not have yet. Existing kinds are kept as
-- they are (an administrator may have renamed or disabled them).
insert into public.document_types (code, name_ru, name_en, name_kk, category, is_required_by_default, has_validity_period, sort_order) values
  ('esf', 'ЭСФ', 'Electronic invoice (ESF)', 'ЭШФ', 'commercial', false, false, 15),
  ('payment_invoice', 'Счёт на оплату', 'Payment invoice', 'Төлем шоты', 'commercial', false, false, 16),
  ('act', 'Акт', 'Act', 'Акт', 'commercial', false, false, 17)
on conflict (code) do nothing;

commit;
