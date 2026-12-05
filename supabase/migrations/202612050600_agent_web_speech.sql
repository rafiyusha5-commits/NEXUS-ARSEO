-- Voice question in the web assistant, 2026-12-05 (owner decision, docs/ai-assistant.md «Вопрос голосом»).
-- The employee records a question; Nexus has it transcribed and puts the text into the question field to check and
-- send. The recognition is a run of its own, kind 'speech':
-- * its money goes into the monthly budget like any run (reserved first, the provider's usage at the finish);
-- * it does not use one of the day's questions: the question sent afterwards does, so a voice question costs one;
-- * a day's recognitions are capped at the day's question limit, so they cannot spend the budget without bound;
-- * nothing about it is ever returned as a question (no refund), and it records no model steps or tool calls.
-- agent_finish_run is the definition of 202609275400 with the speech checks added; agent_reserve_run is unchanged.
-- No data changes: every existing run is a question.
begin;

alter table public.agent_runs add column if not exists kind text not null default 'question';
do $$begin
 if not exists(select 1 from pg_constraint where conname='agent_runs_kind_check' and conrelid='public.agent_runs'::regclass) then
  alter table public.agent_runs add constraint agent_runs_kind_check check(kind in ('question','speech')
   and (kind='question' or (channel='web' and not request_refunded and steps=0 and tool_calls=0)));
 end if;
end$$;
create index if not exists agent_runs_speech_day_idx on public.agent_runs(user_id,usage_date) where kind='speech';
grant select(kind) on public.agent_runs to authenticated;
comment on column public.agent_runs.kind is
 'question: a question to the assistant (one of the day''s questions); speech: a recognition of a recorded question in the web assistant (money only).';

create or replace function public.agent_reserve_speech(p_user_id uuid,p_reserve_usd_micros bigint)
returns table(run_id uuid,finish_token text)
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=p_user_id;s public.agent_settings%rowtype;
 v_day date:=private.agent_local_date();v_month date;v_used integer;v_speech integer;v_spent bigint;v_active bigint;v_settled bigint;v_token text;v_id uuid;
begin
 -- Active internal employee holding agent.use, as for a question.
 if v_user is null or not private.user_has_permission(v_user,'agent.use') then raise exception 'AGENT_FORBIDDEN' using errcode='42501';end if;
 -- A recognition of at most 60 seconds costs a few cents at most; anything larger is not a recognition.
 if p_reserve_usd_micros is null or p_reserve_usd_micros<=0 or p_reserve_usd_micros>100000 then
  raise exception 'AGENT_BAD_REQUEST' using errcode='22023';
 end if;
 v_month:=date_trunc('month',v_day)::date;
 select * into s from public.agent_settings where id;
 if p_reserve_usd_micros>s.max_run_reserve_usd_micros then raise exception 'AGENT_RUN_BUDGET_EXCEEDED' using errcode='P0001';end if;

 -- Lock order as in agent_reserve_run and agent_finish_run: usage day, then budget month. The usage-day lock also
 -- serializes the count of today's recognitions of this employee.
 insert into public.agent_usage_days(user_id,usage_date) values(v_user,v_day) on conflict do nothing;
 select d.requests_used into v_used from public.agent_usage_days d where d.user_id=v_user and d.usage_date=v_day for update;
 -- With no question left today the text could not be sent: nothing is recognized.
 if v_used>=s.daily_request_limit then raise exception 'AGENT_DAILY_LIMIT' using errcode='P0001';end if;
 select count(*) into v_speech from public.agent_runs r where r.user_id=v_user and r.usage_date=v_day and r.kind='speech';
 if v_speech>=s.daily_request_limit then raise exception 'AGENT_SPEECH_LIMIT' using errcode='P0001';end if;

 insert into public.agent_budget_months(budget_month) values(v_month) on conflict do nothing;
 select m.spent_usd_micros into v_spent from public.agent_budget_months m where m.budget_month=v_month for update;
 -- Abandoned runs are charged their whole reservation, exactly as agent_reserve_run does.
 with stale as (
  select r.id from public.agent_runs r
  where r.budget_month=v_month and r.status='running' and r.created_at<now()-make_interval(secs=>s.reservation_ttl_seconds)
  for update skip locked
 ), settled as (
  update public.agent_runs r set status='failed',error_code='AGENT_ABANDONED',actual_usd_micros=r.reserved_usd_micros,
   cost_status='estimated',finished_at=now()
  from stale where r.id=stale.id returning r.reserved_usd_micros
 ) select coalesce(sum(reserved_usd_micros),0) into v_settled from settled;
 if v_settled>0 then
  update public.agent_budget_months set spent_usd_micros=spent_usd_micros+v_settled,updated_at=now() where budget_month=v_month;
  v_spent:=v_spent+v_settled;
 end if;
 select coalesce(sum(r.reserved_usd_micros),0) into v_active from public.agent_runs r
 where r.budget_month=v_month and r.status='running';
 if v_spent+v_active+p_reserve_usd_micros>s.monthly_budget_usd_micros then raise exception 'AGENT_MONTHLY_BUDGET' using errcode='P0001';end if;

 v_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 insert into public.agent_runs(user_id,channel,kind,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash)
 values(v_user,'web','speech',v_day,v_month,null,p_reserve_usd_micros,encode(sha256(convert_to(v_token,'UTF8')),'hex'))
 returning id into v_id;
 return query select v_id,v_token;
end$$;
revoke all on function public.agent_reserve_speech(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.agent_reserve_speech(uuid,bigint) to service_role;

create or replace function public.agent_finish_run(
 p_user_id uuid,p_run_id uuid,p_finish_token text,p_status text,p_error_code text,p_refund boolean,
 p_provider text,p_model text,p_steps integer,p_tool_calls integer,
 p_input_tokens integer,p_output_tokens integer,p_actual_usd_micros bigint,p_tools jsonb
) returns void
language plpgsql security definer set search_path='' as $$
declare r public.agent_runs%rowtype;v_tools jsonb;v_late boolean;v_delta bigint;v_refund boolean:=coalesce(p_refund,false);
begin
 -- Lock order: run, usage day, budget month. agent_reserve_run takes usage day, budget month and
 -- then only skips locked runs, so the two cannot deadlock.
 select * into r from public.agent_runs where id=p_run_id for update;
 -- An open run is finished once; an abandoned one (estimated cost) may be reconciled once.
 if not found or p_user_id is null or r.user_id is distinct from p_user_id or r.cost_status not in ('reserved','estimated')
    or r.finish_token_hash<>encode(sha256(convert_to(coalesce(p_finish_token,''),'UTF8')),'hex') then
  raise exception 'AGENT_RUN_NOT_FOUND' using errcode='42501';
 end if;
 v_late:=r.cost_status='estimated';
 -- Strict checks of every stored value: reject instead of storing anything unexpected.
 if p_status is null or p_status not in ('completed','failed','rejected') or (v_refund and p_status='completed')
    or (p_status='completed' and p_error_code is not null)
    or (p_error_code is not null and p_error_code not in ('AGENT_TIMEOUT','AGENT_PROVIDER_ERROR','AGENT_TOKEN_LIMIT',
      'AGENT_STEP_LIMIT','AGENT_BAD_ANSWER','AGENT_INTERNAL_ERROR','AGENT_FORBIDDEN',
      'AGENT_SPEECH_ERROR','QUESTION_EMPTY','QUESTION_TOO_LONG','QUESTION_UNSAFE'))
    -- A recognition took no question, so it returns none, and the model never ran in it.
    or (r.kind='speech' and (v_refund or coalesce(p_steps,0)<>0 or coalesce(p_tool_calls,0)<>0))
    or p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{0,39}$'
    or p_model is null or p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$' or p_model ~ '[0-9]{7}'
    or least(coalesce(p_steps,0),coalesce(p_tool_calls,0),coalesce(p_input_tokens,0),coalesce(p_output_tokens,0))<0
    or coalesce(p_actual_usd_micros,0)<0 then
  raise exception 'AGENT_BAD_REQUEST' using errcode='22023';
 end if;
 v_tools:=private.agent_clean_tools(p_tools);
 -- The caller reports usage, so it is bounded by the run's own reservation: a direct RPC call cannot
 -- inflate the shared monthly spend. The server reserves the worst case with a margin.
 p_actual_usd_micros:=least(coalesce(p_actual_usd_micros,0),r.reserved_usd_micros);
 p_input_tokens:=least(coalesce(p_input_tokens,0),10000000);
 p_output_tokens:=least(coalesce(p_output_tokens,0),10000000);
 p_steps:=least(coalesce(p_steps,0),50);
 p_tool_calls:=least(coalesce(p_tool_calls,0),100);
 -- Returning the request to the user is separate from accounting the money.
 if v_refund and not r.request_refunded then
  update public.agent_usage_days set requests_used=greatest(requests_used-1,0),requests_refunded=requests_refunded+1,updated_at=now()
  where user_id=r.user_id and usage_date=r.usage_date;
 end if;
 -- Tokens and money that the provider actually charged are recorded even for refunded runs. A late
 -- finish only adds the difference to the estimate already charged, so nothing is counted twice.
 v_delta:=p_actual_usd_micros-case when v_late then r.actual_usd_micros else 0 end;
 update public.agent_budget_months set spent_usd_micros=greatest(spent_usd_micros+v_delta,0),
  input_tokens=input_tokens+p_input_tokens,output_tokens=output_tokens+p_output_tokens,updated_at=now()
 where budget_month=r.budget_month;
 update public.agent_runs set status=p_status,error_code=p_error_code,request_refunded=r.request_refunded or v_refund,
  provider=p_provider,model=p_model,steps=p_steps,tool_calls=p_tool_calls,input_tokens=p_input_tokens,output_tokens=p_output_tokens,
  actual_usd_micros=p_actual_usd_micros,tools=v_tools,cost_status=case when v_late then 'reconciled' else 'actual' end,finished_at=now()
 where id=r.id;
end$$;
revoke all on function public.agent_finish_run(uuid,uuid,text,text,text,boolean,text,text,integer,integer,integer,integer,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.agent_finish_run(uuid,uuid,text,text,text,boolean,text,text,integer,integer,integer,integer,bigint,jsonb) to service_role;

commit;
