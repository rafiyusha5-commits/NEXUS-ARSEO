-- Claude reading shipment documents (202612130300): every model call is a run of kind 'document' that spends money and
-- none of the day's questions; it needs the rights to send documents to OCR; a day's readings of an employee are capped.
-- Since 202612160200 the readings have a monthly budget of their own ($20), apart from the assistant's: neither can use
-- up the other, and an abandoned run is settled into the budget of its kind. Synthetic users only.
\set ON_ERROR_STOP 1
begin;
create schema if not exists tests;
create or replace function tests.dr_expect_error(p_sql text,p_pattern text) returns void language plpgsql as $$begin
 execute p_sql;raise exception 'expected error but statement succeeded: %',p_sql using errcode='P0099';
exception when sqlstate 'P0099' then raise;when others then if sqlerrm!~p_pattern then raise exception 'expected %, got %',p_pattern,sqlerrm using errcode='P0099';end if;end$$;
grant usage on schema tests to authenticated,service_role;
grant execute on function tests.dr_expect_error(text,text) to authenticated,service_role;

insert into auth.users(id,email,raw_user_meta_data) values
 ('bf570000-0000-4000-8000-000000000001','dr-logistics@test.local','{"full_name":"Reading employee"}'),
 ('bf570000-0000-4000-8000-000000000002','dr-norole@test.local','{"full_name":"No rights"}');
insert into public.user_roles(user_id,role_id) select 'bf570000-0000-4000-8000-000000000001'::uuid,r.id from public.app_roles r where r.code='logistics_specialist';
do $$begin
 assert (select document_monthly_budget_usd_micros=20000000 from public.agent_settings where id),'the readings get the owner''s $20';
end$$;
update public.agent_settings set daily_request_limit=1,monthly_budget_usd_micros=100000000,document_monthly_budget_usd_micros=100000000,
 max_run_reserve_usd_micros=600000;

do $$begin
 assert not has_function_privilege('authenticated','public.agent_reserve_document(uuid,bigint)','execute')
  and not has_function_privilege('anon','public.agent_reserve_document(uuid,bigint)','execute'),'employees cannot reserve a reading themselves';
 assert has_function_privilege('service_role','public.agent_reserve_document(uuid,bigint)','execute'),'the server reserves it';
end$$;

create temp table dr_runs(n int,run_id uuid,token text);
grant all on dr_runs to service_role;
create temp table dr_spent as select coalesce(m.spent_usd_micros,0) as spent,coalesce(m.input_tokens,0) as input,
 coalesce(m.document_spent_usd_micros,0) as doc,coalesce(m.document_input_tokens,0) as doc_input,coalesce(m.document_output_tokens,0) as doc_output
from (select 1) one left join public.agent_budget_months m on m.budget_month=date_trunc('month',private.agent_local_date())::date;
grant all on dr_spent to service_role;
set local role service_role;

-- 1. A reading spends money, not a question, and closes like any run with the provider's usage.
insert into dr_runs select 1,r.run_id,r.finish_token from public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',540000) r;
-- It returns no question and records no model steps or tools: refused before anything is stored.
select tests.dr_expect_error(format($q$select public.agent_finish_run('bf570000-0000-4000-8000-000000000001',%L,%L,'failed','AGENT_PROVIDER_ERROR',true,'anthropic','claude-sonnet-5-5',0,0,0,0,0,'[]')$q$,
 (select run_id from dr_runs where n=1),(select token from dr_runs where n=1)),'AGENT_BAD_REQUEST');
select tests.dr_expect_error(format($q$select public.agent_finish_run('bf570000-0000-4000-8000-000000000001',%L,%L,'completed',null,false,'anthropic','claude-sonnet-5-5',1,0,10,10,10,'[]')$q$,
 (select run_id from dr_runs where n=1),(select token from dr_runs where n=1)),'AGENT_BAD_REQUEST');
select public.agent_finish_run('bf570000-0000-4000-8000-000000000001',(select run_id from dr_runs where n=1),(select token from dr_runs where n=1),
 'completed',null,false,'anthropic','claude-sonnet-5-5',0,0,12000,900,33000,'[]');
reset role;
do $$begin
 assert (select kind='document' and channel='web' and status='completed' and cost_status='actual' and actual_usd_micros=33000
   and input_tokens=12000 and output_tokens=900 and provider='anthropic' and model='claude-sonnet-5-5' and question_excerpt is null
   and not request_refunded and steps=0 and tool_calls=0
   from public.agent_runs where id=(select run_id from dr_runs where n=1)),'closed with the reported usage';
 assert (select document_spent_usd_micros=(select doc from dr_spent)+33000
   and document_input_tokens=(select doc_input from dr_spent)+12000 and document_output_tokens=(select doc_output from dr_spent)+900
   from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date),
  'the money and tokens go into the readings'' budget';
 assert (select spent_usd_micros=(select spent from dr_spent) and input_tokens=(select input from dr_spent)
   from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date),
  'the assistant''s budget is not touched';
 assert coalesce((select requests_used from public.agent_usage_days where user_id='bf570000-0000-4000-8000-000000000001'),0)=0,
  'no question is taken';
end$$;

-- 2. Readings go on after the day's questions are used up (limit 1 here): they are not questions.
set local role service_role;
insert into dr_runs select 2,r.run_id,r.finish_token from public.agent_reserve_run('bf570000-0000-4000-8000-000000000001','web',null,272000) r;
select tests.dr_expect_error($q$select public.agent_reserve_run('bf570000-0000-4000-8000-000000000001','web',null,272000)$q$,'AGENT_DAILY_LIMIT');
insert into dr_runs select 3,r.run_id,r.finish_token from public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',20000) r;

-- 3. Who and how much: the OCR rights, a sane reservation, the run's and the month's limits.
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000002',20000)$q$,'AGENT_FORBIDDEN');
select tests.dr_expect_error($q$select public.agent_reserve_document(null,20000)$q$,'AGENT_FORBIDDEN');
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',0)$q$,'AGENT_BAD_REQUEST');
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',5000001)$q$,'AGENT_BAD_REQUEST');
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',600001)$q$,'AGENT_RUN_BUDGET_EXCEEDED');
reset role;
-- The readings' budget used up: no reading, while the assistant goes on with its own budget.
update public.agent_settings set daily_request_limit=100,monthly_budget_usd_micros=1000000000000,
 document_monthly_budget_usd_micros=(select document_spent_usd_micros from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date)
  +(select coalesce(sum(reserved_usd_micros),0) from public.agent_runs where status='running' and kind='document')+19999;
set local role service_role;
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',20000)$q$,'AGENT_MONTHLY_BUDGET');
insert into dr_runs select 4,r.run_id,r.finish_token from public.agent_reserve_run('bf570000-0000-4000-8000-000000000001','web',null,272000) r;
insert into dr_runs select 5,r.run_id,r.finish_token from public.agent_reserve_speech('bf570000-0000-4000-8000-000000000001',20000) r;
reset role;
-- The assistant's budget used up: no question and no voice recognition, while readings go on.
update public.agent_settings set document_monthly_budget_usd_micros=1000000000000,
 monthly_budget_usd_micros=(select spent_usd_micros from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date)
  +(select coalesce(sum(reserved_usd_micros),0) from public.agent_runs where status='running' and kind<>'document')+19999;
set local role service_role;
select tests.dr_expect_error($q$select public.agent_reserve_run('bf570000-0000-4000-8000-000000000001','web',null,20000)$q$,'AGENT_MONTHLY_BUDGET');
select tests.dr_expect_error($q$select public.agent_reserve_speech('bf570000-0000-4000-8000-000000000001',20000)$q$,'AGENT_MONTHLY_BUDGET');
insert into dr_runs select 6,r.run_id,r.finish_token from public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',20000) r;
reset role;
do $$begin
 assert (select count(*)=3 from dr_runs where n in (4,5,6)),'each kind reserved within its own budget';
end$$;

-- An abandoned run is settled into the budget of its own kind, whichever reservation finds it.
create temp table dr_before as select spent_usd_micros as spent,document_spent_usd_micros as doc
from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date;
insert into public.agent_runs(user_id,channel,kind,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash,created_at)
values
 ('bf570000-0000-4000-8000-000000000001','web','document',private.agent_local_date(),date_trunc('month',private.agent_local_date())::date,null,7000,
  encode(sha256(convert_to('dr-stale-document','UTF8')),'hex'),now()-interval '2 hours'),
 ('bf570000-0000-4000-8000-000000000001','web','question',private.agent_local_date(),date_trunc('month',private.agent_local_date())::date,null,5000,
  encode(sha256(convert_to('dr-stale-question','UTF8')),'hex'),now()-interval '2 hours');
set local role service_role;
insert into dr_runs select 7,r.run_id,r.finish_token from public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',20000) r;
reset role;
do $$begin
 assert (select count(*)=2 from public.agent_runs where reserved_usd_micros in (7000,5000) and status='failed'
   and error_code='AGENT_ABANDONED' and cost_status='estimated' and actual_usd_micros=reserved_usd_micros
   and user_id='bf570000-0000-4000-8000-000000000001'),'both abandoned runs are settled';
 assert (select spent_usd_micros=(select spent from dr_before)+5000 and document_spent_usd_micros=(select doc from dr_before)+7000
   from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date),
  'each into the budget of its kind';
end$$;

-- 4. A day's readings of an employee are capped at 300.
update public.agent_settings set monthly_budget_usd_micros=1000000000000,document_monthly_budget_usd_micros=1000000000000;
insert into public.agent_runs(user_id,channel,kind,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash,status,cost_status,actual_usd_micros,finished_at)
select 'bf570000-0000-4000-8000-000000000001','web','document',private.agent_local_date(),date_trunc('month',private.agent_local_date())::date,null,1,
 encode(sha256(convert_to(g::text,'UTF8')),'hex'),'completed','actual',1,now()
from generate_series(1,300-(select count(*)::int from public.agent_runs where user_id='bf570000-0000-4000-8000-000000000001'
 and usage_date=private.agent_local_date() and kind='document')) g;
set local role service_role;
select tests.dr_expect_error($q$select public.agent_reserve_document('bf570000-0000-4000-8000-000000000001',20000)$q$,'AGENT_DOCUMENT_LIMIT');
reset role;

-- 5. The table keeps the rule even outside the functions.
select tests.dr_expect_error($q$update public.agent_runs set request_refunded=true where id=(select run_id from dr_runs where n=3)$q$,'agent_runs_kind_check');
select tests.dr_expect_error($q$update public.agent_runs set steps=1 where id=(select run_id from dr_runs where n=3)$q$,'agent_runs_kind_check');
select tests.dr_expect_error($q$update public.agent_runs set kind='reading' where id=(select run_id from dr_runs where n=3)$q$,'agent_runs_kind_check');
rollback;
