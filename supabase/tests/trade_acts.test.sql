-- 202612061100: chains' acts of completed works read into payments to chains. An agent invoices for a chain it names
-- in the lines; a direct chain invoices itself. Synthetic parties and amounts; everything is rolled back.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('e4000000-0000-4000-8000-000000000004','acts-marketer@example.invalid','{"full_name":"Acts marketer"}'),
 ('e4000000-0000-4000-8000-000000000005','acts-nobody@example.invalid','{"full_name":"Acts nobody"}');
insert into public.user_roles(user_id,role_id) select 'e4000000-0000-4000-8000-000000000004',id from public.app_roles where code='marketer';
insert into public.counterparties(id,roles,legal_name,short_name,country,tax_id) values
 ('e4100000-0000-4000-8000-000000000001',array['customer'],'Товарищество с ограниченной ответственностью "Агент Тест"','Агент Тест','KZ','990000000017'),
 ('e4100000-0000-4000-8000-000000000002',array['customer'],'ТОО "Сеть Әлем"',null,'KZ','990000000024'),
 ('e4100000-0000-4000-8000-000000000003',array['customer'],'ТОО «Сеть Бета»',null,'KZ','990000000031');
insert into public.commercial_programs(id,name,kind,customer_id,version,starts_on,ends_on,status,approved_by,approved_at,created_by) values
 ('e4300000-0000-4000-8000-000000000001','Март Әлем','promotion','e4100000-0000-4000-8000-000000000002',1,'2026-03-05','2026-03-20','approved',
  'e4000000-0000-4000-8000-000000000004',now(),'e4000000-0000-4000-8000-000000000004'),
 ('e4300000-0000-4000-8000-000000000002','Апрель Әлем','promotion','e4100000-0000-4000-8000-000000000002',1,'2026-04-01','2026-04-10','approved',
  'e4000000-0000-4000-8000-000000000004',now(),'e4000000-0000-4000-8000-000000000004');

create temporary table e4(k text primary key,id uuid);
grant all on e4 to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql stable as $$ select id from e4 where k=p_key $$;
create function pg_temp.as_user(p_n int) returns void language sql as $$
 select set_config('request.jwt.claim.sub','e4000000-0000-4000-8000-00000000000'||p_n,true) $$;
create function pg_temp.fails(p_sql text,p_pattern text) returns void language plpgsql as $$
begin
 begin execute p_sql;exception when others then
  if sqlerrm !~* p_pattern then raise exception 'expected error matching %, got: %',p_pattern,sqlerrm;end if;return;
 end;
 raise exception 'expected an error matching %, but the statement succeeded',p_pattern;
end $$;
-- The agent's act: a retro bonus and a promotion of the chain «Сеть Әлем» (written «Сеть Алем»), and equipment rent for
-- a chain Nexus does not know.
create function pg_temp.agent_act(p_number text) returns jsonb language sql immutable as $$ select jsonb_build_object(
 'executor_bin','990000000017','executor_name','ТОО «Агент Тест»','number',p_number,'date','2026-04-21',
 'contract','№ 1 от 01.06.2025','total','1350.00','vat_total','186.20','lines',jsonb_build_array(
  jsonb_build_object('no',1,'description','Ретро бонус - февраль, ТОО "Сеть Алем"','amount','300.00','vat','41.38',
                     'kind','retro_bonus','period_start','2026-02-01','period_end','2026-02-28','chain','Сеть Алем'),
  jsonb_build_object('no',2,'description','Акционные услуги март, ТОО «Сеть Әлем»','amount','800.00','vat','110.34',
                     'kind','promo_bonus','period_start','2026-03-01','period_end','2026-03-31','chain','Сеть Әлем'),
  jsonb_build_object('no',3,'description','Аренда торгового оборудования март, ТОО «Сеть Гамма»','amount','250.00','vat','34.48',
                     'kind','marketing_payment','period_start','2026-03-01','period_end','2026-03-31','chain','Сеть Гамма'))) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 0. The name of a chain: legal form, case, Kazakh letters and Latin look-alikes do not matter.
do $$begin
 assert private.party_name_key('ТОО «Тестi Сауда»')=private.party_name_key('Товарищество с ограниченной ответственностью "Тесті Сауда"'),
   private.party_name_key('ТОО «Тестi Сауда»');
 assert private.party_name_key('ТОО Test E-commerce Kazakhstan')=private.party_name_key('TEST E-COMMERCE KAZAKHSTAN ТОО');
end $$;

select pg_temp.as_user(4);
set local role authenticated;

-- 1. The act is recorded once: the same file, or the same number and date from the same executor, is a duplicate.
do $$
declare r jsonb;
begin
 r := public.register_trade_act('agent-7001.pdf',repeat('a',64),pg_temp.agent_act('7001'));
 assert r->>'duplicate'='false','first reading: '||r::text;
 insert into e4 values('act',(r->>'act_id')::uuid);
 r := public.register_trade_act('agent-7001 (1).pdf',repeat('a',64),pg_temp.agent_act('7001'));
 assert r->>'duplicate'='true' and (r->>'act_id')::uuid=pg_temp.id('act'),'same file: '||r::text;
 r := public.register_trade_act('agent-7001-copy.pdf',repeat('b',64),pg_temp.agent_act('7001'));
 assert r->>'duplicate'='true' and (r->>'act_id')::uuid=pg_temp.id('act'),'same number and date: '||r::text;
 assert (select executor_id from public.trade_acts where id=pg_temp.id('act'))='e4100000-0000-4000-8000-000000000001','executor by BIN';
end $$;

-- 2. Suggestions: the chain named in the line (also written another way), else the executor; the promotions of that
-- customer over the period of a promo line.
do $$
declare a jsonb; l jsonb;
begin
 select x into a from jsonb_array_elements(public.trade_acts_open()) x where x->>'id'=pg_temp.id('act')::text;
 assert a->>'status'='new' and a->>'lines_total'='1350.00' and a->>'executor'='Агент Тест','act: '||a::text;
 l := a->'lines'->0;
 assert l->>'customer_id'='e4100000-0000-4000-8000-000000000002' and l->>'chain_found'='true','line 1: '||l::text;
 l := a->'lines'->1;
 assert l->>'customer_id'='e4100000-0000-4000-8000-000000000002' and jsonb_array_length(l->'promotions')=1
   and l->'promotions'->0->>'id'='e4300000-0000-4000-8000-000000000001','line 2: only the March promotion: '||l::text;
 l := a->'lines'->2;
 assert l->>'customer_id'='e4100000-0000-4000-8000-000000000001' and l->>'chain_found'='false','line 3: the executor: '||l::text;
end $$;

-- 3. Every line needs a decision; a promo bonus needs its promotion; nothing is created when a line fails.
select pg_temp.fails($q$select public.post_trade_act(pg_temp.id('act'),jsonb_build_array(jsonb_build_object(
  'line_id',(select id from public.trade_act_lines where act_id=pg_temp.id('act') and line_no=1),'kind','skip')))$q$,'Не решено.*строкой 2');
select pg_temp.fails($q$select public.post_trade_act(pg_temp.id('act'),(select jsonb_agg(jsonb_build_object('line_id',id,
  'customer_id','e4100000-0000-4000-8000-000000000002','kind',kind,'period_start',period_start,'period_end',period_end)) from public.trade_act_lines
  where act_id=pg_temp.id('act')))$q$,'Строка 2: Выберите промо');
do $$begin assert not exists (select 1 from public.trade_payments where document_number='7001'),'nothing was created'; end $$;

-- 4. Posted: two draft payments with the act's number, date and line; the third line is left out.
do $$
declare n integer; p public.trade_payments;
begin
 n := public.post_trade_act(pg_temp.id('act'),(select jsonb_agg(jsonb_build_object('line_id',id,
   'customer_id',case when line_no=3 then null else 'e4100000-0000-4000-8000-000000000002' end,
   'kind',case when line_no=3 then 'skip' else kind end,'period_start',period_start,'period_end',period_end,
   'program_id',case when line_no=2 then 'e4300000-0000-4000-8000-000000000001' end)) from public.trade_act_lines where act_id=pg_temp.id('act')));
 assert n=2,'payments: '||n;
 select * into p from public.trade_payments where id=(select trade_payment_id from public.trade_act_lines where act_id=pg_temp.id('act') and line_no=2);
 assert p.kind='promo_bonus' and p.status='draft' and p.amount=800 and p.amount_includes_vat and p.document_number='7001'
   and p.document_date='2026-04-21' and p.commercial_program_id='e4300000-0000-4000-8000-000000000001'
   and p.customer_id='e4100000-0000-4000-8000-000000000002' and p.note like 'Акт ТОО «Агент Тест» № 7001 от 21.04.2026, строка 2:%','payment: '||row_to_json(p)::text;
 assert (select decision from public.trade_act_lines where act_id=pg_temp.id('act') and line_no=3)='skipped';
 assert (select status from public.trade_acts where id=pg_temp.id('act'))='posted';
end $$;
select pg_temp.fails($q$select public.post_trade_act(pg_temp.id('act'),'[]'::jsonb)$q$,'уже разобран');
select pg_temp.fails($q$select public.dismiss_trade_act(pg_temp.id('act'),'ошибка')$q$,'только неразобранный');

-- 5. A direct chain's act set aside with a reason may be read again.
do $$
declare r jsonb;
begin
 r := public.register_trade_act('beta.pdf',repeat('c',64),jsonb_build_object('executor_bin','990000000031','executor_name','ТОО «Сеть Бета»',
   'number','П-1','date','2026-02-28','lines',jsonb_build_array(jsonb_build_object('no',1,'description','Ретро-бонус','amount','100.00','vat','13.79',
   'kind','retro_bonus','period_start','2026-02-01','period_end','2026-02-28'))));
 perform public.dismiss_trade_act((r->>'act_id')::uuid,'Внесено вручную');
 r := public.register_trade_act('beta.pdf',repeat('c',64),jsonb_build_object('executor_bin','990000000031','executor_name','ТОО «Сеть Бета»',
   'number','П-1','date','2026-02-28','lines',jsonb_build_array(jsonb_build_object('no',1,'description','Ретро-бонус','amount','100.00','vat','13.79',
   'kind','retro_bonus','period_start','2026-02-01','period_end','2026-02-28'))));
 assert r->>'duplicate'='false','read again after being set aside: '||r::text;
end $$;
select pg_temp.fails($q$select public.register_trade_act('x.pdf',repeat('d',64),jsonb_build_object('executor_bin','123','number','1','date','2026-01-01','lines','[]'::jsonb))$q$,'БИН');
reset role;

-- 6. Only those who keep trade spend.
select pg_temp.as_user(5);
set local role authenticated;
select pg_temp.fails($q$select public.register_trade_act('x.pdf',repeat('e',64),pg_temp.agent_act('9'))$q$,'Нет права');
select pg_temp.fails($q$select public.trade_acts_open()$q$,'Нет доступа');
do $$begin assert not exists (select 1 from public.trade_acts),'acts are not visible without trade spend'; end $$;
reset role;

rollback;
\echo trade_acts: all checks passed
