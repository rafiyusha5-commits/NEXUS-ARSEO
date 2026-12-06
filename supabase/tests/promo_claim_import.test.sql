-- 202612061000: reading the chain's report file into a draft claim. Промо on product A (10 %) and product B (no discount)
-- for Сеть Альфа; product C is not in it. The file's rows, as the application passes them, are matched by barcode;
-- several rows of one product are added up; everything else comes back as a problem with its reason. Everything is
-- rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('e3000000-0000-4000-8000-000000000004','import-marketer@example.invalid','{"full_name":"Import marketer"}'),
 ('e3000000-0000-4000-8000-000000000005','import-nobody@example.invalid','{"full_name":"Import nobody"}');
insert into public.user_roles(user_id,role_id) select 'e3000000-0000-4000-8000-000000000004',id from public.app_roles where code='marketer';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('e3100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'Import supplier','FI','E3-SUP'),
 ('e3100000-0000-4000-8000-000000000011',array['customer'],'Сеть Альфа','KZ','E3-C1');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('e3200000-0000-4000-8000-000000000001','E3-A','{"ru":"Товар A"}','e3100000-0000-4000-8000-000000000001','active'),
 ('e3200000-0000-4000-8000-000000000002','E3-B','{"ru":"Товар B"}','e3100000-0000-4000-8000-000000000001','active'),
 ('e3200000-0000-4000-8000-000000000003','E3-C','{"ru":"Товар C"}','e3100000-0000-4000-8000-000000000001','active');
insert into public.product_identifiers(product_id,identifier_type,value) values
 ('e3200000-0000-4000-8000-000000000001','gtin','4600000000015'),
 ('e3200000-0000-4000-8000-000000000001','box_barcode','4600000000091'),
 ('e3200000-0000-4000-8000-000000000002','unit_barcode','4600000000022'),
 ('e3200000-0000-4000-8000-000000000003','gtin','4600000000039');
insert into public.commercial_programs(id,name,kind,customer_id,version,starts_on,ends_on,status,approved_by,approved_at,created_by) values
 ('e3300000-0000-4000-8000-000000000001','Промо Альфа','promotion','e3100000-0000-4000-8000-000000000011',1,current_date-6,current_date+7,'approved',
  'e3000000-0000-4000-8000-000000000004',now(),'e3000000-0000-4000-8000-000000000004');
insert into public.commercial_program_lines(commercial_program_id,product_id,planned_quantity,promo_uplift_quantity,uom,discount_pct) values
 ('e3300000-0000-4000-8000-000000000001','e3200000-0000-4000-8000-000000000001',50,20,'piece',10),
 ('e3300000-0000-4000-8000-000000000001','e3200000-0000-4000-8000-000000000002',50,20,'piece',0);

create temporary table e3(k text primary key,id uuid);
grant all on e3 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from e3 where k=p_key $$;
create function pg_temp.as_user(p_n int) returns void language sql as $$
 select set_config('request.jwt.claim.sub','e3000000-0000-4000-8000-00000000000'||p_n,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
-- The rows of the test file.
create function pg_temp.file_rows() returns jsonb language sql immutable as $$ select '[
  {"row":8,"barcode":"4600000000015","name":"A, магазин 1","quantity":"10","amount":"1000"},
  {"row":9,"barcode":"04600000000015","name":"A, магазин 2","quantity":"5","amount":"500.004"},
  {"row":10,"barcode":"4600000000022","name":"B без скидки","quantity":"3","amount":"90"},
  {"row":11,"barcode":"4600000000039","name":"C не в промо","quantity":"2","amount":"60"},
  {"row":12,"barcode":"4600000000107","name":"чужой товар","quantity":"1","amount":"10"},
  {"row":13,"barcode":"4600000000091","name":"A коробкой","quantity":"1","amount":"100"},
  {"row":14,"barcode":"4600000000015","name":"A без суммы","quantity":"1","amount":"много"},
  {"row":15,"barcode":"8.68E+12","name":"A с испорченным кодом","quantity":"1","amount":"10"}
]'::jsonb $$;
grant execute on all functions in schema pg_temp to authenticated;

select pg_temp.as_user(4);
set local role authenticated;
insert into e3 values('claim',public.create_promo_claim('e3300000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000011','РШ-1',current_date,null));

-- 1. The file goes into the draft: A from rows 8 and 9 (the second with leading zero, the GTIN form) -> 15 pieces,
-- 1000 + 500.00 = 1500.00; six rows come back with their reasons, and the application's own skipped row too.
do $$
declare r jsonb; i public.promo_claim_imports; l public.promo_claim_lines;
begin
 r := public.import_promo_claim_lines(pg_temp.id('claim'),'report.xlsx',repeat('a',64),'Лист1',pg_temp.file_rows(),
   '[{"row":20,"name":"Без кода","reason":"no_barcode"}]'::jsonb,1770);
 assert r->>'lines_saved'='1' and r->>'claimed_total'='1500.00' and r->>'problems'='7','result: '||r::text;
 select * into l from public.promo_claim_lines where claim_id=pg_temp.id('claim');
 assert l.product_id='e3200000-0000-4000-8000-000000000001' and l.quantity_pieces=15 and l.claimed_amount=1500,'line: '||row_to_json(l)::text;
 select * into i from public.promo_claim_imports where claim_id=pg_temp.id('claim');
 assert i.rows_read=9 and i.lines_saved=1 and i.claimed_total=1500 and i.file_total=1770 and i.sheet_name='Лист1','import: '||row_to_json(i)::text;
 assert (select jsonb_agg(p->>'reason' order by ord) from jsonb_array_elements(i.problems) with ordinality as x(p,ord))
   ='["not_in_promo","not_in_promo","unknown_barcode","box_barcode","bad_numbers","no_barcode","no_barcode"]'::jsonb,
   'reasons: '||i.problems::text;
 assert i.problems->0->>'row'='10' and i.problems->6->>'row'='20' and i.problems->6->>'name'='Без кода','problem rows: '||i.problems::text;
end $$;

-- 2. A corrected file replaces the line of A, it does not add to it; the claim check sees it as a typed-in line.
select public.import_promo_claim_lines(pg_temp.id('claim'),'report-v2.xlsx',repeat('b',64),null,
  '[{"row":2,"barcode":"4600000000015","name":"A","quantity":"12","amount":"1200"}]'::jsonb,null,null);
do $$
declare c jsonb := public.promo_claims_of('e3300000-0000-4000-8000-000000000001')->0;
begin
 assert c->>'claimed'='1200.00' and jsonb_array_length(c->'lines')=1 and c->'lines'->0->>'quantity_pieces'='12.000','claim: '||c::text;
 assert (select count(*) from public.promo_claim_imports where claim_id=pg_temp.id('claim'))=2;
end $$;

-- 3. Refused: a file without product rows, a broken fingerprint, more than 2000 rows; nothing is recorded then.
select pg_temp.fails($q$select public.import_promo_claim_lines(pg_temp.id('claim'),'x.xlsx',repeat('a',64),null,'[]'::jsonb,null,null)$q$,'не нашли строк');
select pg_temp.fails($q$select public.import_promo_claim_lines(pg_temp.id('claim'),'x.xlsx','abc',null,pg_temp.file_rows(),null,null)$q$,'отпечаток');
select pg_temp.fails($q$select public.import_promo_claim_lines(pg_temp.id('claim'),'x.xlsx',repeat('a',64),null,
  (select jsonb_agg(jsonb_build_object('row',g,'barcode','4600000000015','quantity','1','amount','1')) from generate_series(1,2001) g),null,null)$q$,'больше 2000');
do $$begin assert (select count(*) from public.promo_claim_imports where claim_id=pg_temp.id('claim'))=2; end $$;
reset role;

-- 4. Only those who keep trade spend, and only into a draft.
select pg_temp.as_user(5);
set local role authenticated;
select pg_temp.fails($q$select public.import_promo_claim_lines('e3000000-0000-4000-8000-0000000000ff','x.xlsx',repeat('a',64),null,pg_temp.file_rows(),null,null)$q$,'Нет права');
do $$begin assert not exists (select 1 from public.promo_claim_imports), 'imports are not visible without trade spend'; end $$;
reset role;
select pg_temp.as_user(4);
set local role authenticated;
select public.cancel_promo_claim(pg_temp.id('claim'),'Сеть прислала новую');
select pg_temp.fails($q$select public.import_promo_claim_lines(pg_temp.id('claim'),'x.xlsx',repeat('a',64),null,pg_temp.file_rows(),null,null)$q$,'только черновик');
reset role;

rollback;
\echo promo_claim_import: all checks passed
