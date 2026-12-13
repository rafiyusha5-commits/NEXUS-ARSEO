-- Nexus fills the card of a document from its recognition (owner request 13.12.2026, item 4, variant А): the number,
-- the date, the validity (for types with a validity period), the amount with its currency and the language are written
-- into the card straight away, but only into empty fields — what an employee entered is never overwritten. Every field
-- filled this way keeps a mark in documents.autofill («заполнено по документу — проверьте») until an employee changes
-- the field or presses «Проверено». Approved and rejected documents are not touched.
--   * public.autofill_document_card — called by the recognition (src/lib/document-extraction/card-fields.ts) with the
--     right to recognise documents, for the current version of a document that has a reading in a shipment.
--   * public.clear_document_autofill — «Проверено» on the card: the marks go, the values stay.
--   * A trigger drops the mark of a field the employee changes by hand.
begin;

alter table public.documents add column if not exists autofill jsonb not null default '{}'::jsonb;
alter table public.documents drop constraint if exists documents_autofill_object;
alter table public.documents add constraint documents_autofill_object check (jsonb_typeof(autofill) = 'object');
-- Readable with the document (table-level select of 202609271001); written only through the functions below.

create or replace function private.documents_autofill_marks() returns trigger
language plpgsql set search_path = '' as $$
declare v_field text;
begin
  if new.autofill = '{}'::jsonb or current_setting('nexus.document_autofill', true) = new.id::text then return new; end if;
  foreach v_field in array array['document_number', 'document_date', 'valid_until', 'amount', 'language'] loop
    if new.autofill ? v_field and (to_jsonb(new) -> v_field) is distinct from (to_jsonb(old) -> v_field) then
      new.autofill := new.autofill - v_field;
    end if;
  end loop;
  -- The currency was filled together with the amount.
  if new.autofill ? 'amount' and new.currency_id is distinct from old.currency_id then new.autofill := new.autofill - 'amount'; end if;
  return new;
end $$;
revoke all on function private.documents_autofill_marks() from public, anon, authenticated, service_role;
drop trigger if exists documents_autofill_marks on public.documents;
create trigger documents_autofill_marks before update on public.documents for each row execute function private.documents_autofill_marks();

-- p_values: {"document_number": {"value": "AB-12", "confidence": 0.8}, "document_date": {"value": "2026-12-01"},
-- "valid_until": {...}, "amount": {"value": "1234.50", "currency": "EUR"}, "language": {"value": "en"}}.
-- Returns the fields written. A value that does not fit is skipped, not an error: the rest is still filled.
create or replace function public.autofill_document_card(p_document_id uuid, p_version_id uuid, p_values jsonb)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  d public.documents; v_validity boolean; v_filled text[] := '{}'; v_marks jsonb := '{}'::jsonb; v_text text; v_date date;
  v_number text; v_doc_date date; v_valid date; v_amount numeric; v_currency uuid; v_language text; v_before jsonb := '{}'::jsonb;
begin
  if not (select private.has_permission('source_documents.extract')) then
    raise exception 'Нет права распознавать документы' using errcode = '42501';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' or length(p_values::text) > 4000 then raise exception 'Проверьте значения'; end if;
  select * into d from public.documents where id = p_document_id for update;
  -- As the table policy: a document the employee cannot see is «not found».
  if not found or not (select private.has_permission('documents.view')) or not private.can_view_generated_document(d.id) then
    raise exception 'Документ не найден';
  end if;
  -- Only a document that was read for a shipment, in the version that was read.
  if not exists (select 1 from public.shipment_source_extractions e where e.document_id = d.id and e.document_version_id = p_version_id and e.status <> 'superseded') then
    raise exception 'Документ ещё не распознан';
  end if;
  if d.archived_at is not null or d.status in ('approved', 'rejected')
     or not exists (select 1 from public.document_versions v where v.id = p_version_id and v.document_id = d.id and v.is_current and v.version_number = d.current_version) then
    return v_filled;
  end if;
  select t.has_validity_period into v_validity from public.document_types t where t.id = d.document_type_id;

  v_text := btrim(p_values -> 'document_number' ->> 'value');
  if d.document_number is null and v_text ~ '[0-9]' and length(v_text) between 1 and 120 then v_number := v_text; end if;
  -- Dates: ISO only, a real day between 2000 and 2100.
  foreach v_text in array array['document_date', 'valid_until'] loop
    v_date := null;
    if (p_values -> v_text ->> 'value') ~ '^\d{4}-\d{2}-\d{2}$' then
      begin v_date := (p_values -> v_text ->> 'value')::date; exception when others then v_date := null; end;
      if v_date not between date '2000-01-01' and date '2100-12-31' then v_date := null; end if;
    end if;
    if v_text = 'document_date' and d.document_date is null then v_doc_date := v_date; end if;
    if v_text = 'valid_until' and d.valid_until is null and coalesce(v_validity, false) then v_valid := v_date; end if;
  end loop;
  if v_valid is not null and v_valid < coalesce(d.document_date, v_doc_date, v_valid) then v_valid := null; end if;
  if d.amount is null and d.currency_id is null and (p_values -> 'amount' ->> 'value') ~ '^\d{1,13}(\.\d{1,2})?$' then
    select c.id into v_currency from public.currencies c where c.code = upper(p_values -> 'amount' ->> 'currency') and c.is_active;
    if v_currency is not null then v_amount := (p_values -> 'amount' ->> 'value')::numeric; end if;
  end if;
  if d.language is null and (p_values -> 'language' ->> 'value') in ('ru', 'kk', 'en', 'other') then v_language := p_values -> 'language' ->> 'value'; end if;

  foreach v_text in array array['document_number', 'document_date', 'valid_until', 'amount', 'language'] loop
    if (v_text = 'document_number' and v_number is not null) or (v_text = 'document_date' and v_doc_date is not null)
       or (v_text = 'valid_until' and v_valid is not null) or (v_text = 'amount' and v_amount is not null) or (v_text = 'language' and v_language is not null) then
      v_filled := v_filled || v_text;
      v_marks := v_marks || jsonb_build_object(v_text, jsonb_build_object(
        'value', case v_text when 'document_number' then v_number when 'document_date' then v_doc_date::text when 'valid_until' then v_valid::text
                   when 'amount' then round(v_amount, 2)::text || ' ' || upper(p_values -> 'amount' ->> 'currency') else v_language end,
        'confidence', case when jsonb_typeof(p_values -> v_text -> 'confidence') = 'number' then least(1, greatest(0, (p_values -> v_text ->> 'confidence')::numeric)) end,
        'version_id', p_version_id, 'at', now()));
      v_before := v_before || jsonb_build_object(v_text, null);
    end if;
  end loop;
  if cardinality(v_filled) = 0 then return v_filled; end if;

  perform set_config('nexus.document_autofill', d.id::text, true);
  update public.documents set
    document_number = coalesce(v_number, document_number), document_date = coalesce(v_doc_date, document_date),
    valid_until = coalesce(v_valid, valid_until), amount = coalesce(v_amount, amount), currency_id = coalesce(v_currency, currency_id),
    language = coalesce(v_language, language), autofill = autofill || v_marks, updated_at = now()
  where id = d.id;
  perform set_config('nexus.document_autofill', '', true);
  insert into public.audit_log(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  values (auth.uid(), 'document_autofill', 'document', d.id::text, v_before, v_marks);
  return v_filled;
end $$;
revoke all on function public.autofill_document_card(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.autofill_document_card(uuid, uuid, jsonb) to authenticated;

-- «Проверено» on the card of a document: the marks go, the values stay.
create or replace function public.clear_document_autofill(p_document_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents;
begin
  if not (select private.has_permission('documents.view')) or not (select private.has_permission('documents.update')) then
    raise exception 'Нет права изменять документы' using errcode = '42501';
  end if;
  select * into d from public.documents where id = p_document_id and archived_at is null for update;
  if not found or not private.can_view_generated_document(d.id) then raise exception 'Документ не найден'; end if;
  if d.autofill = '{}'::jsonb then return; end if;
  perform set_config('nexus.document_autofill', d.id::text, true);
  update public.documents set autofill = '{}'::jsonb, updated_at = now() where id = d.id;
  perform set_config('nexus.document_autofill', '', true);
  insert into public.audit_log(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  values (auth.uid(), 'document_autofill_checked', 'document', d.id::text, d.autofill, '{}'::jsonb);
end $$;
revoke all on function public.clear_document_autofill(uuid) from public, anon, authenticated, service_role;
grant execute on function public.clear_document_autofill(uuid) to authenticated;

commit;
