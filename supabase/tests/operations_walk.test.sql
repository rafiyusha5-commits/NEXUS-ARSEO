-- Random operations of the warehouse, orders and costs in random order: after each one the books must still agree
-- (guards/accounting_rules.sql), a refusal must be a rule in words, not an error of the database itself, and in the
-- end every confirmed order can be shipped. The seeds are fixed, so a failure repeats; the message lists the operations
-- that led to it. A new operation of the warehouse, orders or costs belongs in guards/operations_walk.sql.
\set ON_ERROR_STOP 1
\set walk_steps 500
\set walk_done ''
\set walk_seed 1
\ir guards/operations_walk.sql
\set walk_seed 2
\ir guards/operations_walk.sql
\set walk_seed 3
\ir guards/operations_walk.sql
\set walk_seed 4
\ir guards/operations_walk.sql
\set walk_seed 5
\ir guards/operations_walk.sql
-- The walk is worth something only while its operations succeed. One of them may be out of luck, several are not:
-- their call is outdated (a call that no longer exists fails at once).
select coalesce(cardinality(string_to_array(nullif(:'walk_idle',''),E'\n')),0)>3 as walk_is_idle \gset
\if :walk_is_idle
 \warn 'Операции ни разу не удались, обновите их вызов в guards/operations_walk.sql:' :walk_idle
 do $$ begin raise exception 'Случайная проверка не выполняет часть операций'; end $$;
\endif
