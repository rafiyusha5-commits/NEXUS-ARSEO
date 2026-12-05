-- Read-only diagnostic: how often shipment source documents could not be read, by month, file type and size.
-- Audit 2026-12-03, Ж7 (PR №166): pdf-parse got files as a Buffer, and pdf.js 1.10 then read the wrong bytes of PDFs
-- smaller than half of Node's Buffer.poolSize — 32 KB in Node 24, 4 KB in Node 22. If the server ran on Node 24, small
-- PDFs failed with "Не удалось прочитать файл"; this query shows whether that happened and which sources to read again.
--
-- Reads only counts, sizes, statuses and identifiers: never document text, extracted fields, file names or people.
-- Error messages are mapped to fixed codes, so a message with other text is shown as "other", not printed.
-- Run with: psql -X -f supabase/tools/source-extraction-failures.sql  (as a role that may read the two tables).
begin transaction read only;

\echo 'Sources by month (Kazakhstan time), file type, size and outcome'
with source as (
  select
    to_char(e.updated_at at time zone 'Asia/Almaty', 'YYYY-MM') as month,
    case v.mime_type when 'application/pdf' then 'pdf' when 'image/jpeg' then 'image' when 'image/png' then 'image'
      when 'text/csv' then 'csv' when 'application/vnd.ms-excel' then 'xls' else 'docx/xlsx' end as kind,
    case when v.file_size_bytes < 4096 then '1: < 4 KB' when v.file_size_bytes < 32768 then '2: 4–32 KB'
      else '3: ≥ 32 KB' end as size,
    case
      when e.status in ('extracted', 'needs_review', 'confirmed') then 'read'
      when e.status in ('pending', 'superseded') then e.status
      when e.error_message like 'Не удалось прочитать файл%' then 'failed: unreadable'
      when e.error_message = 'Реквизиты не распознаны автоматически' then 'failed: no fields found'
      when e.extractor_version = 'ocr-precheck' then 'failed: before recognition'
      else 'failed: other'
    end as outcome
  from public.shipment_source_extractions e
  join public.document_versions v on v.id = e.document_version_id
)
select month, kind, size, outcome, count(*) as sources
from source
group by month, kind, size, outcome
order by month, kind, size, outcome;

\echo 'Unreadable PDFs under 32 KB that are still the current version: read them again after PR №166'
select s.shipment_number, e.shipment_id, e.document_id, e.document_version_id, v.file_size_bytes,
  to_char(e.updated_at at time zone 'Asia/Almaty', 'YYYY-MM-DD HH24:MI') as failed_at
from public.shipment_source_extractions e
join public.document_versions v on v.id = e.document_version_id
join public.shipments s on s.id = e.shipment_id
where e.status = 'failed'
  and e.error_message like 'Не удалось прочитать файл%'
  and v.mime_type = 'application/pdf'
  and v.file_size_bytes < 32768
  and v.is_current
order by e.updated_at desc
limit 500;

rollback;
