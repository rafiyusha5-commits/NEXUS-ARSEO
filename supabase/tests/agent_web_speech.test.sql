-- Voice question in the web assistant (202612050600): a recognition is a run of its own that spends money from the
-- monthly budget but none of the day's questions; a day's recognitions are capped; nothing returns a question.
\set ON_ERROR_STOP 1
begin;
create schema if not exists tests;
create or replace function tests.ws_expect_error(p_sql text,p_pattern text) returns void language plpgsql as $$begin
 execute p_sql;raise exception 'expected error but statement succeeded: %',p_sql using errcode='P0099';
exception when sqlstate 'P0099' then raise;when others then if sqlerrm!~p_pattern then raise exception 'expected %, got %',p_pattern,sqlerrm using errcode='P0099';end if;end$$;
grant usage on schema tests to authenticated,service_role;
grant execute on function tests.ws_expect_error(text,text) to authenticated,service_role;

insert into auth.users(id,email,raw_user_meta_data) values
 ('bf560000-0000-4000-8000-000000000001','ws-employee@test.local','{"full_name":"Voice employee"}'),
 ('bf560000-0000-4000-8000-000000000002','ws-other@test.local','{"full_name":"Other employee"}'),
 ('bf560000-0000-4000-8000-000000000003','ws-norole@test.local','{"full_name":"No assistant"}');
insert into public.user_roles(user_id,role_id) select u.id::uuid,r.id from (values
 ('bf560000-0000-4000-8000-000000000001','logistics_specialist'),('bf560000-0000-4000-8000-000000000002','logistics_specialist'))u(id,code)
 join public.app_roles r on r.code=u.code;
update public.agent_settings set daily_request_limit=3,monthly_budget_usd_micros=100000000,max_run_reserve_usd_micros=300000;

do $$begin
 assert not has_function_privilege('authenticated','public.agent_reserve_speech(uuid,bigint)','execute')
  and not has_function_privilege('anon','public.agent_reserve_speech(uuid,bigint)','execute'),'employees cannot reserve a recognition themselves';
 assert has_function_privilege('service_role','public.agent_reserve_speech(uuid,bigint)','execute'),'the server reserves it';
 assert not exists(select 1 from public.agent_runs where kind<>'question'),'existing runs are questions';
 assert has_column_privilege('authenticated','public.agent_runs','kind','select'),'the kind is readable like the rest of the trace';
end$$;

create temp table ws_runs(n int,run_id uuid,token text);
grant all on ws_runs to service_role;
set local role service_role;

-- 1. A recognition spends money, not a question, and closes like any run.
insert into ws_runs select 1,r.run_id,r.finish_token from public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000) r;
reset role;
do $$begin
 assert (select kind='speech' and channel='web' and status='running' and reserved_usd_micros=20000 and question_excerpt is null
   from public.agent_runs where id=(select run_id from ws_runs where n=1)),'a running recognition of the web assistant';
 assert coalesce((select requests_used from public.agent_usage_days where user_id='bf560000-0000-4000-8000-000000000001'),0)=0,
  'no question is taken by the reservation';
end$$;
create temp table ws_spent as select spent_usd_micros from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date;
grant all on ws_spent to service_role;
set local role service_role;
-- It returns no question and records no model steps: refused before anything is stored.
select tests.ws_expect_error(format($q$select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',%L,%L,'failed','AGENT_SPEECH_ERROR',true,'openai','gpt-4o-mini-transcribe',0,0,0,0,20000,'[]')$q$,
 (select run_id from ws_runs where n=1),(select token from ws_runs where n=1)),'AGENT_BAD_REQUEST');
select tests.ws_expect_error(format($q$select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',%L,%L,'completed',null,false,'openai','gpt-4o-mini-transcribe',1,0,0,0,300,'[]')$q$,
 (select run_id from ws_runs where n=1),(select token from ws_runs where n=1)),'AGENT_BAD_REQUEST');
select tests.ws_expect_error(format($q$select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',%L,%L,'completed',null,false,'openai','gpt-4o-mini-transcribe',0,2,0,0,300,'[]')$q$,
 (select run_id from ws_runs where n=1),(select token from ws_runs where n=1)),'AGENT_BAD_REQUEST');
select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',(select run_id from ws_runs where n=1),(select token from ws_runs where n=1),
 'completed',null,false,'openai','gpt-4o-mini-transcribe',0,0,0,0,3125,
 '[{"name":"speech_to_text","params":{"duration_seconds":12.5},"rows":0,"truncated":false,"ms":900}]');
reset role;
do $$begin
 assert (select status='completed' and cost_status='actual' and actual_usd_micros=3125 and not request_refunded and steps=0 and tool_calls=0
   and model='gpt-4o-mini-transcribe' and tools->0->>'name'='speech_to_text'
   from public.agent_runs where id=(select run_id from ws_runs where n=1)),'closed with the reported money';
 assert (select spent_usd_micros from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date)
   =(select spent_usd_micros from ws_spent)+3125,'the money goes into the monthly budget';
 assert coalesce((select requests_used from public.agent_usage_days where user_id='bf560000-0000-4000-8000-000000000001'),0)=0,
  'still no question taken';
end$$;

-- 2. The question sent afterwards takes one question, as any question does.
set local role service_role;
insert into ws_runs select 2,r.run_id,r.finish_token from public.agent_reserve_run('bf560000-0000-4000-8000-000000000001','web',null,272000) r;
select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',(select run_id from ws_runs where n=2),(select token from ws_runs where n=2),
 'completed',null,false,'openai','gpt-5.6-terra',1,0,1000,100,1750,'[]');
reset role;
do $$begin
 assert (select requests_used from public.agent_usage_days where user_id='bf560000-0000-4000-8000-000000000001' and usage_date=private.agent_local_date())=1,
  'a voice question costs one question';
 assert (select kind from public.agent_runs where id=(select run_id from ws_runs where n=2))='question','a question run stays a question';
end$$;

-- 3. A day's recognitions are capped at the day's question limit (3 here), failed ones included.
set local role service_role;
insert into ws_runs select 3,r.run_id,r.finish_token from public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000) r;
select public.agent_finish_run('bf560000-0000-4000-8000-000000000001',(select run_id from ws_runs where n=3),(select token from ws_runs where n=3),
 'failed','AGENT_SPEECH_ERROR',false,'openai','gpt-4o-mini-transcribe',0,0,0,0,20000,'[]');
insert into ws_runs select 4,r.run_id,r.finish_token from public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000) r;
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000)$q$,'AGENT_SPEECH_LIMIT');
-- Another employee has recognitions of their own.
insert into ws_runs select 5,r.run_id,r.finish_token from public.agent_reserve_speech('bf560000-0000-4000-8000-000000000002',20000) r;
-- With no question left today nothing is recognized.
insert into ws_runs select 6,r.run_id,r.finish_token from public.agent_reserve_run('bf560000-0000-4000-8000-000000000002','web',null,272000) r;
insert into ws_runs select 7,r.run_id,r.finish_token from public.agent_reserve_run('bf560000-0000-4000-8000-000000000002','web',null,272000) r;
insert into ws_runs select 8,r.run_id,r.finish_token from public.agent_reserve_run('bf560000-0000-4000-8000-000000000002','web',null,272000) r;
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000002',20000)$q$,'AGENT_DAILY_LIMIT');

-- 4. Who and how much: agent.use, a recognition-sized reservation, the run's and the month's limits.
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000003',20000)$q$,'AGENT_FORBIDDEN');
select tests.ws_expect_error($q$select public.agent_reserve_speech(null,20000)$q$,'AGENT_FORBIDDEN');
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',0)$q$,'AGENT_BAD_REQUEST');
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',100001)$q$,'AGENT_BAD_REQUEST');
reset role;
update public.agent_settings set daily_request_limit=10,max_run_reserve_usd_micros=10000;
set local role service_role;
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000)$q$,'AGENT_RUN_BUDGET_EXCEEDED');
reset role;
update public.agent_settings set max_run_reserve_usd_micros=300000,
 monthly_budget_usd_micros=(select spent_usd_micros from public.agent_budget_months where budget_month=date_trunc('month',private.agent_local_date())::date)
  +(select coalesce(sum(reserved_usd_micros),0) from public.agent_runs where status='running')+19999;
set local role service_role;
select tests.ws_expect_error($q$select public.agent_reserve_speech('bf560000-0000-4000-8000-000000000001',20000)$q$,'AGENT_MONTHLY_BUDGET');
reset role;

-- 5. The table keeps the rule even outside the functions.
select tests.ws_expect_error($q$update public.agent_runs set request_refunded=true where id=(select run_id from ws_runs where n=3)$q$,'agent_runs_kind_check');
select tests.ws_expect_error($q$update public.agent_runs set channel='telegram' where id=(select run_id from ws_runs where n=4)$q$,'agent_runs_kind_check');

-- 6. Employees see their recognitions in their own trace, with the kind.
set local role authenticated;
select set_config('request.jwt.claim.sub','bf560000-0000-4000-8000-000000000001',true);
do $$begin
 assert (select count(*) from public.agent_runs where kind='speech')=3,'own recognitions';
 assert (select count(*) from public.agent_runs where user_id<>'bf560000-0000-4000-8000-000000000001')=0,'nobody else''s';
end$$;
reset role;
rollback;
