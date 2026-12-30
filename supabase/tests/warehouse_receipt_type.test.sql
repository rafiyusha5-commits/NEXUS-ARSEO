-- «Лист приёмки» (202612310100): its own active document type; the weights and pallets of the warehouse's sheet are not
-- a document of the cargo for the agent «Сверка».
\set ON_ERROR_STOP 1
begin;
do $$
begin
  assert exists(select 1 from public.document_types where code='warehouse_receipt' and name_ru='Лист приёмки'
    and category='shipping' and is_active and not has_validity_period and not is_required_by_default), 'receiving sheet type';
  assert (select count(*) from public.document_types where name_ru='Лист приёмки')=1, 'one receiving sheet type';
  assert not private.document_check_speaks_of_cargo('warehouse_receipt', 'other'), 'the sheet of the warehouse is not compared with the cargo';
  assert private.document_check_speaks_of_cargo('cmr', 'waybill'), 'the documents of the cargo are';
end $$;
rollback;
