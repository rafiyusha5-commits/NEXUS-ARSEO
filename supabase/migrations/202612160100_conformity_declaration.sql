-- «Декларация о соответствии» as its own document type (owner decision 16.12.2026: «это не сертификат, а именно
-- Декларация о соответствии»). Files named «ДС …» in a shipment's Drive folder are declarations of conformity issued by
-- a certification body; until now they were filed as «Макет стикера» by their «Стикеры» subfolder.
-- The declaration carries no requisites of a shipment: it is not read and not reconciled (reconcile.ts). It has a
-- validity period. No functions, no rights, no data of existing documents change: an employee retypes old files.
begin;

insert into public.document_types(code,name_ru,name_en,name_kk,category,is_required_by_default,has_validity_period,sort_order) values
 ('conformity_declaration','Декларация о соответствии','Declaration of conformity','Сәйкестік туралы декларация','quality',false,true,91)
on conflict(code) do nothing;

commit;
