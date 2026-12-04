-- 202612040600: process templates for export and transfer, and receiving only for import shipments.
-- Synthetic data; rolled back.
\set ON_ERROR_STOP 1
begin;
\ir fixtures/source_integrity.sql
-- 1. One active default template for each type, with its stages.
do $$
declare v_export uuid; v_transfer uuid;
begin
  assert (select count(*) from public.process_templates where status = 'active' and is_default and shipment_type = 'export') = 1, 'one export template';
  assert (select count(*) from public.process_templates where status = 'active' and is_default and shipment_type = 'domestic_transfer') = 1, 'one transfer template';
  select id into v_export from public.process_templates where code = 'export_kz' and version = 1;
  select id into v_transfer from public.process_templates where code = 'transfer_kz' and version = 1;
  assert (select count(*) from public.shipment_stages where process_template_id = v_export) = 11, 'export stages';
  assert (select count(*) from public.shipment_stages where process_template_id = v_transfer) = 9, 'transfer stages';
  assert (select code from public.shipment_stages where process_template_id = v_export order by sequence_order desc limit 1) = 'closed';
  assert (select code from public.shipment_stages where process_template_id = v_transfer order by sequence_order desc limit 1) = 'closed';
  -- Receiving completes these codes automatically; a transfer must not look received through them.
  assert not exists (select 1 from public.shipment_stages where process_template_id in (v_export, v_transfer)
    and code in ('warehouse_receiving', 'quantity_check', 'batch_registration', 'putaway')), 'no import receiving stages';
  -- Every predecessor is a stage of the same template.
  assert not exists (select 1 from public.shipment_stages s cross join lateral unnest(s.predecessor_codes) p(code)
    where s.process_template_id in (v_export, v_transfer)
      and not exists (select 1 from public.shipment_stages o where o.process_template_id = s.process_template_id and o.code = p.code)), 'predecessors exist';
  -- Import is unchanged.
  assert (select count(*) from public.shipment_stages st join public.process_templates t on t.id = st.process_template_id where t.code = 'import_eu_kz') = 18, 'import stages unchanged';
end $$;

-- 2. An employee creates an export and a transfer; each gets its template and stage runs.
set role authenticated;
select set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000001', true);
do $$
declare a uuid; b uuid;
  route uuid := (select id from public.routes limit 1); cur uuid := (select id from public.currencies where code = 'EUR');
  wh uuid := (select id from public.warehouses where code = 'AKT');
begin
  a := public.create_shipment_with_stages('ET-1', 'export', null, 'eb100000-0000-4000-8000-000000000001', route, cur, wh, 'eb000000-0000-4000-8000-000000000001');
  b := public.create_shipment_with_stages(null, 'domestic_transfer', null, null, route, cur, wh, 'eb000000-0000-4000-8000-000000000001');
  assert (select t.code from public.shipments s join public.process_templates t on t.id = s.process_template_id where s.id = a) = 'export_kz';
  assert (select t.code from public.shipments s join public.process_templates t on t.id = s.process_template_id where s.id = b) = 'transfer_kz';
  assert (select count(*) from public.shipment_stage_runs where shipment_id = a) > 0, 'export stage runs';
  assert (select count(*) from public.shipment_stage_runs where shipment_id = b) > 0, 'transfer stage runs';
  perform set_config('test.export_shipment', a::text, true);
  perform set_config('test.transfer_shipment', b::text, true);
end $$;
reset role;

-- 3. Receiving only for import: a receipt of an export or a transfer is refused, an import one passes the guard.
do $$
declare v_wh uuid := (select id from public.warehouses where code = 'AKT'); v_transport uuid; v_shipment uuid; v_refused boolean;
begin
  foreach v_shipment in array array[current_setting('test.export_shipment')::uuid, current_setting('test.transfer_shipment')::uuid,
    'eb300000-0000-4000-8000-000000000001'::uuid]
  loop
    insert into public.shipment_transports(shipment_id, sequence_no) values (v_shipment, 9) returning id into v_transport;
    begin
      insert into public.shipment_transport_receipts(shipment_id, shipment_transport_id, warehouse_id, performed_by_name, received_by)
      values (v_shipment, v_transport, v_wh, 'Проверка', 'eb000000-0000-4000-8000-000000000001');
      v_refused := false;
    exception when sqlstate '22023' then
      assert sqlerrm like 'Приёмка на склад — только для импортной поставки%', sqlerrm;
      v_refused := true;
    end;
    assert v_refused, 'receipt of a non-import shipment is refused';
  end loop;
  -- The fixture shipment made an import: the guard lets its receipt through.
  update public.shipments set type = 'import', supplier_id = 'eb100000-0000-4000-8000-000000000002' where id = 'eb300000-0000-4000-8000-000000000002';
  insert into public.shipment_transports(shipment_id, sequence_no) values ('eb300000-0000-4000-8000-000000000002', 9) returning id into v_transport;
  insert into public.shipment_transport_receipts(shipment_id, shipment_transport_id, warehouse_id, performed_by_name, received_by)
  values ('eb300000-0000-4000-8000-000000000002', v_transport, v_wh, 'Проверка', 'eb000000-0000-4000-8000-000000000001');
end $$;
do $$begin
  assert not has_function_privilege('authenticated', 'private.guard_receipt_import_only()', 'execute');
end $$;
\echo export_transfer_process: all checks passed
rollback;
