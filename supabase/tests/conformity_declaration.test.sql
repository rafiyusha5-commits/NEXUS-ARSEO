-- «Декларация о соответствии» (202612160100): its own active document type, next to «Сертификат».
\set ON_ERROR_STOP 1
do $$
begin
  assert exists(select 1 from public.document_types where code='conformity_declaration' and name_ru='Декларация о соответствии'
    and category='quality' and is_active and has_validity_period and not is_required_by_default), 'declaration of conformity type';
  assert (select count(*) from public.document_types where name_ru='Декларация о соответствии')=1, 'one declaration type';
end $$;
