-- Static analysis of every plpgsql function by the plpgsql_check extension: a column, table, variable or argument that
-- does not exist, a wrong type, a branch that was never run by a test. CREATE FUNCTION accepts all of these, and the
-- mistake waits for the first employee who gets into the branch (docs/regression-guards.md).
--
-- CI installs the extension and requires it. Without it (another machine, the Docker runner) the test says so and stops.
\set ON_ERROR_STOP 1
\set ci ''
\getenv ci CI
select exists(select 1 from pg_available_extensions where name='plpgsql_check') as has_check, :'ci'<>'' as in_ci \gset
\if :has_check
begin;
create extension plpgsql_check;
-- The check itself must notice a mistake CREATE FUNCTION accepts.
create function pg_temp.broken() returns void language plpgsql as $$ begin update public.shipments set no_such_column=1 where id is null; end $$;
do $$ begin
 if not exists(select 1 from plpgsql_check_function_tb('pg_temp.broken()'::regprocedure) c where c.level='error') then raise exception 'plpgsql_check не видит заведомую ошибку'; end if;
end $$;
do $$
declare v_errors text;
begin
 -- 'fatal' and 'error' only: warnings are about style. A trigger function is checked for each table it stands on.
 with target as (
  select p.oid, coalesce(t.tgrelid,0::oid) as relid, p.oid::regprocedure::text as name, p.prosrc, t.tgnewtable, t.tgoldtable
  from pg_proc p join pg_language l on l.oid=p.prolang and l.lanname='plpgsql'
  left join (select distinct on (tgfoid,tgrelid) tgfoid,tgrelid,tgnewtable,tgoldtable from pg_trigger where not tgisinternal order by tgfoid,tgrelid,tgname) t on t.tgfoid=p.oid
  where p.pronamespace in ('public'::regnamespace,'private'::regnamespace)
   and (p.prorettype<>'trigger'::regtype or t.tgrelid is not null))
 select string_agg(format('%s%s, строка %s: %s',target.name,case when relid<>0 then ' на '||relid::regclass else '' end,c.lineno,c.message),E'\n' order by target.name) into v_errors
 from target cross join lateral plpgsql_check_function_tb(target.oid, target.relid, fatal_errors=>false, other_warnings=>false, extra_warnings=>false, performance_warnings=>false, security_warnings=>false,
  newtable=>target.tgnewtable, oldtable=>target.tgoldtable) c
 where c.level='error'
  -- a temporary table the function creates itself is not there yet
  and not (c.sqlstate='42P01' and target.prosrc ~* ('create\s+temp(orary)?\s+table\s+(if\s+not\s+exists\s+)?(pg_temp\.)?'||coalesce(substring(c.message from '"(?:pg_temp\.)?([a-z_0-9]+)"'),'-')))
  and not (c.sqlstate='55000' and c.message ~ 'is not assigned yet' and target.prosrc ~* 'create\s+temp')
  -- one trigger function for several tables: a field is read only for the table that has it
  and not (c.sqlstate='42703' and c.message ~ '^record "(new|old)" has no field' and target.prosrc ~* 'tg_table_name|tg_relid|to_jsonb\((new|old)\)');
 if v_errors is not null then raise exception E'Ошибки в функциях базы:\n%', v_errors; end if;
end $$;
rollback;
\elif :in_ci
do $$ begin raise exception 'Нет расширения plpgsql_check: в CI его ставит задание database (.github/workflows/checks.yml)'; end $$;
\else
\warn 'Нет расширения plpgsql_check: статическая проверка функций пропущена (postgresql-16-plpgsql-check)'
\endif
