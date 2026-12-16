-- Separate monthly budgets for the assistant and for Claude reading shipment documents (owner decision 16.12.2026,
-- `damirator1-afk`: «Бюджет надо сделать на ассистента, как есть 20 долларов в месяц и на распознавания документов тоже
-- 20 долларов в месяц. Итого 40»). Until now a reading (kind 'document', 202612130300) spent the assistant's budget, so
-- many readings could stop the assistant and the other way round.
-- * agent_settings.document_monthly_budget_usd_micros — the budget of the readings, $20 from this migration;
--   monthly_budget_usd_micros stays the budget of the assistant (questions and voice recognitions).
-- * agent_budget_months: spent_usd_micros, input_tokens and output_tokens are the assistant's alone from now on; the
--   readings get document_spent_usd_micros, document_input_tokens and document_output_tokens. What the readings already
--   spent is moved over from the assistant's columns, month by month.
-- * agent_reserve_run (202609275200), agent_reserve_speech (202612050600) and agent_reserve_document (202612130300) each
--   check only their own budget against their own open reservations. Abandoned runs of any kind are still settled by
--   whichever reservation comes first, each into the budget of its own kind (private.agent_settle_stale_runs).
-- * agent_finish_run is the definition of 202612130300; it records the money and tokens of a reading in the readings'
--   columns.
-- The per-run reservation cap (max_run_reserve_usd_micros) and the day's limits are unchanged.
begin;

alter table public.agent_settings add column if not exists document_monthly_budget_usd_micros bigint not null default 0;
do $$begin
 if not exists(select 1 from pg_constraint where conname='agent_settings_document_budget_check' and conrelid='public.agent_settings'::regclass) then
  alter table public.agent_settings add constraint agent_settings_document_budget_check check(document_monthly_budget_usd_micros>=0);
 end if;
end$$;
comment on column public.agent_settings.document_monthly_budget_usd_micros is
 'Monthly budget of Claude reading shipment documents (runs of kind document), millionths of a dollar; monthly_budget_usd_micros is the assistant''s.';
-- The owner's decision: $20 a month for the readings. Set once; a value changed later by an owner stays.
update public.agent_settings set document_monthly_budget_usd_micros=20000000,updated_at=now()
where id and document_monthly_budget_usd_micros=0;

alter table public.agent_budget_months
 add column if not exists document_spent_usd_micros bigint not null default 0,
 add column if not exists document_input_tokens bigint not null default 0,
 add column if not exists document_output_tokens bigint not null default 0;
do $$begin
 if not exists(select 1 from pg_constraint where conname='agent_budget_months_document_check' and conrelid='public.agent_budget_months'::regclass) then
  alter table public.agent_budget_months add constraint agent_budget_months_document_check
   check(document_spent_usd_micros>=0 and document_input_tokens>=0 and document_output_tokens>=0);
 end if;
end$$;
comment on column public.agent_budget_months.spent_usd_micros is
 'Money the assistant spent this month (questions and voice recognitions); readings of documents are in document_spent_usd_micros.';
comment on column public.agent_budget_months.document_spent_usd_micros is
 'Money Claude reading shipment documents spent this month.';

-- What the readings already spent moves out of the assistant's columns. A run's money reached the month only when it
-- was finished or settled as abandoned (actual_usd_micros), its tokens only when finished. Runs still open hold a
-- reservation only. Done once: a month whose readings were already moved is left alone.
with moved as (
 select r.budget_month,sum(r.actual_usd_micros) as usd,sum(r.input_tokens) as input,sum(r.output_tokens) as output
 from public.agent_runs r where r.kind='document' and r.status<>'running' group by r.budget_month
)
update public.agent_budget_months m set
 spent_usd_micros=greatest(m.spent_usd_micros-moved.usd,0),
 input_tokens=greatest(m.input_tokens-moved.input,0),
 output_tokens=greatest(m.output_tokens-moved.output,0),
 document_spent_usd_micros=moved.usd,document_input_tokens=moved.input,document_output_tokens=moved.output,updated_at=now()
from moved where m.budget_month=moved.budget_month
 and m.document_spent_usd_micros=0 and m.document_input_tokens=0 and m.document_output_tokens=0;

-- Abandoned runs of the month (open longer than the reservation TTL) are charged their whole reservation, each into the
-- budget of its kind. The caller holds the lock of the month's budget row; runs being finished right now are skipped.
create or replace function private.agent_settle_stale_runs(p_month date,p_ttl_seconds integer) returns void
language plpgsql set search_path='' as $$
declare v_assistant bigint;v_document bigint;
begin
 with stale as (
  select r.id from public.agent_runs r
  where r.budget_month=p_month and r.status='running' and r.created_at<now()-make_interval(secs=>p_ttl_seconds)
  for update skip locked
 ), settled as (
  update public.agent_runs r set status='failed',error_code='AGENT_ABANDONED',actual_usd_micros=r.reserved_usd_micros,
   cost_status='estimated',finished_at=now()
  from stale where r.id=stale.id returning r.kind,r.reserved_usd_micros
 ) select coalesce(sum(reserved_usd_micros) filter (where kind<>'document'),0),
          coalesce(sum(reserved_usd_micros) filter (where kind='document'),0)
   into v_assistant,v_document from settled;
 if v_assistant>0 or v_document>0 then
  update public.agent_budget_months set spent_usd_micros=spent_usd_micros+v_assistant,
   document_spent_usd_micros=document_spent_usd_micros+v_document,updated_at=now()
  where budget_month=p_month;
 end if;
end$$;
revoke all on function private.agent_settle_stale_runs(date,integer) from public,anon,authenticated,service_role;

-- 202609275200 with the settlement above and the assistant's budget for questions only.
create or replace function public.agent_reserve_run(p_user_id uuid,p_channel text,p_question_excerpt text,p_reserve_usd_micros bigint)
returns table(run_id uuid,finish_token text,requests_used integer,request_limit integer)
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=p_user_id;s public.agent_settings%rowtype;
 v_day date:=private.agent_local_date();v_month date;v_used integer;v_spent bigint;v_active bigint;v_token text;v_id uuid;
begin
 -- Active internal employee holding agent.use (deny overrides and role expiry included).
 if v_user is null or not private.user_has_permission(v_user,'agent.use') then raise exception 'AGENT_FORBIDDEN' using errcode='42501';end if;
 if p_channel is null or p_channel not in ('web','telegram') or p_reserve_usd_micros is null or p_reserve_usd_micros<=0
    or (p_question_excerpt is not null and length(p_question_excerpt)>200) then
  raise exception 'AGENT_BAD_REQUEST' using errcode='22023';
 end if;
 v_month:=date_trunc('month',v_day)::date;
 select * into s from public.agent_settings where id;
 if p_reserve_usd_micros>s.max_run_reserve_usd_micros then raise exception 'AGENT_RUN_BUDGET_EXCEEDED' using errcode='P0001';end if;

 -- Lock order (usage day, then budget month) is the same in agent_finish_run.
 insert into public.agent_usage_days(user_id,usage_date) values(v_user,v_day) on conflict do nothing;
 select d.requests_used into v_used from public.agent_usage_days d where d.user_id=v_user and d.usage_date=v_day for update;
 if v_used>=s.daily_request_limit then raise exception 'AGENT_DAILY_LIMIT' using errcode='P0001';end if;

 insert into public.agent_budget_months(budget_month) values(v_month) on conflict do nothing;
 perform 1 from public.agent_budget_months m where m.budget_month=v_month for update;
 -- A run still open after the TTL was abandoned (crashed server, lost connection). Its money is never released
 -- silently: the whole reservation is charged as an estimate. The request itself is not returned to the user here.
 perform private.agent_settle_stale_runs(v_month,s.reservation_ttl_seconds);
 select m.spent_usd_micros into v_spent from public.agent_budget_months m where m.budget_month=v_month;
 -- Every open run of the assistant holds its reservation, whatever its age; readings of documents have their own budget.
 select coalesce(sum(r.reserved_usd_micros),0) into v_active from public.agent_runs r
 where r.budget_month=v_month and r.status='running' and r.kind<>'document';
 if v_spent+v_active+p_reserve_usd_micros>s.monthly_budget_usd_micros then raise exception 'AGENT_MONTHLY_BUDGET' using errcode='P0001';end if;

 update public.agent_usage_days set requests_used=v_used+1,updated_at=now() where user_id=v_user and usage_date=v_day;
 v_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 -- The server masks the excerpt; the database cleans it again, so a direct RPC call cannot store
 -- identity or phone numbers or secrets in the trace.
 insert into public.agent_runs(user_id,channel,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash)
 values(v_user,p_channel,v_day,v_month,private.agent_clean_text(p_question_excerpt,200),
  p_reserve_usd_micros,encode(sha256(convert_to(v_token,'UTF8')),'hex'))
 returning id into v_id;
 return query select v_id,v_token,v_used+1,s.daily_request_limit;
end$$;
revoke all on function public.agent_reserve_run(uuid,text,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.agent_reserve_run(uuid,text,text,bigint) to service_role;

-- 202612050600 with the settlement above and the assistant's budget: a voice recognition is part of the assistant.
create or replace function public.agent_reserve_speech(p_user_id uuid,p_reserve_usd_micros bigint)
returns table(run_id uuid,finish_token text)
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=p_user_id;s public.agent_settings%rowtype;
 v_day date:=private.agent_local_date();v_month date;v_used integer;v_speech integer;v_spent bigint;v_active bigint;v_token text;v_id uuid;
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
 perform 1 from public.agent_budget_months m where m.budget_month=v_month for update;
 perform private.agent_settle_stale_runs(v_month,s.reservation_ttl_seconds);
 select m.spent_usd_micros into v_spent from public.agent_budget_months m where m.budget_month=v_month;
 select coalesce(sum(r.reserved_usd_micros),0) into v_active from public.agent_runs r
 where r.budget_month=v_month and r.status='running' and r.kind<>'document';
 if v_spent+v_active+p_reserve_usd_micros>s.monthly_budget_usd_micros then raise exception 'AGENT_MONTHLY_BUDGET' using errcode='P0001';end if;

 v_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 insert into public.agent_runs(user_id,channel,kind,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash)
 values(v_user,'web','speech',v_day,v_month,null,p_reserve_usd_micros,encode(sha256(convert_to(v_token,'UTF8')),'hex'))
 returning id into v_id;
 return query select v_id,v_token;
end$$;
revoke all on function public.agent_reserve_speech(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.agent_reserve_speech(uuid,bigint) to service_role;

-- 202612130300 with the settlement above and the readings' own budget.
create or replace function public.agent_reserve_document(p_user_id uuid,p_reserve_usd_micros bigint)
returns table(run_id uuid,finish_token text)
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=p_user_id;s public.agent_settings%rowtype;
 v_day date:=private.agent_local_date();v_month date;v_read integer;v_spent bigint;v_active bigint;v_token text;v_id uuid;
begin
 -- The employee who started the reading must be allowed to send documents to recognition.
 if v_user is null or not private.user_has_permission(v_user,'source_documents.extract')
    or not private.user_has_permission(v_user,'source_documents.ocr') then
  raise exception 'AGENT_FORBIDDEN' using errcode='42501';
 end if;
 if p_reserve_usd_micros is null or p_reserve_usd_micros<=0 or p_reserve_usd_micros>5000000 then
  raise exception 'AGENT_BAD_REQUEST' using errcode='22023';
 end if;
 v_month:=date_trunc('month',v_day)::date;
 select * into s from public.agent_settings where id;
 if p_reserve_usd_micros>s.max_run_reserve_usd_micros then raise exception 'AGENT_RUN_BUDGET_EXCEEDED' using errcode='P0001';end if;

 -- Lock order as in agent_reserve_run and agent_finish_run: usage day, then budget month. The usage-day lock also
 -- serializes the count of today's readings of this employee; no question of the day is taken.
 insert into public.agent_usage_days(user_id,usage_date) values(v_user,v_day) on conflict do nothing;
 perform 1 from public.agent_usage_days d where d.user_id=v_user and d.usage_date=v_day for update;
 select count(*) into v_read from public.agent_runs r where r.user_id=v_user and r.usage_date=v_day and r.kind='document';
 if v_read>=300 then raise exception 'AGENT_DOCUMENT_LIMIT' using errcode='P0001';end if;

 insert into public.agent_budget_months(budget_month) values(v_month) on conflict do nothing;
 perform 1 from public.agent_budget_months m where m.budget_month=v_month for update;
 perform private.agent_settle_stale_runs(v_month,s.reservation_ttl_seconds);
 select m.document_spent_usd_micros into v_spent from public.agent_budget_months m where m.budget_month=v_month;
 select coalesce(sum(r.reserved_usd_micros),0) into v_active from public.agent_runs r
 where r.budget_month=v_month and r.status='running' and r.kind='document';
 if v_spent+v_active+p_reserve_usd_micros>s.document_monthly_budget_usd_micros then raise exception 'AGENT_MONTHLY_BUDGET' using errcode='P0001';end if;

 v_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 insert into public.agent_runs(user_id,channel,kind,usage_date,budget_month,question_excerpt,reserved_usd_micros,finish_token_hash)
 values(v_user,'web','document',v_day,v_month,null,p_reserve_usd_micros,encode(sha256(convert_to(v_token,'UTF8')),'hex'))
 returning id into v_id;
 return query select v_id,v_token;
end$$;
revoke all on function public.agent_reserve_document(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.agent_reserve_document(uuid,bigint) to service_role;

-- 202612130300 with the money and tokens of a reading recorded in the readings' columns.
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
    -- A recognition or a document reading took no question, so it returns none; neither has model steps or tools.
    or (r.kind in ('speech','document') and (v_refund or coalesce(p_steps,0)<>0 or coalesce(p_tool_calls,0)<>0))
    or p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{0,39}$'
    or p_model is null or p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$' or p_model ~ '[0-9]{7}'
    or least(coalesce(p_steps,0),coalesce(p_tool_calls,0),coalesce(p_input_tokens,0),coalesce(p_output_tokens,0))<0
    or coalesce(p_actual_usd_micros,0)<0 then
  raise exception 'AGENT_BAD_REQUEST' using errcode='22023';
 end if;
 v_tools:=private.agent_clean_tools(p_tools);
 -- The caller reports usage, so it is bounded by the run's own reservation: a direct RPC call cannot
 -- inflate the monthly spend. The server reserves the worst case with a margin.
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
 -- A reading of a document goes into the readings' budget, everything else into the assistant's.
 v_delta:=p_actual_usd_micros-case when v_late then r.actual_usd_micros else 0 end;
 if r.kind='document' then
  update public.agent_budget_months set document_spent_usd_micros=greatest(document_spent_usd_micros+v_delta,0),
   document_input_tokens=document_input_tokens+p_input_tokens,document_output_tokens=document_output_tokens+p_output_tokens,updated_at=now()
  where budget_month=r.budget_month;
 else
  update public.agent_budget_months set spent_usd_micros=greatest(spent_usd_micros+v_delta,0),
   input_tokens=input_tokens+p_input_tokens,output_tokens=output_tokens+p_output_tokens,updated_at=now()
  where budget_month=r.budget_month;
 end if;
 update public.agent_runs set status=p_status,error_code=p_error_code,request_refunded=r.request_refunded or v_refund,
  provider=p_provider,model=p_model,steps=p_steps,tool_calls=p_tool_calls,input_tokens=p_input_tokens,output_tokens=p_output_tokens,
  actual_usd_micros=p_actual_usd_micros,tools=v_tools,cost_status=case when v_late then 'reconciled' else 'actual' end,finished_at=now()
 where id=r.id;
end$$;
revoke all on function public.agent_finish_run(uuid,uuid,text,text,text,boolean,text,text,integer,integer,integer,integer,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.agent_finish_run(uuid,uuid,text,text,text,boolean,text,text,integer,integer,integer,integer,bigint,jsonb) to service_role;

commit;
