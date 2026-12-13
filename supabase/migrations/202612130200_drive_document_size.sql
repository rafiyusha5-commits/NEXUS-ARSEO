-- Larger documents from the shipment's Google Drive folder (owner decision 13.12.2026): a carrier's scan of 4.39 MB
-- could not be taken into Nexus. Files from Drive are downloaded by the server itself, not sent in a request body,
-- so they may be up to 15 MB (MAX_DRIVE_DOCUMENT_FILE_SIZE_BYTES in src/lib/documents/files.ts; DriveReadonly caps a
-- download at the same size). Uploads from a computer stay at 4 MB in the application (Vercel request limit).
--   * document_versions.file_size_bytes: at most 15 MB instead of 4 MB.
--   * Storage bucket nexus-documents: file_size_limit 15 MB (only where the Supabase storage schema exists).
-- Templates (document_template_versions) keep 4 MB: they are uploaded from a computer only.
-- No data changes, no new functions, no new rights.
begin;

alter table public.document_versions drop constraint if exists document_versions_file_size_bytes_check;
alter table public.document_versions add constraint document_versions_file_size_bytes_check
  check (file_size_bytes > 0 and file_size_bytes <= 15728640);

do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Supabase Storage schema not found: set file_size_limit of nexus-documents to 15728640 manually';
    return;
  end if;
  update storage.buckets set file_size_limit = 15728640 where id = 'nexus-documents';
end
$$;

commit;
