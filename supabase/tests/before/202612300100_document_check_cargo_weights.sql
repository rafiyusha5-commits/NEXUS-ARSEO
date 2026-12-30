-- Runs on the schema just before 202612300100: a sticker and an order of a customer were compared with the weight of the
-- whole shipment, and a CMR without the cartons and the pallets was an error. Rolled back.
\set ON_ERROR_STOP 1
begin;
\ir ../fixtures/cargo_weights.sql
do $$ begin
 assert pg_temp.said(1) like '%error:weight_mismatch:net_weight_kg%', format('the sticker was compared with the cargo: %s', pg_temp.said(1));
 assert pg_temp.said(2)='warning:document_not_read', format('the declaration of conformity was expected to be read: %s', pg_temp.said(2));
 assert pg_temp.said(3) like '%error:weight_mismatch:net_weight_kg%', format('the order of a customer was compared with the cargo: %s', pg_temp.said(3));
 assert pg_temp.said(4)='error:weight_mismatch:gross_weight_kg', format('the weight without cartons and pallets was an error: %s', pg_temp.said(4));
end $$;
rollback;
