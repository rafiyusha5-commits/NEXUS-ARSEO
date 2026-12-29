-- Does a function show rows its caller may not see? Runs at the end of every SQL test, on the world that test built,
-- before its rollback (scripts/test-db.sh puts it there). For an employee with every right the test's functions are
-- called with real ids; then one viewing right at a time is denied, the rows that disappear from the tables are filled
-- with marks, and the same calls must not return a mark. Closed purchase prices are marked the same way.
--
-- A function that shows such a column on purpose is listed in disclosure_allowed.sql with the right it goes around.
-- Needs psql variables: guard_functions (names of public functions, comma separated), guard_test.
reset role;
reset session authorization;
set session_replication_role = origin;
set constraints all deferred;
set local jit = off;
set local statement_timeout = '60s';
create schema if not exists guards;
create temp table guard_allowed(denied text, function text, shown text) on commit drop;
\ir disclosure_allowed.sql

-- Ids for a parameter: of the table a column of that name refers to, else of the table named like it.
create or replace function guards.ids_for(p_param text) returns uuid[] language plpgsql as $$
declare v_column text := regexp_replace(p_param,'^p_',''); v_table text; v_ids uuid[]; v_out uuid[] := '{}';
begin
 for v_table in select distinct t from (
   select f.relname::text t from pg_constraint c join pg_class f on f.oid=c.confrelid join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and cardinality(c.conkey)=1 and a.attname=v_column and c.connamespace='public'::regnamespace and f.relnamespace='public'::regnamespace
   union all
   select c.relname::text from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r'
    and c.relname in (regexp_replace(v_column,'_id$','')||'s', regexp_replace(v_column,'y_id$','ies'), regexp_replace(v_column,'_id$','')||'es')) q limit 3 loop
  begin
   execute format('select array_agg(id) from (select id from public.%I order by ctid desc limit 3) s', v_table) into v_ids;
   v_out := v_out || coalesce(v_ids,'{}');
  exception when undefined_column or datatype_mismatch then null; end;
 end loop;
 return v_out;
end $$;

-- What the employee gets from each function, each call undone.
create or replace function guards.answers(p_user uuid, p_functions oid[]) returns table(fn text, answer text) language plpgsql as $$
declare f record; v_try int; i int; v_ids uuid[]; v_args text[]; v_out text; v_state text; v_type regtype;
begin
 for f in select p.oid, p.proname, p.proargtypes::regtype[] types, p.proargnames names, p.pronargs n, p.pronargdefaults d from pg_proc p where p.oid=any(p_functions) loop
  for v_try in 0..2 loop
   v_args := '{}';
   for i in 1..f.n loop
    v_type := f.types[i-1]; v_ids := null;
    if v_type='uuid'::regtype then v_ids := guards.ids_for(f.names[i]); end if;
    -- an optional parameter without a real id keeps its default
    if i>f.n-f.d and coalesce(cardinality(v_ids),0)=0 then exit; end if;
    v_args := v_args || format('%I=>%s', f.names[i], case
     when v_type='uuid'::regtype then coalesce(quote_literal(v_ids[1+v_try%greatest(cardinality(v_ids),1)])||'::uuid','null')
     when v_type='date'::regtype then case when f.names[i] ~ 'from|start|since' then 'current_date-400' else 'current_date+60' end
     when v_type='text'::regtype then ''''''
     when v_type='jsonb'::regtype then '''{}''::jsonb'
     when v_type in ('numeric'::regtype,'integer'::regtype,'bigint'::regtype,'smallint'::regtype) then '1'
     else 'null' end);
   end loop;
   v_out := null;
   begin
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    set local role authenticated;
    execute format('select string_agg(q::text, '' '') from public.%I(%s) q', f.proname, array_to_string(v_args,', ')) into v_out;
    raise exception using errcode='ZZ999', message='undo';
   exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    if v_state='ZZ999' then fn := f.proname; answer := v_out; return next; end if;
   end;
  end loop;
 end loop;
end $$;

-- The ids of the rows the employee sees, by table.
create or replace function guards.visible(p_user uuid, p_tables text[]) returns jsonb language plpgsql as $$
declare v_table text; v_ids jsonb; v_out jsonb := '{}';
begin
 perform set_config('request.jwt.claim.sub', p_user::text, true);
 foreach v_table in array p_tables loop
  begin
   set local role authenticated;
   execute format('select coalesce(jsonb_agg(id),''[]'') from public.%I', v_table) into v_ids;
   reset role;
  exception when insufficient_privilege then reset role; v_ids := '[]'; end;
  v_out := v_out || jsonb_build_object(v_table, v_ids);
 end loop;
 return v_out;
end $$;

create or replace function guards.disclosures(p_user uuid, p_functions oid[]) returns table(denied text, function text, shown text) language plpgsql as $$
declare v_tables text[] := '{}'; v_table text; v_full jsonb; v_seen jsonb; v_hidden uuid[]; v_read oid[]; v_right record; v_column record; v_any boolean; v_price boolean; v_found text[] := '{}'; a record; v_mark text; v_row boolean;
begin
 select coalesce(array_agg(p.oid),'{}') into v_read from pg_proc p where p.oid=any(p_functions)
  and p.proname in (select x.fn from guards.answers(p_user,p_functions) x where length(x.answer)>100);
 if cardinality(v_read)=0 then return; end if;
 for v_table in select c.relname from pg_class c join pg_attribute i on i.attrelid=c.oid and i.attname='id' and i.atttypid='uuid'::regtype
   where c.relnamespace='public'::regnamespace and c.relkind='r' and has_any_column_privilege('authenticated',c.oid,'select') loop
  execute format('select exists(select 1 from public.%I)', v_table) into v_row;
  if v_row then v_tables := v_tables || v_table; end if;
 end loop;
 v_full := guards.visible(p_user, v_tables);
 for v_right in select id, code from public.permissions where code ~ '\.view$' loop
  begin
   insert into public.user_permission_overrides(user_id,permission_id,effect,reason,granted_by) values(p_user,v_right.id,'deny','Synthetic deny',p_user);
   v_seen := guards.visible(p_user, v_tables); v_price := v_right.code='prices.purchase.view'; v_any := v_price;
   set local session_replication_role = replica;
   foreach v_table in array v_tables loop
    if v_seen->v_table = v_full->v_table and not v_price then continue; end if;
    select array_agg(x::uuid) into v_hidden from (select jsonb_array_elements_text(v_full->v_table) x except select jsonb_array_elements_text(v_seen->v_table)) q;
    if v_hidden is null and not v_price then continue; end if;
    v_any := true;
    for v_column in select c.attname, c.atttypid::regtype ty, has_column_privilege('authenticated',c.attrelid,c.attnum,'select') open from pg_attribute c
      where c.attrelid=format('public.%I',v_table)::regclass and c.attnum>0 and not c.attisdropped and c.attgenerated='' and c.atttypid in ('text'::regtype,'date'::regtype,'numeric'::regtype) loop
     begin
      if v_hidden is not null and v_column.ty='text'::regtype then
       execute format('update public.%I set %I=%L||left(md5(id::text),4) where %I is not null and id=any($1)', v_table, v_column.attname, 'MARK.'||v_table||'.'||v_column.attname||'.', v_column.attname) using v_hidden;
      elsif v_hidden is not null and v_column.ty='date'::regtype then
       execute format('update public.%I set %I=date ''2061-03-17'' where %I is not null and id=any($1)', v_table, v_column.attname, v_column.attname) using v_hidden;
      elsif v_price and v_column.ty='numeric'::regtype and not v_column.open then
       execute format('update public.%I set %I=73519.44 where %I is not null', v_table, v_column.attname, v_column.attname);
      end if;
     exception when integrity_constraint_violation or string_data_right_truncation or numeric_value_out_of_range then null; end;
    end loop;
   end loop;
   set local session_replication_role = origin;
   if v_any then
    for a in select * from guards.answers(p_user,v_read) loop
     for v_mark in select distinct m[1] from regexp_matches(a.answer,'MARK\.([a-z_]+\.[a-z_0-9]+)\.','g') m loop v_found := v_found || (v_right.code||'|'||a.fn||'|'||v_mark); end loop;
     if a.answer ~ '2061-03-17|17\.03\.2061' then v_found := v_found || (v_right.code||'|'||a.fn||'|дата скрытой строки'); end if;
     if v_price and a.answer ~ '73519\.44' then v_found := v_found || (v_right.code||'|'||a.fn||'|закрытая закупочная сумма'); end if;
    end loop;
   end if;
   raise exception using errcode='ZZ998', message='undo';
  exception when sqlstate 'ZZ998' then null; end;
 end loop;
 return query select distinct split_part(x,'|',1), split_part(x,'|',2), split_part(x,'|',3) from unnest(v_found) x;
end $$;

insert into auth.users(id,email,raw_user_meta_data) values ('fa220000-0000-4000-8000-000000000001','guard@example.invalid','{"full_name":"Synthetic guard"}');
insert into public.user_roles(user_id,role_id) select 'fa220000-0000-4000-8000-000000000001',id from public.app_roles where code in ('director','administrator');
select set_config('guards.functions',:'guard_functions',true), set_config('guards.test',:'guard_test',true) \g /dev/null
do $$ declare v_new text; begin
 select string_agg(format(' (''%s'',''%s'',''%s'')',d.denied,d.function,d.shown),E',\n' order by d.function,d.denied,d.shown) into v_new
 from guards.disclosures('fa220000-0000-4000-8000-000000000001', array(select p.oid from pg_proc p where p.pronamespace='public'::regnamespace and p.prorettype<>'trigger'::regtype
   and p.proname=any(string_to_array(current_setting('guards.functions'),',')) and has_function_privilege('authenticated',p.oid,'execute'))) d
 where not exists(select 1 from guard_allowed a where a.denied=d.denied and a.function=d.function and a.shown=d.shown);
 if v_new is not null then
  raise exception E'Функция показывает данные, на просмотр которых у сотрудника нет права (тест %, право | функция | данные):\n%\nЕсли это задумано, добавьте строки в supabase/tests/guards/disclosure_allowed.sql', current_setting('guards.test'), v_new;
 end if;
end $$;
