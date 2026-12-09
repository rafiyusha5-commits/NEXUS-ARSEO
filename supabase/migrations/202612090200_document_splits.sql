-- One scan, several documents (owner decision 09.12.2026, variant 3Б): some suppliers send the CMR, the invoice and the
-- packing list as one scanned file. Nexus reads each page, proposes where each document starts, and after the
-- employee's confirmation registers each part as a document of its own. The original scan stays as it is (with its
-- Drive receipt and links); it is recorded here as split and no longer read on its own.
begin;

create table if not exists public.document_splits (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments(id) on delete restrict,
  source_document_id uuid not null references public.documents(id) on delete restrict,
  source_version_id uuid not null references public.document_versions(id) on delete restrict,
  part_document_id uuid not null unique references public.documents(id) on delete restrict,
  first_page integer not null check (first_page >= 1),
  last_page integer not null,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint document_splits_pages check (last_page >= first_page and last_page <= 200),
  constraint document_splits_not_itself check (part_document_id <> source_document_id)
);
create index if not exists document_splits_source_idx on public.document_splits(source_document_id);
create index if not exists document_splits_shipment_idx on public.document_splits(shipment_id);
create index if not exists document_splits_version_idx on public.document_splits(source_version_id);
create index if not exists document_splits_created_by_idx on public.document_splits(created_by);

alter table public.document_splits enable row level security;
revoke all on public.document_splits from public, anon, authenticated, service_role;
grant select on public.document_splits to authenticated;
drop policy if exists "shipment users view document splits" on public.document_splits;
create policy "shipment users view document splits" on public.document_splits for select to authenticated using (
  (select private.has_permission('shipments.view')) and (select private.has_permission('documents.view'))
);

-- Records the parts the employee has just registered and takes the original off recognition. All or nothing.
-- p_parts: [{"document_id": uuid, "first_page": int, "last_page": int}, ...] in page order; skipped pages (a blank
-- page, a cover sheet) stay only in the original.
create or replace function public.record_shipment_document_split(p_shipment_id uuid, p_source_document_id uuid, p_source_version_id uuid, p_parts jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_part jsonb;
  v_document uuid;
  v_first integer;
  v_last integer;
  v_previous integer := 0;
  v_count integer := 0;
begin
  if not private.has_permission('source_documents.extract') or not private.has_permission('documents.create') then
    raise exception 'Нет права разделять исходные документы' using errcode = '42501';
  end if;
  if not private.has_permission('shipments.view') or not private.has_permission('documents.view') then
    raise exception 'Нет доступа к поставке или документам' using errcode = '42501';
  end if;
  if jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts) not between 2 and 20 then
    raise exception 'Укажите от двух до двадцати частей';
  end if;
  -- The original: a current version of an active document of this shipment (or of one of its trucks).
  perform 1 from public.documents d where d.id = p_source_document_id for update;
  if not exists (select 1 from public.documents d join public.document_versions v on v.document_id = d.id
                 where d.id = p_source_document_id and d.archived_at is null and v.id = p_source_version_id
                   and v.is_current and v.version_number = d.current_version) then
    raise exception 'Исходный файл изменён или недоступен. Обновите страницу';
  end if;
  if not exists (select 1 from public.document_links l where l.document_id = p_source_document_id and l.removed_at is null
                 and ((l.entity_type = 'shipment' and l.entity_id = p_shipment_id)
                   or (l.entity_type = 'shipment_transport' and l.entity_id in (select t.id from public.shipment_transports t where t.shipment_id = p_shipment_id)))) then
    raise exception 'Файл не относится к этой поставке';
  end if;
  if exists (select 1 from public.document_splits s where s.source_version_id = p_source_version_id) then
    raise exception 'Этот файл уже разделён';
  end if;
  if exists (select 1 from public.shipment_source_extractions e where e.document_id = p_source_document_id and e.status in ('confirmed', 'pending')) then
    raise exception 'Чтение этого файла уже подтверждено или ещё идёт. Разделить его нельзя';
  end if;

  for v_part in select value from jsonb_array_elements(p_parts) loop
    begin
      v_document := (v_part ->> 'document_id')::uuid;
      v_first := (v_part ->> 'first_page')::integer;
      v_last := (v_part ->> 'last_page')::integer;
    exception when others then
      raise exception 'Некорректная часть документа';
    end;
    if v_document is null or v_first is null or v_last is null or v_first <= v_previous or v_last < v_first or v_last > 200 then
      raise exception 'Части должны идти по порядку страниц и не пересекаться';
    end if;
    v_previous := v_last;
    -- A part is a document the same employee registered for this shipment.
    if v_document = p_source_document_id or not exists (
      select 1 from public.documents d where d.id = v_document and d.archived_at is null and d.uploaded_by = auth.uid()
        and exists (select 1 from public.document_links l where l.document_id = d.id and l.removed_at is null
                    and l.entity_type = 'shipment' and l.entity_id = p_shipment_id)) then
      raise exception 'Часть документа не найдена в этой поставке';
    end if;
    insert into public.document_splits (shipment_id, source_document_id, source_version_id, part_document_id, first_page, last_page)
    values (p_shipment_id, p_source_document_id, p_source_version_id, v_document, v_first, v_last);
    v_count := v_count + 1;
  end loop;

  -- The original is no longer read on its own: its earlier unconfirmed readings give way to the parts.
  update public.shipment_source_extractions set status = 'superseded', updated_at = now()
  where document_id = p_source_document_id and status not in ('superseded', 'confirmed', 'pending');
  return v_count;
end $$;
revoke all on function public.record_shipment_document_split(uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_shipment_document_split(uuid, uuid, uuid, jsonb) to authenticated;

commit;
