-- Shipment numbers by type (owner rafiyusha5-commits, 30.11.2026): IMP- for an import, EXP- for an export, TRF- for a
-- move inside Kazakhstan, each type with its own yearly counter: IMP-2026-0042, EXP-2026-0001, TRF-2026-0001.
-- The shipments numbered NAR-… keep their year and serial under the prefix of their type (NAR-2026-0041 →
-- IMP-2026-0041); the former number stays in previous_number, so a search finds a shipment by its old number too.
-- Text that already names the old number (document titles and files, notifications, tasks, order notes, the audit
-- log, archives) is history and is not rewritten. The project code (AB-12 …) is unchanged.
begin;

alter table public.shipments add column if not exists previous_number text
  check (previous_number is null or length(previous_number) between 1 and 40);
comment on column public.shipments.previous_number is 'Номер поставки до 30.11.2026 (NAR-…); по нему поставка находится поиском';

create or replace function private.shipment_number_prefix(p_type text) returns text
language sql immutable set search_path = '' as $$
  select case p_type when 'import' then 'IMP' when 'export' then 'EXP' when 'domestic_transfer' then 'TRF' end
$$;
revoke all on function private.shipment_number_prefix(text) from public, anon, authenticated, service_role;

-- 202610270100 with the number prefix of the type and a counter (and lock) per prefix and year.
create or replace function public.create_shipment_with_stages(
  p_project_code text,p_type text,p_supplier_id uuid,p_customer_id uuid,p_route_id uuid,
  p_currency_id uuid,p_warehouse_id uuid,p_responsible_user_id uuid,p_planned_ready_date date default null,p_planned_arrival_date date default null
) returns uuid language plpgsql security definer set search_path='' set timezone='Asia/Almaty' as $$
declare v_template uuid; v_shipment uuid; v_number text; v_year text; v_serial text; v_prefix text;
begin
  if not private.can_write_shipments('create') then raise exception 'Недостаточно прав для создания поставки'; end if;
  if p_type not in ('import','export','domestic_transfer') then raise exception 'Некорректный тип поставки'; end if;
  if not private.is_active_employee(p_responsible_user_id) then raise exception 'Ответственный сотрудник не найден или неактивен'; end if;
  v_year := to_char(current_date,'YYYY');
  v_prefix := private.shipment_number_prefix(p_type);
  perform pg_advisory_xact_lock(hashtext('nexus_shipment_number_' || v_prefix || '_' || v_year));
  select id into v_template from public.process_templates where status='active' and is_default and (shipment_type=p_type or shipment_type is null) order by version desc limit 1;
  if v_template is null then raise exception 'Активный шаблон процесса не найден'; end if;
  if to_regclass('private.operational_archives') is null then
    select (coalesce(max(substring(shipment_number from '^' || v_prefix || '-' || v_year || '-([0-9]+)$')::numeric),0)+1)::text
      into v_serial from public.shipments;
  else
    select (coalesce(max(substring(shipment_number from '^' || v_prefix || '-' || v_year || '-([0-9]+)$')::numeric),0)+1)::text
      into v_serial from (
        select shipment_number from public.shipments
        union all
        select entry->>'shipment_number' from private.operational_archives a
          cross join lateral jsonb_array_elements(coalesce(a.records->'shipments','[]'::jsonb)) entry
      ) occupied_numbers;
  end if;
  v_number := v_prefix || '-' || v_year || '-' || lpad(v_serial,greatest(4,length(v_serial)),'0');
  insert into public.shipments(shipment_number,project_code,type,supplier_id,customer_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,planned_ready_date,planned_arrival_date,created_by)
  values(v_number,nullif(trim(p_project_code),''),p_type,p_supplier_id,p_customer_id,p_route_id,v_template,p_currency_id,p_warehouse_id,p_responsible_user_id,p_planned_ready_date,p_planned_arrival_date,(select auth.uid())) returning id into v_shipment;
  insert into public.shipment_stage_runs(shipment_id,stage_id,is_required,status,responsible_user_id,status_reason)
  select v_shipment,s.id,s.requirement='required',case when s.requirement='conditional' then 'not_applicable' else 'pending' end,p_responsible_user_id,
    case when s.requirement='conditional' then 'Будет активирован при выполнении условия' end
  from public.shipment_stages s where s.process_template_id=v_template and s.is_active;
  update public.shipments set leading_stage_id=(select id from public.shipment_stages where process_template_id=v_template and sequence_order=1) where id=v_shipment;
  return v_shipment;
end $$;


-- The existing NAR-… numbers: same year and serial, the prefix of the type. Run again it changes nothing: a renamed
-- shipment has no NAR number. Returns how many shipments were renamed.
create or replace function private.rename_nar_shipment_numbers() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  update public.shipments
     set previous_number = shipment_number,
         shipment_number = private.shipment_number_prefix(type) || substring(shipment_number from 4),
         updated_at = now()
   where shipment_number ~ '^NAR-[0-9]{4}-[0-9]+$';
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function private.rename_nar_shipment_numbers() from public, anon, authenticated, service_role;
select private.rename_nar_shipment_numbers();

notify pgrst, 'reload schema';
commit;
