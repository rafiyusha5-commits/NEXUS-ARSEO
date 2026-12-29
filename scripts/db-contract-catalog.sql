-- What the application may ask the database for: tables and views with their columns, links and allowed values, and the
-- functions of the API with their arguments, each with the privileges of the two roles the application uses.
-- One JSON document for scripts/check-db-contract.mts. Read-only.
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
select jsonb_build_object(
  'tables', (
    select jsonb_object_agg(c.relname, jsonb_build_object(
      'columns', (
        select jsonb_object_agg(a.attname, jsonb_build_object(
          'type', format_type(a.atttypid, null),
          'authenticated', concat(case when has_column_privilege('authenticated', c.oid, a.attnum, 'select') then 'r' end,
            case when has_column_privilege('authenticated', c.oid, a.attnum, 'insert') then 'i' end,
            case when has_column_privilege('authenticated', c.oid, a.attnum, 'update') then 'u' end),
          'service_role', concat(case when has_column_privilege('service_role', c.oid, a.attnum, 'select') then 'r' end,
            case when has_column_privilege('service_role', c.oid, a.attnum, 'insert') then 'i' end,
            case when has_column_privilege('service_role', c.oid, a.attnum, 'update') then 'u' end)))
        from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
      'primary', coalesce((
        select jsonb_agg(a.attname) from pg_constraint k join pg_attribute a on a.attrelid = c.oid and a.attnum = any (k.conkey)
        where k.conrelid = c.oid and k.contype = 'p'), '[]'),
      'links', coalesce((
        select jsonb_agg(jsonb_build_object('name', k.conname, 'to', t.relname, 'columns',
          (select jsonb_agg(a.attname order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum = any (k.conkey))) order by k.conname)
        from pg_constraint k join pg_class t on t.oid = k.confrelid
        where k.conrelid = c.oid and k.contype = 'f' and t.relnamespace = 'public'::regnamespace), '[]'),
      -- check (column in ('a', 'b')): the only values a row can hold
      'values', coalesce((
        select jsonb_object_agg(v.attname, v.allowed) from (
          select a.attname, (select jsonb_agg(m[1]) from regexp_matches(pg_get_constraintdef(k.oid), '''((?:[^'']|'''')*)''::text', 'g') m) as allowed
          from pg_constraint k join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1]
          where k.conrelid = c.oid and k.contype = 'c' and cardinality(k.conkey) = 1
            and pg_get_constraintdef(k.oid) ~ ('^CHECK \(\(' || a.attname || ' = ANY \(ARRAY\[[^()]*\]\)\)\)$')) v), '{}')))
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')),
  'functions', (
    select jsonb_object_agg(f.proname, f.overloads) from (
      select p.proname, jsonb_agg(jsonb_build_object(
        'arguments', to_jsonb(coalesce(p.proargnames[1:p.pronargs], '{}')),
        'required', p.pronargs - p.pronargdefaults,
        'authenticated', has_function_privilege('authenticated', p.oid, 'execute'),
        'service_role', has_function_privilege('service_role', p.oid, 'execute'))) as overloads
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      group by p.proname) f)
);
