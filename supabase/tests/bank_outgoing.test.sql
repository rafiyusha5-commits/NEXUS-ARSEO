-- 202612071100: payments out of a bank statement into payables; 202612100100: goods payments only with purchase prices.
-- Synthetic data only; everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('bc100000-0000-4000-8000-000000000001','bank-out-accountant@example.invalid','{"full_name":"Bank out accountant"}'),
 ('bc100000-0000-4000-8000-000000000002','bank-out-noprices@example.invalid','{"full_name":"Accountant without purchase prices"}'),
 ('bc100000-0000-4000-8000-000000000003','bank-out-marketer@example.invalid','{"full_name":"Marketer"}'),
 ('bc100000-0000-4000-8000-000000000004','bank-out-director@example.invalid','{"full_name":"Director who sets up the shipment"}');
insert into public.user_roles(user_id,role_id) select u.id,r.id from (values
 ('bc100000-0000-4000-8000-000000000001'::uuid,'accountant'),('bc100000-0000-4000-8000-000000000002'::uuid,'accountant'),
 ('bc100000-0000-4000-8000-000000000003'::uuid,'marketer'),('bc100000-0000-4000-8000-000000000004'::uuid,'director')) u(id,code) join public.app_roles r on r.code=u.code;
insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by)
 select 'bc100000-0000-4000-8000-000000000002',id,'deny','No purchase prices','bc100000-0000-4000-8000-000000000001'
 from public.permissions where code='prices.purchase.view';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('bc110000-0000-4000-8000-000000000001',array['carrier'],'Синтетический перевозчик','KZ','880000000035'),
 ('bc110000-0000-4000-8000-000000000002',array['manufacturer','supplier'],'Синтетический поставщик','KZ','880000000077'),
 ('bc110000-0000-4000-8000-000000000003',array['carrier'],'Двойник А','KZ','880000000099'),
 ('bc110000-0000-4000-8000-000000000004',array['carrier'],'Двойник Б','KZ','8800 0000 0099');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('bc140000-0000-4000-8000-000000000001','BC1-A','{"ru":"Товар выписки"}','bc110000-0000-4000-8000-000000000002','active');
-- Documents of the expenses (as uploaded by the accountant: uploaded_by is the session's user).
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000001',true);
insert into public.documents(id,document_type_id,title,document_number,document_date,uploaded_by) values
 ('bc150000-0000-4000-8000-000000000001',(select id from public.document_types where code='invoice'),'Счёт перевозчика №41','41',current_date-3,'bc100000-0000-4000-8000-000000000001'),
 ('bc150000-0000-4000-8000-000000000002',(select id from public.document_types where code='invoice'),'Счёт перевозчика №40','40',current_date-5,'bc100000-0000-4000-8000-000000000001');
create temporary table bc1(k text primary key,id uuid);
grant all on bc1 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from bc1 where k=p_key $$;
create function pg_temp.cur(p_code text) returns uuid language sql stable as $$ select id from public.currencies where code=p_code $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
-- A statement's payments out as the server sends them (identity: date and time, № док, direction, amount).
create function pg_temp.op(p_doc text,p_amount numeric,p_bin text,p_purpose text,p_time text default '13:20') returns jsonb language sql as $$
 select jsonb_build_object('operation_id',format('%sT%s|%s|out|%s',current_date-1,p_time,p_doc,to_char(p_amount,'FM999999990.00')),
  'date',current_date-1,'time',p_time,'posting_date',current_date-1,'doc_number',p_doc,'amount',p_amount,'knp','819','purpose',p_purpose,
  'recipient_name','Получатель','recipient_bin',p_bin,'recipient_bic','SYNBKZKX','recipient_account','KZ00999SYNTCR00000001') $$;
create function pg_temp.statement(p_file text,p_operations jsonb) returns jsonb language sql as $$
 select jsonb_build_object('bank','Alatau City Bank','account','KZ00999SYNTTB00000001','currency','KZT','owner_bin','990000000099',
  'file_name',p_file||'.pdf','file_sha256',encode(sha256(convert_to(p_file,'UTF8')),'hex'),'operations',p_operations) $$;
-- Payments and expenses are read through the definer (the tables themselves are not granted to sessions).
create function pg_temp.pay(p_id uuid) returns public.payments language sql stable security definer as $$ select * from public.payments where id=p_id $$;
create function pg_temp.expense(p_key text) returns public.expenses language sql stable security definer as $$ select * from public.expenses where id=(select id from bc1 where k=p_key) $$;
create function pg_temp.bank_payments() returns bigint language sql stable security definer as $$ select count(*) from public.payments where note like 'Выписка%' $$;
create function pg_temp.applications(p_key text) returns bigint language sql stable security definer as $$ select count(*) from public.payment_applications where expense_id=(select id from bc1 where k=p_key) $$;
create function pg_temp.review() returns jsonb language sql stable as $$ select public.bank_outgoing_review(200) $$;
create function pg_temp.line_id(p_doc text) returns uuid language sql stable security definer as $$ select id from public.bank_outgoing_lines where doc_number=p_doc $$;
create function pg_temp.line(p_doc text) returns jsonb language sql stable as $$
 select x from jsonb_array_elements(pg_temp.review()) x where x->>'doc_number'=p_doc $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Expenses of the carrier in KZT: invoice №41 for 275 000 (allocated), invoice №40 for 120 000, a third one of 80 000
-- without a document; goods of the supplier for 500 000. The director sets up the shipment, the accountant pays.
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000004',true);
set local role authenticated;
do $$
declare v_ship uuid;v_t uuid;
begin
 v_ship:=public.create_shipment_with_stages('BC1-SHIP','import','bc110000-0000-4000-8000-000000000002',null,
  (select id from public.routes where status='active' order by created_at limit 1),pg_temp.cur('KZT'),
  (select id from public.warehouses where status='active' and not is_virtual order by code limit 1),auth.uid(),current_date,current_date+14);
 perform public.add_shipment_transport(v_ship,null,null,null,null);
 select id into v_t from public.shipment_transports where shipment_id=v_ship;
 perform public.allocate_shipment_item(public.create_shipment_item(v_ship,'bc140000-0000-4000-8000-000000000001','piece',100,10,pg_temp.cur('KZT')),v_t,100);
 insert into bc1 values
  ('f41',public.create_expense(v_ship,'transport','bc110000-0000-4000-8000-000000000001',275000,pg_temp.cur('KZT'),current_date-3,false,'bc150000-0000-4000-8000-000000000001','Перевозка Караганда-Алматы')),
  ('f40',public.create_expense(v_ship,'transport','bc110000-0000-4000-8000-000000000001',120000,pg_temp.cur('KZT'),current_date-5,false,'bc150000-0000-4000-8000-000000000002','Перевозка по РК')),
  ('f80',public.create_expense(v_ship,'transport','bc110000-0000-4000-8000-000000000001',80000,pg_temp.cur('KZT'),current_date-4,false,null,'Перевозка без счёта')),
  ('f300',public.create_expense(v_ship,'transport','bc110000-0000-4000-8000-000000000001',300000,pg_temp.cur('KZT'),current_date-7,false,null,'Перевозка без документа')),
  ('goods',public.create_expense(v_ship,'goods_cost','bc110000-0000-4000-8000-000000000002',500000,pg_temp.cur('KZT'),current_date-6,false,null,'Товар'));
 perform public.confirm_expense(pg_temp.id(k)) from unnest(array['f41','f40','f80','f300','goods']) k;
 perform public.allocate_expense(pg_temp.id('f41'),'by_quantity',pg_temp.cur('KZT'));
end $$;
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000001',true);
-- A payment entered by hand before the statement: 80 000 to the carrier for the expense without a document.
insert into bc1 values('manual',public.record_expense_payment(gen_random_uuid(),pg_temp.id('f80'),80000,current_date-2,null,'Оплачено вручную'));

-- 1. Loading. Only those who pay; the same or an overlapping statement adds nothing; a payment to the owner is own.
do $$declare r jsonb;begin
 r:=public.import_bank_outgoing(pg_temp.statement('day',jsonb_build_array(
  pg_temp.op('2041',275000,'880000000035','Оплата за грузоперевозки Караганда-Алматы согл счета №41 от '||to_char(current_date-3,'DD.MM.YYYY')),
  pg_temp.op('2042',80000,'880000000035','Оплата за перевозку по РК','13:25'),
  pg_temp.op('2043',500000,'880000000077','Оплата за товар по инвойсу №7','14:00'),
  pg_temp.op('2044',1000000,'990000000099','Перевод на депозит','14:30'),
  pg_temp.op('2045',3000,'880000000099','Оплата услуг','15:00'),
  pg_temp.op('2046',18450,'770000000258','Оплата за услуги нотариальные согл АВР №73','16:45'))));
 assert r=jsonb_build_object('new',6,'duplicates',0,'own',1),r::text;
 r:=public.import_bank_outgoing(pg_temp.statement('overlap',jsonb_build_array(
  pg_temp.op('2041',275000,'880000000035','Оплата за грузоперевозки, другой перенос строк'),pg_temp.op('2050',150000,'880000000035','Оплата по счёту №40','17:00'))));
 assert r=jsonb_build_object('new',1,'duplicates',1,'own',0),r::text;
 assert (select count(*)=7 from public.bank_outgoing_lines),'seven payments out';
 assert (select status='ignored' and category='own' and note like 'Свои счета%' and resolved_by=auth.uid() from public.bank_outgoing_lines where doc_number='2044'),'own at once';
 assert pg_temp.bank_payments()=0,'loading pays nothing';
end $$;

-- 2. What Nexus proposes.
do $$declare l jsonb;begin
 assert jsonb_array_length(pg_temp.review())=6,'six lines wait (own is decided)';
 -- Invoice №41 named in the purpose and equal to the remainder: first, above the expense without a document.
 l:=pg_temp.line('2041');
 assert l->'payee'->>'name'='Синтетический перевозчик',l::text;
 assert l->'candidates'->0->>'expense_id'=pg_temp.id('f41')::text and (l->'candidates'->0->>'number_found')::boolean
   and (l->'candidates'->0->>'exact')::boolean and l->'candidates'->0->>'document_number'='41',l::text;
 assert exists(select 1 from jsonb_array_elements(l->'candidates') c where c->>'expense_id'=pg_temp.id('f300')::text and not (c->>'number_found')::boolean),
   'the expense without a document is proposed after it';
 assert jsonb_array_length(l->'existing')=0;
 -- The 80 000 was already paid by hand: it is offered for linking, and the paid expense is no longer a candidate.
 l:=pg_temp.line('2042');
 assert l->'existing'->0->>'id'=pg_temp.id('manual')::text,l::text;
 assert not exists(select 1 from jsonb_array_elements(l->'candidates') c where c->>'expense_id'=pg_temp.id('f80')::text),'paid expense not proposed';
 -- 150 000 against invoice №40 of 120 000: found by number, ranked above invoice №41 and the expense without a
 -- document even though it does not fit.
 l:=pg_temp.line('2050');
 assert l->'candidates'->0->>'expense_id'=pg_temp.id('f40')::text and (l->'candidates'->0->>'number_found')::boolean
   and not (l->'candidates'->0->>'fits')::boolean,l::text;
 -- Two counterparties with the same BIN: no recipient is guessed. A BIN not in the directory: no recipient.
 l:=pg_temp.line('2045'); assert l->'payee'='null'::jsonb and (l->>'payee_ambiguous')::boolean,l::text;
 l:=pg_temp.line('2046'); assert l->'payee'='null'::jsonb and not (l->>'payee_ambiguous')::boolean and jsonb_array_length(l->'candidates')=0,l::text;
 -- The supplier's goods are proposed to those who see purchase prices.
 l:=pg_temp.line('2043'); assert l->'candidates'->0->>'expense_id'=pg_temp.id('goods')::text,l::text;
end $$;

-- 3. Decisions.
do $$declare v_payment uuid;begin
 -- Pay invoice №41 from the line: one payment of the whole amount on the date it left the account; the line's id is the request.
 v_payment:=public.pay_expense_from_bank_line((pg_temp.line('2041')->>'id')::uuid,pg_temp.id('f41'));
 assert (select p.amount=275000 and p.paid_on=current_date-1 and p.payee_counterparty_id='bc110000-0000-4000-8000-000000000001'
   and p.note like 'Выписка Alatau City Bank: п/п № 2041 от %' and p.request_id=l.id
   from public.bank_outgoing_lines l, pg_temp.pay(l.payment_id) p where l.doc_number='2041' and l.payment_id=v_payment),'payment from the line';
 assert (pg_temp.expense('f41')).status='paid','allocated and fully paid';
 perform pg_temp.fails(format('select public.pay_expense_from_bank_line(%L,%L)',(select id from public.bank_outgoing_lines where doc_number='2041'),pg_temp.id('f41')),'уже разнесено');
 -- More than the remainder of invoice №40, an expense of another recipient: refused, nothing paid.
 perform pg_temp.fails(format('select public.pay_expense_from_bank_line(%L,%L)',(pg_temp.line('2050')->>'id'),pg_temp.id('f40')),'больше остатка');
 perform pg_temp.fails(format('select public.pay_expense_from_bank_line(%L,%L)',(pg_temp.line('2043')->>'id'),pg_temp.id('f40')),'другого получателя');
 perform pg_temp.fails(format('select public.pay_expense_from_bank_line(%L,%L)',(pg_temp.line('2046')->>'id'),pg_temp.id('f40')),'не найден в справочнике');
 -- 150 000 as an advance for services, to be set off in payables against several invoices.
 v_payment:=public.advance_from_bank_line((pg_temp.line('2050')->>'id')::uuid,'services');
 assert (select kind='advance' and advance_for='services' and amount=150000 from pg_temp.pay(v_payment)),'advance from the line';
 -- Link the 80 000 to the payment entered by hand: nothing new is paid.
 perform public.link_bank_line_to_payment((pg_temp.line('2042')->>'id')::uuid,pg_temp.id('manual'));
 assert (select status='paid' and linked_existing and payment_id=pg_temp.id('manual') from public.bank_outgoing_lines where doc_number='2042'),'linked';
 assert pg_temp.applications('f80')=1,'still one payment of the expense';
 perform pg_temp.fails(format('select public.link_bank_line_to_payment(%L,%L)',(pg_temp.line('2045')->>'id'),pg_temp.id('manual')),'другого получателя');
 -- Not an expense of Nexus: «other» needs a reason; a mark is undone, a payment is not.
 perform pg_temp.fails(format('select public.ignore_bank_outgoing_line(%L,%L,%L)',(pg_temp.line('2046')->>'id'),'other',''),'что это за списание');
 perform public.ignore_bank_outgoing_line((pg_temp.line('2046')->>'id')::uuid,'other','Нотариус, не расход поставки');
 perform public.reset_bank_outgoing_line((select id from public.bank_outgoing_lines where doc_number='2046'));
 assert (select status='unmatched' and category is null from public.bank_outgoing_lines where doc_number='2046'),'mark undone';
 perform pg_temp.fails(format('select public.reset_bank_outgoing_line(%L)',(select id from public.bank_outgoing_lines where doc_number='2041')),'не отменить');
end $$;

-- 4. Without purchase prices (a personal deny over the accountant's role, 202612100100): a payment to a goods supplier
-- is not seen — neither in the table nor in the review — and cannot be decided; the other lines are seen as before.
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000002',true);
do $$begin
 assert pg_temp.line('2043') is null,'the payment to the supplier is not in the review';
 assert jsonb_array_length(pg_temp.review())=2,'the review shows the other two open lines (2045, 2046)';
 assert not exists(select 1 from public.bank_outgoing_lines where doc_number='2043'),'nor in the table';
 assert (select count(*)=6 from public.bank_outgoing_lines),'paid transport, the advance for services, own and open lines are seen';
 assert not private.bank_outgoing_line_visible(null,'880000000077') and private.bank_outgoing_line_visible(null,'880000000035'),'by recipient';
 perform pg_temp.fails(format('select public.pay_expense_from_bank_line(%L,%L)',pg_temp.line_id('2043'),pg_temp.id('goods')),'не найдено');
 perform pg_temp.fails(format('select public.advance_from_bank_line(%L,%L)',pg_temp.line_id('2043'),'goods'),'не найдено');
 perform pg_temp.fails(format('select public.advance_from_bank_line(%L,%L)',pg_temp.line_id('2043'),'services'),'не найдено');
 perform pg_temp.fails(format('select public.ignore_bank_outgoing_line(%L,%L,null)',pg_temp.line_id('2043'),'tax'),'не найдено');
end $$;

-- 5. Decided lines: a payment for goods is hidden by the payment itself, whoever the recipient; a payment to the supplier
-- for services stays seen; a mark on a supplier's line is hidden and cannot be undone without purchase prices.
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000001',true);
do $$declare r jsonb;begin
 assert pg_temp.line('2043')->'candidates'->0->>'expense_id'=pg_temp.id('goods')::text,'with purchase prices the goods are proposed';
 r:=public.import_bank_outgoing(pg_temp.statement('supplier',jsonb_build_array(
  pg_temp.op('2061',120000,'880000000077','Оплата услуг поставщика по акту №3','10:00'),
  pg_temp.op('2062',200000,'880000000077','Предоплата за товар по инвойсу №8','10:10'),
  pg_temp.op('2063',5000,'880000000077','Ошибочный платёж','10:20'),
  pg_temp.op('2064',70000,'880000000035','Предоплата за товар через перевозчика','10:30'))));
 assert r=jsonb_build_object('new',4,'duplicates',0,'own',0),r::text;
 perform public.pay_expense_from_bank_line(pg_temp.line_id('2043'),pg_temp.id('goods'));
 perform public.advance_from_bank_line(pg_temp.line_id('2061'),'services');
 perform public.advance_from_bank_line(pg_temp.line_id('2062'),'goods');
 perform public.ignore_bank_outgoing_line(pg_temp.line_id('2063'),'other','Вернут, ошибка в реквизитах');
 perform public.advance_from_bank_line(pg_temp.line_id('2064'),'goods');
 assert (select count(*)=11 from public.bank_outgoing_lines),'the accountant with purchase prices sees every line';
end $$;
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000002',true);
do $$begin
 assert exists(select 1 from public.bank_outgoing_lines where doc_number='2061' and status='paid'),'services of the supplier are seen';
 assert not exists(select 1 from public.bank_outgoing_lines where doc_number in ('2043','2062','2063','2064')),
   'paid for goods (an expense or an advance, even to a carrier) and the supplier''s marked line are not seen';
 assert (select count(*)=7 from public.bank_outgoing_lines),'six seen before and the payment for services';
 perform pg_temp.fails(format('select public.reset_bank_outgoing_line(%L)',pg_temp.line_id('2063')),'не найдено');
 assert (select status='ignored' from public.bank_outgoing_lines l where l.id=pg_temp.line_id('2063')) is null,'still hidden';
end $$;
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000003',true);
do $$begin
 assert not exists(select 1 from public.bank_outgoing_lines),'marketer sees no lines';
 perform pg_temp.fails('select public.bank_outgoing_review(10)','Нет доступа');
 perform pg_temp.fails($q$select public.import_bank_outgoing(pg_temp.statement('m',jsonb_build_array(pg_temp.op('1',1,'880000000035','x'))))$q$,'Нет права');
 perform pg_temp.fails(format('select public.ignore_bank_outgoing_line(%L,%L,null)',(select id from bc1 where k='f41'),'tax'),'Нет права');
end $$;
select set_config('request.jwt.claim.sub','bc100000-0000-4000-8000-000000000001',true);
select pg_temp.fails($q$update public.bank_outgoing_lines set status='ignored'$q$,'permission denied');
select pg_temp.fails($q$insert into public.bank_outgoing_lines(operation_key) values (repeat('a',64))$q$,'permission denied');
reset role;
rollback;
\echo 'bank_outgoing: all checks passed'
