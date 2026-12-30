-- «Удалить» a document and return it (owner request 30.12.2026: «нужна кнопка, чтобы можно было удалить выбранный
-- документ, так как иногда с гугл диска по ошибке загружается лишний документ»). Deleting stays what archiving was:
-- the document leaves the shipment, the reconciliation and the checks, its file and history are kept, and nothing on
-- Google Drive changes. New here:
--   * a document that money was recorded by is not deleted: the expense, the payment or the refund would lose its basis;
--   * restore_document() returns a document deleted by mistake. Its links were never removed, so it comes back to the
--     same shipment and vehicle. Documents moved to the archive of projects stay there.
-- No tables, rights or data change. Safe to repeat.
begin;

create or replace function public.archive_document(p_document_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_permission('documents.archive')) then
    raise exception 'Недостаточно прав для архивирования документа';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Укажите причину архивирования';
  end if;

  perform 1 from public.documents where id = p_document_id and archived_at is null for update;
  if not found then
    raise exception 'Документ не найден или уже находится в архиве';
  end if;
  if exists (select 1 from public.expenses e where e.document_id = p_document_id and e.status not in ('cancelled', 'reversed')) then
    raise exception 'По этому документу записан расход. Сначала отмените расход, затем удалите документ';
  end if;
  if exists (select 1 from public.payments p where p.document_id = p_document_id)
     or exists (select 1 from public.payment_refunds r where r.document_id = p_document_id) then
    raise exception 'Этот документ подтверждает оплату или возврат денег. Он нужен для учёта, удалить его нельзя';
  end if;

  update public.documents
  set archived_at = now(),
      archived_by = (select auth.uid()),
      archive_reason = btrim(p_reason)
  where id = p_document_id;
end;
$$;

create or replace function public.restore_document(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_permission('documents.archive')) then
    raise exception 'Недостаточно прав для возврата документа';
  end if;

  perform 1 from public.documents where id = p_document_id and archived_at is not null for update;
  if not found then
    raise exception 'Документ не найден или не был удалён';
  end if;
  if exists (select 1 from private.operational_archives a
             where a.records -> 'documents' @> jsonb_build_array(jsonb_build_object('id', p_document_id::text))) then
    raise exception 'Этот документ сохранён в архиве проектов, вернуть его в работу нельзя';
  end if;
  -- The same file loaded again after the deletion: two documents of one file would both take part in the checks.
  if exists (select 1 from public.document_versions own
             join public.document_versions other on other.checksum_sha256 = own.checksum_sha256
               and other.is_current and other.document_id <> own.document_id
             join public.documents d on d.id = other.document_id and d.archived_at is null
             where own.document_id = p_document_id and own.is_current) then
    raise exception 'Этот файл уже загружен в Nexus заново. Работайте с новым документом, возвращать удалённый не нужно';
  end if;

  update public.documents
  set archived_at = null, archived_by = null, archive_reason = null
  where id = p_document_id;
end;
$$;

revoke all on function public.archive_document(uuid, text), public.restore_document(uuid) from public, anon, service_role;
grant execute on function public.archive_document(uuid, text), public.restore_document(uuid) to authenticated;

commit;
