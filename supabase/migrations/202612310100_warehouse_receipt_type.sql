-- «Лист приёмки» as its own document type (owner request 30.12.2026: «это документ приемки на складе»). The sheet the
-- warehouse checks by hand while it unloads a truck was filed as «Прочий документ». Its lines fill in the receiving form
-- of the truck (src/lib/shipments/receiving-prefill.ts); the goods still get into stock only by the receipt itself.
-- Its pallets and weights are the warehouse's own record: private.document_check_speaks_of_cargo does not name the type,
-- so the agent «Сверка» does not compare them with the cargo. No functions, no rights, no data of existing documents
-- change: an employee retypes old files with ✎. Safe to repeat.
begin;

insert into public.document_types(code,name_ru,name_en,name_kk,category,is_required_by_default,has_validity_period,sort_order) values
 ('warehouse_receipt','Лист приёмки','Warehouse receiving sheet','Қабылдау парағы','shipping',false,false,75)
on conflict(code) do nothing;

commit;
