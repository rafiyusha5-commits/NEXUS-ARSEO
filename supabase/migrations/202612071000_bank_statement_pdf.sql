-- Bank statements as PDF (owner decisions of 07.12.2026, damirator1-afk; docs/receivables-import-safety.md):
--   * the identity of an operation in a bank statement that carries no operation ID of the bank (the PDF of Alatau City
--     Bank) is built by Nexus from the statement itself: the account and currency, the date and time of the operation to
--     the minute, the bank's document number, the direction and the amount (identity_source 'statement'). The same
--     statement loaded again, or another statement covering the same days, finds the same operations; two operations
--     with the same identity inside one file still block the file. No manual ID is asked for such rows;
--   * an incoming payment whose payer is the owner of the statement itself (the BIN in the statement's header) is not a
--     customer's payment: a transfer between own accounts, a deposit returned or its interest. It is recorded as «not a
--     customer» with that reason at once, like a manual «ignore»; it can be put back to unmatched as before.
-- Only the guarded plan and confirmation of 202609279600/9800 change, in place, as those migrations did; the ledger
-- writer, the debt rules and the matching to customers stay as they are.
begin;

do $$ declare definition text; old_block text; new_block text; begin
 definition:=replace(pg_get_functiondef('private.receivables_import_plan(jsonb)'::regprocedure),chr(13),'');
 -- 1. The statement's own identity is accepted like the bank's ID.
 old_block:=$old$elsif r->>'identity_source' not in ('bank','manual') or r->>'identity_source' is null then issue:='Укажите источник идентификатора';$old$;
 new_block:=$new$elsif r->>'identity_source' not in ('bank','manual','statement') or r->>'identity_source' is null then issue:='Укажите источник идентификатора';$new$;
 if position(new_block in definition)=0 then
  if position(old_block in definition)=0 then raise exception 'Import plan changed: review the statement identity before applying'; end if;
  definition:=replace(definition,old_block,new_block);
 end if;
 -- 2. A payment from the owner of the statement, not from a customer.
 old_block:=$old$     else why:='unmatched'; end if;
     if old.id is not null then c:=old.customer_id; sid:=old.sale_id; why:='duplicate'; end if;$old$;
 new_block:=$new$     else why:='unmatched'; end if;
     -- The payer is the owner of the statement (its header's BIN): own accounts, a deposit or its interest.
     if c is null and why='unmatched' and coalesce(p->>'owner_bin','') ~ '^\d{12}$'
        and regexp_replace(coalesce(r->>'payer_bin',''),'\D','','g')=p->>'owner_bin' then why:='own'; end if;
     if old.id is not null then c:=old.customer_id; sid:=old.sale_id; why:='duplicate'; end if;$new$;
 if position(new_block in definition)=0 then
  if position(old_block in definition)=0 then raise exception 'Import plan changed: review own operations before applying'; end if;
  definition:=replace(definition,old_block,new_block);
 end if;
 execute definition;

 definition:=replace(pg_get_functiondef('public.confirm_receivables_import(uuid,jsonb,text)'::regprocedure),chr(13),'');
 old_block:=$old$         status=case when c is null then 'unmatched' else 'matched' end,$old$;
 new_block:=$new$         status=case when c is not null then 'matched' when e->>'match_reason'='own' then 'ignored' else 'unmatched' end,
         note=case when c is null and e->>'match_reason'='own'
           then 'Свои счета: плательщик — владелец выписки (перевод между своими счетами, вклад или проценты)' else note end,
         resolved_by=case when c is null and e->>'match_reason'='own' then auth.uid() else resolved_by end,
         resolved_at=case when c is null and e->>'match_reason'='own' then now() else resolved_at end,$new$;
 if position(new_block in definition)=0 then
  if position(old_block in definition)=0 then raise exception 'Import confirmation changed: review own operations before applying'; end if;
  execute replace(definition,old_block,new_block);
 end if;
end $$;

commit;
