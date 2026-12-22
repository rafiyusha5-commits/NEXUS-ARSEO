-- The shipment of a customer order gets its own right (owner request 22.12.2026: «Делай право отгрузки»): the logistics
-- director and the senior logistics manager post the shipment without the right to change orders and prices.
--
-- * New right sales.fulfill. fulfill_customer_order asks for sales.fulfill and inventory.move (before: sales.manage and
--   inventory.move); so does the assistant's shipment. Everything else on an order still needs sales.manage / sales.reserve;
--   a past sale stays with the administrator.
-- * Nobody loses the shipment: the right goes to every role that has sales.manage now, and personal exceptions to
--   sales.manage (allow and deny, with their terms) are repeated for it. Without inventory.move it ships nothing, as before.
-- * Rights are given once, when the right is created: a repeated run returns nothing the administrator took away since.
-- One statement, so it is applied as a whole or not at all.
do $migration$
declare
  v_permission uuid;
  v_function text;
  v_definition text;
  v_old constant text := $q$private.has_permission('sales.manage')$q$;
  v_new constant text := $q$private.has_permission('sales.fulfill')$q$;
begin
  insert into public.permissions(code, module, action, name, description)
  values ('sales.fulfill', 'sales', 'fulfill', 'Клиентские заказы: отгрузка',
          'Провести отгрузку подтверждённого заказа. Нужно вместе с правом «Остатки: движение»; менять заказ и цены не даёт')
  on conflict (code) do nothing
  returning id into v_permission;

  if v_permission is not null then
    insert into public.role_permissions(role_id, permission_id, granted)
    select r.id, v_permission, true
      from public.app_roles r
     where r.code in ('logistics_director', 'senior_logistics_manager')
        or exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
                    where rp.role_id = r.id and p.code = 'sales.manage' and rp.granted)
    on conflict (role_id, permission_id) do nothing;

    insert into public.user_permission_overrides(user_id, permission_id, effect, scope, reason, granted_by, expires_at)
    select o.user_id, v_permission, o.effect, o.scope, o.reason || ' (перенесено с права «Клиентские заказы: управление»)', o.granted_by, o.expires_at
      from public.user_permission_overrides o join public.permissions p on p.id = o.permission_id
     where p.code = 'sales.manage' and o.revoked_at is null and (o.expires_at is null or o.expires_at > now());
  end if;

  -- The current definitions are patched, not repeated: later migrations changed fulfill_customer_order in place.
  foreach v_function in array array['public.fulfill_customer_order(uuid)', 'private.require_assistant_order_access()'] loop
    v_definition := pg_get_functiondef(v_function::regprocedure);
    if position(v_new in v_definition) = 0 then
      if (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 then
        raise exception 'Unknown definition of %', v_function;
      end if;
      execute replace(v_definition, v_old, v_new);
    end if;
  end loop;
end $migration$;
