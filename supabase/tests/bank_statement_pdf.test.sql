\set ON_ERROR_STOP 1
-- Bank statements as PDF (202612071000): the statement's own identity of an operation and payments from the owner of the
-- statement. Synthetic data: no real company, account or person.
begin;
insert into auth.users(id,email) values ('b9700000-0000-4000-8000-000000000001','bank-pdf@test.local');
insert into public.user_roles(user_id,role_id) select 'b9700000-0000-4000-8000-000000000001',id from public.app_roles where code='accountant';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('b9800000-0000-4000-8000-000000000001',array['customer'],'Синтетический покупатель','KZ','990000000021');
-- Rows as src/lib/finance/bank-statement-pdf.ts sends them: identity = date and time, document number, direction, amount.
create function pg_temp.statement(f text,rows jsonb) returns jsonb language sql as $$ select jsonb_build_object(
 'kind','bank','file_name',f||'.pdf','file_sha256',encode(sha256(convert_to(f,'UTF8')),'hex'),'account','KZ00000PDF0000000001',
 'currency','KZT','owner_bin','990000000099','period_from','2026-12-07','period_to','2026-12-07','rows',rows) $$;
create function pg_temp.row(op text,amount numeric,bin text,purpose text) returns jsonb language sql as $$ select jsonb_build_object(
 'rowNumber',1,'operation_id',op,'identity_source','statement','recipient_account','KZ00000PDF0000000001','doc_number',split_part(op,'|',2),
 'doc_date','2026-12-07','amount',amount,'payer_name','Синтетический плательщик','payer_bin',bin,'payer_account','KZ00000PAYER000000001',
 'purpose',purpose) $$;
grant execute on function pg_temp.statement(text,jsonb), pg_temp.row(text,numeric,text,text) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','b9700000-0000-4000-8000-000000000001',true);

do $$ declare p jsonb; v jsonb; r jsonb; begin
 p:=pg_temp.statement('day-1',jsonb_build_array(
   pg_temp.row('2026-12-07T09:05|00-1001|in|1500.25',1500.25,'990000000099','Выплата процентов по договору вклада'),
   pg_temp.row('2026-12-07T09:40|00-1002|in|900000.00',900000,'990000000099','Выплата вклада по договору'),
   pg_temp.row('2026-12-07T11:02|77|in|50000.00',50000,'990000000021','Оплата за товар')));
 v:=public.preview_receivables_import(p);
 -- No manual ID is asked: the statement's identity is accepted.
 assert (v->>'can_confirm')::boolean,v::text;
 assert v->'rows'->0->>'match_reason'='own' and v->'rows'->1->>'match_reason'='own','payments from the owner of the statement are own';
 assert v->'rows'->2->>'match_reason'='auto_bin' and v->'rows'->2->>'customer_name'='Синтетический покупатель','customers are matched as before';
 r:=public.confirm_receivables_import('b9900000-0000-4000-8000-000000000001',p,v->>'fingerprint');
 assert (r->>'new')::int=3,r::text;
 assert (select count(*)=2 from public.bank_statement_lines where status='ignored' and customer_id is null and matched_how is null
   and note like 'Свои счета:%' and resolved_by=auth.uid() and resolved_at is not null),'own operations are «not a customer» with the reason';
 assert (select status='matched' and matched_how='auto_bin' from public.bank_statement_lines where doc_number='77'),'customer payment matched';
 -- Own operations do not reach the customer's debt.
 assert not exists(select 1 from public.bank_statement_lines where status='matched' and amount in (1500.25,900000)),'no own money in debts';

 -- Another statement over the same day (a different file) finds the same operations: nothing is added twice.
 p:=pg_temp.statement('day-1-again',jsonb_build_array(
   pg_temp.row('2026-12-07T09:40|00-1002|in|900000.00',900000,'990000000099','Выплата вклада по договору'),
   pg_temp.row('2026-12-07T16:30|81|in|12000.00',12000,'990000000021','Оплата за товар')));
 v:=public.preview_receivables_import(p);
 assert v->'rows'->0->>'status'='duplicate' and v->'rows'->1->>'status'='new',v::text;
 r:=public.confirm_receivables_import('b9900000-0000-4000-8000-000000000002',p,v->>'fingerprint');
 assert (r->>'new')::int=1 and (r->>'duplicates')::int=1,r::text;
 assert (select count(*)=4 from public.bank_statement_lines),'four operations in all';

 -- Two operations with one identity inside a file block it; a changed amount under a known identity blocks it.
 p:=pg_temp.statement('twins',jsonb_build_array(pg_temp.row('2026-12-07T18:00|90|in|10.00',10,'990000000021','A'),
   pg_temp.row('2026-12-07T18:00|90|in|10.00',10,'990000000021','A')));
 v:=public.preview_receivables_import(p);
 assert not (v->>'can_confirm')::boolean and v->'rows'->1->>'problem' like 'Идентификатор повторяется%',v::text;
 p:=pg_temp.statement('changed',jsonb_build_array(jsonb_set(pg_temp.row('2026-12-07T16:30|81|in|12000.00',12000,'990000000021','Оплата'),'{amount}','12001')));
 assert not (public.preview_receivables_import(p)->>'can_confirm')::boolean,'same identity with another amount blocks';

 -- The owner's BIN is taken only as twelve digits; a customer's BIN stays a customer's even if sent as the owner's.
 p:=pg_temp.statement('owner-is-customer',jsonb_build_array(pg_temp.row('2026-12-07T19:00|95|in|5.00',5,'990000000021','Оплата')))
   ||'{"owner_bin":"990000000021"}';
 assert public.preview_receivables_import(p)->'rows'->0->>'match_reason'='auto_bin','a customer is never own';
 p:=pg_temp.statement('owner-malformed',jsonb_build_array(pg_temp.row('2026-12-07T19:05|96|in|5.00',5,'','Перевод')))
   ||'{"owner_bin":""}';
 assert public.preview_receivables_import(p)->'rows'->0->>'match_reason'='unmatched','an empty BIN is not the owner';
 -- An own operation put back by hand becomes a normal unmatched payment.
 perform public.resolve_bank_line((select id from public.bank_statement_lines where amount=1500.25),'reset',null,null,null);
 assert (select status='unmatched' and customer_id is null from public.bank_statement_lines where amount=1500.25),'reset works as for manual decisions';
end $$;
reset role;
rollback;
\echo 'bank_statement_pdf: all checks passed'
