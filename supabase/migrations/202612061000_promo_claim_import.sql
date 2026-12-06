-- Reading the chain's sales report from its file (2026-12-06), on top of the promotion results (202612051100).
-- The chains send their report (расшифровка) as an Excel file: their own export with a barcode, the pieces sold in
-- the promotion and the compensation they ask for each product. The application reads the file and passes the rows
-- here; this function finds each product by its barcode, keeps only the products of the promotion with a discount and
-- saves them as lines of the draft claim, exactly as if they had been typed in: the employee then checks the lines
-- against the discount and our shipments (promo_claims_of) and the Director approves the claim as before.
-- Every reading is recorded: the file's name and fingerprint, how many lines were saved and the rows that were not,
-- with the reason, so the employee sees what is left to add by hand.
begin;

create table if not exists public.promo_claim_imports (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.promo_claims(id) on delete restrict,
  file_name text not null check (length(file_name) between 1 and 255),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  sheet_name text check (sheet_name is null or length(sheet_name) <= 100),
  rows_read integer not null check (rows_read >= 0),
  lines_saved integer not null check (lines_saved >= 0),
  claimed_total numeric(14, 2) not null check (claimed_total >= 0),
  file_total numeric(14, 2) check (file_total is null or file_total >= 0),
  problems jsonb not null default '[]'::jsonb check (jsonb_typeof(problems) = 'array'),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists promo_claim_imports_claim_idx on public.promo_claim_imports(claim_id, created_at desc);
create index if not exists promo_claim_imports_created_by_idx on public.promo_claim_imports(created_by);

alter table public.promo_claim_imports enable row level security;
revoke all on public.promo_claim_imports from public, anon, authenticated, service_role;
grant select on public.promo_claim_imports to authenticated;
drop policy if exists "promo claim imports visible" on public.promo_claim_imports;
create policy "promo claim imports visible" on public.promo_claim_imports for select to authenticated
  using (exists (select 1 from public.promo_claims c where c.id = claim_id));

drop trigger if exists audit_promo_claim_imports_changes on public.promo_claim_imports;
create trigger audit_promo_claim_imports_changes after insert or update on public.promo_claim_imports
  for each row execute function private.write_access_audit();

-- p_rows: the product rows of the file, [{row, barcode, name, quantity, amount}], numbers as plain decimals.
-- p_skipped: rows the application could not read itself, [{row, name, reason}] (no barcode, unreadable numbers).
-- Problems of a row: no_barcode, bad_numbers, unknown_barcode (no product has it), box_barcode (the barcode of a box,
-- not of a piece), not_in_promo (the product is not in the promotion or has no discount). Several rows of one product
-- are added up. Lines of products that are not in the file stay as they were; a product in the file replaces its line.
create or replace function public.import_promo_claim_lines(p_claim_id uuid, p_file_name text, p_file_sha256 text, p_sheet_name text,
  p_rows jsonb, p_skipped jsonb, p_file_total numeric)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.promo_claims;
  v_judged jsonb;
  v_problems jsonb;
  v_saved integer;
  v_total numeric;
  v_id uuid;
begin
  perform private.require_trade_spend('manage');
  c := private.lock_draft_claim(p_claim_id);
  if p_file_name is null or length(btrim(p_file_name)) not between 1 and 255 then raise exception 'Не указано имя файла'; end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'Не указан отпечаток файла'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'В файле не нашли строк с товарами';
  end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'В файле больше 2000 строк с товарами — разделите его'; end if;
  if p_skipped is not null and (jsonb_typeof(p_skipped) <> 'array' or jsonb_array_length(p_skipped) > 2000) then
    raise exception 'Неверный список пропущенных строк';
  end if;
  if p_file_total is not null and (p_file_total < 0 or p_file_total >= 1e12) then raise exception 'Неверная итоговая сумма файла'; end if;

  with src as (
    select e.ord,
           case when (e.r ->> 'row') ~ '^[0-9]{1,7}$' then (e.r ->> 'row')::integer end as row_no,
           left(btrim(coalesce(e.r ->> 'barcode', '')), 32) as barcode,
           left(btrim(coalesce(e.r ->> 'name', '')), 300) as name,
           case when (e.r ->> 'quantity') ~ '^[0-9]{1,11}(\.[0-9]{1,6})?$' then round((e.r ->> 'quantity')::numeric, 3) end as quantity,
           case when (e.r ->> 'amount') ~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then round((e.r ->> 'amount')::numeric, 2) end as amount
      from jsonb_array_elements(p_rows) with ordinality as e(r, ord)
     where jsonb_typeof(e.r) = 'object'
  ), found as (
    select s.*,
           (select i.product_id from public.product_identifiers i
             where i.identifier_type in ('gtin', 'unit_barcode') and private.barcode_key(i.value) = private.barcode_key(s.barcode)
             limit 1) as product_id,
           exists (select 1 from public.product_identifiers i
                    where i.identifier_type = 'box_barcode' and private.barcode_key(i.value) = private.barcode_key(s.barcode)) as is_box
      from src s
  ), judged as (
    select f.*,
           case
             when f.barcode !~ '^[0-9]{8,14}$' then 'no_barcode'
             when f.quantity is null or f.quantity <= 0 or f.amount is null or f.amount <= 0 then 'bad_numbers'
             when f.product_id is null and f.is_box then 'box_barcode'
             when f.product_id is null then 'unknown_barcode'
             when not exists (select 1 from public.commercial_program_lines l
                               where l.commercial_program_id = c.commercial_program_id and l.product_id = f.product_id
                                 and coalesce(l.discount_pct, 0) > 0) then 'not_in_promo'
           end as problem
      from found f
  )
  select coalesce(jsonb_agg(jsonb_build_object('row', j.row_no, 'barcode', j.barcode, 'name', j.name,
           'quantity', j.quantity, 'amount', j.amount, 'product_id', j.product_id, 'problem', j.problem) order by j.ord), '[]'::jsonb)
    into v_judged from judged j;

  insert into public.promo_claim_lines(claim_id, product_id, quantity_pieces, claimed_amount)
  select c.id, (j ->> 'product_id')::uuid, sum((j ->> 'quantity')::numeric), sum((j ->> 'amount')::numeric)
    from jsonb_array_elements(v_judged) j
   where j ->> 'problem' is null
   group by (j ->> 'product_id')::uuid
  on conflict (claim_id, product_id) do update
    set quantity_pieces = excluded.quantity_pieces, claimed_amount = excluded.claimed_amount, updated_at = now();
  get diagnostics v_saved = row_count;

  select coalesce(sum((j ->> 'amount')::numeric), 0) into v_total from jsonb_array_elements(v_judged) j where j ->> 'problem' is null;

  -- At most 500 problem rows are kept: a file that bad is a wrong file, and the first rows show why.
  select coalesce(jsonb_agg(x.p order by x.n), '[]'::jsonb) into v_problems
    from (select p, n from (
            select jsonb_build_object('row', j ->> 'row', 'barcode', j ->> 'barcode', 'name', j ->> 'name',
                     'quantity', j ->> 'quantity', 'amount', j ->> 'amount', 'reason', j ->> 'problem') as p, k.n
              from jsonb_array_elements(v_judged) with ordinality as k(j, n)
             where j ->> 'problem' is not null
            union all
            select jsonb_build_object('row', case when (s ->> 'row') ~ '^[0-9]{1,7}$' then s ->> 'row' end,
                     'name', left(btrim(coalesce(s ->> 'name', '')), 300),
                     'reason', case when s ->> 'reason' in ('no_barcode', 'bad_numbers') then s ->> 'reason' else 'bad_numbers' end),
                   100000 + k.n
              from jsonb_array_elements(coalesce(p_skipped, '[]'::jsonb)) with ordinality as k(s, n)
             where jsonb_typeof(s) = 'object') all_problems
          order by n limit 500) x;

  insert into public.promo_claim_imports(claim_id, file_name, file_sha256, sheet_name, rows_read, lines_saved, claimed_total,
                                         file_total, problems, created_by)
  values (c.id, btrim(p_file_name), p_file_sha256, nullif(left(btrim(coalesce(p_sheet_name, '')), 100), ''),
          jsonb_array_length(p_rows) + coalesce(jsonb_array_length(p_skipped), 0), v_saved, v_total,
          round(p_file_total, 2), v_problems, auth.uid())
  returning id into v_id;
  update public.promo_claims set updated_at = now() where id = c.id;

  return jsonb_build_object('import_id', v_id, 'lines_saved', v_saved, 'claimed_total', v_total::text,
    'problems', jsonb_array_length(v_problems));
end $$;

revoke all on function public.import_promo_claim_lines(uuid, text, text, text, jsonb, jsonb, numeric) from public, anon, authenticated, service_role;
grant execute on function public.import_promo_claim_lines(uuid, text, text, text, jsonb, jsonb, numeric) to authenticated;

commit;
