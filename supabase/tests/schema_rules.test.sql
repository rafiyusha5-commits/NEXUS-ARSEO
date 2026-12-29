-- Rules about the text of the functions and about tables, each from a mistake that was made here
-- (docs/regression-guards.md). They read the catalog of the database, so a new function or table is checked without a
-- line here. A place that existed before its rule is listed with the rule; the lists only get shorter.
\set ON_ERROR_STOP 1
begin;
-- Sources without comments and texts, one row per function; `code` keeps the texts.
create temp table fn on commit drop as
select p.oid, n.nspname||'.'||p.proname as name, l.lanname as lang,
 regexp_replace(regexp_replace(p.prosrc,'/\*.*?\*/',' ','g'),'--[^\n]*',' ','g') as code,
 regexp_replace(regexp_replace(regexp_replace(p.prosrc,'/\*.*?\*/',' ','g'),'--[^\n]*',' ','g'),'''([^'']|'''')*''',''' ''','g') as bare
from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
where n.nspname in ('public','private') and l.lanname in ('sql','plpgsql');

create function pg_temp.only_known(p_rule text, p_found text[], p_known text[], p_advice text) returns void language plpgsql as $$
declare v_new text; v_gone text;
begin
 select string_agg(x,', ' order by x) into v_new from (select unnest(p_found) x except select unnest(p_known)) q;
 if v_new is not null then raise exception E'%: %\n%', p_rule, v_new, p_advice; end if;
 select string_agg(x,', ' order by x) into v_gone from (select unnest(p_known) x except select unnest(p_found)) q;
 if v_gone is not null then raise exception '%: исправлено, уберите из списка в supabase/tests/schema_rules.test.sql: %', p_rule, v_gone; end if;
end $$;

-- The API role may not reach a private table even if a grant is given by mistake.
select pg_temp.only_known('Закрытая таблица без RLS',
 array(select c.relname::text from pg_class c where c.relnamespace='private'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity),
 -- no role of the API may use it: only the function that owns it
 array['drive_access_cleanup'], 'Добавьте alter table private.… enable row level security');

-- Supabase refuses UPDATE and DELETE without WHERE for the API roles (safeupdate); the test database does not.
select pg_temp.only_known('UPDATE или DELETE без WHERE',
 array(select distinct f.name from fn f cross join lateral regexp_split_to_table(f.bare,';') s
  where s ~* '\m(update\s+(only\s+)?[a-z_]+\.[a-z_0-9]+(\s+(as\s+)?[a-z_0-9]+)?\s+set|delete\s+from\s+[a-z_]+\.[a-z_0-9]+)\M' and s !~* '\mwhere\M'),
 '{}', 'В рабочей базе такой запрос запрещён (safeupdate): укажите WHERE');

-- The order of the parts of AND and OR is not defined: a text can reach the cast before the check that would refuse it.
select pg_temp.only_known('Проверка значения и приведение типа в одном условии',
 array(select distinct f.name from fn f cross join lateral regexp_matches(f.code,'\m(?:if|elsif|when|where|and)\M((?:(?!\mthen\M|;).)*)(?:\mthen\M|;)','gis') c
  cross join lateral (select m[1] as v from regexp_matches(c[1],'([a-z_][a-z_0-9.]*(?:\s*->>?\s*(?:''[^'']*''|[a-z_]+))*)\)?\s*!?~\*?\s*''','gi') m
   union select m[1] from regexp_matches(c[1],'jsonb_typeof\(([^()]+)\)','gi') m) k
  where c[1] ~* '\m(or|and)\M' and length(k.v)>1 and c[1] !~* '\mcase\M'
   and (position(lower(k.v)||'::uuid' in lower(c[1]))>0 or lower(c[1]) ~ ('\('||regexp_replace(lower(k.v),'([^a-z0-9_ ])','\\\1','g')||'(\s*#>>\s*''\{\}'')?\)::(uuid|numeric|integer|int|bigint|date|timestamptz)'))),
 array['private.assistant_expense_preview','public.decide_shipment_reconciliation','public.save_freight_directory'], 'Сначала отдельный IF с проверкой, потом приведение; или CASE WHEN проверка THEN приведение');

-- What a person may do is decided by rights, which an administrator can give and take away, not by the name of a role.
select pg_temp.only_known('Право проверяется по коду роли',
 array(select f.name from fn f where f.name like 'public.%' and has_function_privilege('authenticated',f.oid,'execute') and f.bare ~* '\m(has_role\(|user_roles\M)'),
 -- who may open the system to an outside client: the administrator, by the decision of the owners
 array['public.configure_external_client','public.set_document_external_access'], 'Возьмите private.has_permission(…)');
rollback;
