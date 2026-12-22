-- Stages move by the documents of a shipment (owner request 20.12.2026: «этап менялся сам по мере поступления в Nexus
-- документов»; the table of document → stage and «двигай этап как загружен» approved by the owner).
--
-- When a document is linked to a shipment or one of its vehicles (upload, Drive import, a link added in the card) or its
-- type is changed, the stage it speaks of becomes current and the stages before it are completed:
--   import_eu_kz: invoice, packing list   → «documents_check» (stages 1–4 completed);
--                 transport order          → «transport_preparation»;
--                 CMR                      → «in_transit» («dispatched» of the vehicle completed);
--                 customs declaration      → «customs_clearance».
-- Rules:
--   * forward only: a pending or started stage is completed, a pending target stage is started; a stage completed,
--     blocked, skipped or not applicable is never changed; nothing moves back when a document is removed;
--   * by vehicle: a document of a vehicle moves the shipment-wide stages and that vehicle's stages; a document of the
--     whole shipment moves the vehicle stages only when the shipment has one vehicle;
--   * shipments on hold, cancelled, closed or locked are not touched;
--   * every change is in the stage history with the reason «Автоматически: загружен документ «…» № …», by the employee
--     who linked the document;
--   * a failure to move a stage never stops the upload: it is reported as a warning and the stages stay as they were.
-- Open shipments are recalculated once by their current documents (end of this file).
begin;

-- 1. The stage a document type makes current, by process template (codes of shipment_stages and document_types).
create or replace function private.document_stage_target(p_template text, p_document_type text)
returns text language sql immutable set search_path='' as $$
  select case p_template
    when 'import_eu_kz' then case p_document_type
      when 'invoice' then 'documents_check'
      when 'packing_list' then 'documents_check'
      when 'transport_order' then 'transport_preparation'
      when 'cmr' then 'in_transit'
      when 'customs_declaration' then 'customs_clearance'
    end
  end
$$;

-- 2. Move the stages of one shipment by one linked document. Returns the number of stage runs changed.
create or replace function private.advance_stages_by_document(p_document uuid, p_entity_type text, p_entity_id uuid, p_actor uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  v_shipment uuid; v_transport uuid; v_type text; v_type_name text; v_number text; v_template text; v_target integer;
  v_actor uuid := coalesce((select auth.uid()), p_actor); v_reason text; v_status text; v_changed integer := 0; r record;
begin
  if p_entity_type = 'shipment' then
    v_shipment := p_entity_id;
  elsif p_entity_type = 'shipment_transport' then
    select t.shipment_id, t.id into v_shipment, v_transport from public.shipment_transports t where t.id = p_entity_id and t.status <> 'cancelled';
  end if;
  if v_shipment is null or v_actor is null then return 0; end if;
  select dt.code, dt.name_ru, nullif(btrim(d.document_number), '') into v_type, v_type_name, v_number
    from public.documents d join public.document_types dt on dt.id = d.document_type_id
   where d.id = p_document and d.archived_at is null and d.status <> 'rejected';
  if v_type is null then return 0; end if;
  select pt.code into v_template from public.shipments s join public.process_templates pt on pt.id = s.process_template_id
   where s.id = v_shipment and not s.is_locked and s.status not in ('on_hold', 'cancelled', 'closed');
  select st.sequence_order into v_target from public.shipments s join public.shipment_stages st on st.process_template_id = s.process_template_id
   where s.id = v_shipment and st.code = private.document_stage_target(v_template, v_type);
  if v_target is null then return 0; end if;
  -- A document of the whole shipment speaks of a vehicle only when there is one.
  if v_transport is null then
    select case when count(*) = 1 then (array_agg(t.id))[1] end into v_transport
      from public.shipment_transports t where t.shipment_id = v_shipment and t.status <> 'cancelled';
  end if;
  v_reason := 'Автоматически: загружен документ «' || v_type_name || '»' || coalesce(' № ' || v_number, '');
  for r in
    select run.id, run.status, st.sequence_order
      from public.shipment_stage_runs run join public.shipment_stages st on st.id = run.stage_id
     where run.shipment_id = v_shipment and st.sequence_order <= v_target
       and (run.shipment_transport_id is null or run.shipment_transport_id = v_transport)
       and (run.status = 'pending' or (run.status = 'in_progress' and st.sequence_order < v_target))
     order by st.sequence_order
       for update of run
  loop
    v_status := case when r.sequence_order < v_target then 'completed' else 'in_progress' end;
    update public.shipment_stage_runs set status = v_status, status_reason = v_reason,
        started_at = coalesce(started_at, now()), completed_at = case when v_status = 'completed' then now() end, updated_at = now()
     where id = r.id;
    insert into public.shipment_stage_history(stage_run_id, shipment_id, from_status, to_status, changed_by, reason)
    values (r.id, v_shipment, r.status, v_status, v_actor, v_reason);
    v_changed := v_changed + 1;
  end loop;
  if v_changed > 0 then
    -- The leading stage and the shipment status, as change_shipment_stage_status sets them.
    update public.shipments sh set
      leading_stage_id = (select r2.stage_id from public.shipment_stage_runs r2 join public.shipment_stages st on st.id = r2.stage_id
                           where r2.shipment_id = v_shipment and r2.is_required and r2.status not in ('completed', 'skipped', 'not_applicable')
                           order by st.sequence_order limit 1),
      status = coalesce((select st.status_category from public.shipment_stage_runs r2 join public.shipment_stages st on st.id = r2.stage_id
                          where r2.shipment_id = v_shipment and r2.is_required and r2.status not in ('completed', 'skipped', 'not_applicable')
                          order by st.sequence_order limit 1), 'closed'),
      updated_at = now()
     where sh.id = v_shipment;
  end if;
  return v_changed;
end $$;

-- 3. The same, never failing: the document is uploaded even when its stages cannot move (an error in a stage or
--    shipment check); the stages then stay as they were and the error is a warning in the database log.
create or replace function private.advance_stages_safely(p_document uuid, p_entity_type text, p_entity_id uuid, p_actor uuid)
returns integer language plpgsql security definer set search_path='' as $$
begin
  return private.advance_stages_by_document(p_document, p_entity_type, p_entity_id, p_actor);
exception when others then
  raise warning 'Этап поставки не изменён по документу %: %', p_document, sqlerrm;
  return 0;
end $$;

create or replace function private.document_link_moves_stages()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.advance_stages_safely(new.document_id, new.entity_type, new.entity_id, new.created_by);
  return null;
end $$;

create or replace function private.document_type_moves_stages()
returns trigger language plpgsql security definer set search_path='' as $$
declare l record;
begin
  for l in select dl.entity_type, dl.entity_id from public.document_links dl
            where dl.document_id = new.id and dl.removed_at is null and dl.entity_type in ('shipment', 'shipment_transport')
  loop
    perform private.advance_stages_safely(new.id, l.entity_type, l.entity_id, new.uploaded_by);
  end loop;
  return null;
end $$;

drop trigger if exists document_link_moves_stages on public.document_links;
create trigger document_link_moves_stages after insert or update of entity_type, entity_id, removed_at on public.document_links
  for each row when (new.removed_at is null and new.entity_type in ('shipment', 'shipment_transport'))
  execute function private.document_link_moves_stages();
drop trigger if exists document_type_moves_stages on public.documents;
create trigger document_type_moves_stages after update of document_type_id on public.documents
  for each row when (old.document_type_id is distinct from new.document_type_id and new.archived_at is null)
  execute function private.document_type_moves_stages();

-- 4. All documents of one shipment, in the order they were linked: the one-time recalculation below.
create or replace function private.advance_stages_by_shipment_documents(p_shipment uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare l record; v_changed integer := 0;
begin
  for l in select dl.document_id, dl.entity_type, dl.entity_id, coalesce(dl.created_by, d.uploaded_by) as actor
             from public.document_links dl join public.documents d on d.id = dl.document_id
            where dl.removed_at is null
              and ((dl.entity_type = 'shipment' and dl.entity_id = p_shipment)
                or (dl.entity_type = 'shipment_transport' and dl.entity_id in (select t.id from public.shipment_transports t where t.shipment_id = p_shipment)))
            order by dl.created_at, dl.id
  loop
    v_changed := v_changed + private.advance_stages_safely(l.document_id, l.entity_type, l.entity_id, l.actor);
  end loop;
  return v_changed;
end $$;

revoke all on function private.document_stage_target(text, text) from public, anon, authenticated, service_role;
revoke all on function private.advance_stages_by_document(uuid, text, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.advance_stages_safely(uuid, text, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.document_link_moves_stages() from public, anon, authenticated, service_role;
revoke all on function private.document_type_moves_stages() from public, anon, authenticated, service_role;
revoke all on function private.advance_stages_by_shipment_documents(uuid) from public, anon, authenticated, service_role;

-- 5. Open shipments once, by the documents they already have.
do $$
declare s record; v_changed integer;
begin
  for s in select sh.id, sh.shipment_number from public.shipments sh
            where not sh.is_locked and sh.status not in ('on_hold', 'cancelled', 'closed') order by sh.created_at
  loop
    v_changed := private.advance_stages_by_shipment_documents(s.id);
    if v_changed > 0 then raise notice 'Поставка %: этапов изменено по документам: %', s.shipment_number, v_changed; end if;
  end loop;
end $$;

commit;
