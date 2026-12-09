-- 064_audit_user_access.sql
-- Add write_audit_log recording to public.admin_set_user_access when write_audit_log exists.
-- Safe and idempotent across environments (checks write_audit_log existence).

create or replace function public.admin_set_user_access(
  target_user_id uuid,
  denied boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  admin_count integer;
  target_email text;
begin
  if target_user_id is null then
    raise exception 'Target user is required';
  end if;

  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  if auth.uid() = target_user_id then
    raise exception 'You cannot change your own account here.';
  end if;

  select email into target_email
  from auth.users
  where id = target_user_id;

  if not found then
    raise exception 'User was not found in authentication.';
  end if;

  if exists (
    select 1 from public.profiles
    where id = target_user_id and role = 'admin'
  ) then
    select count(*) into admin_count
    from public.profiles
    where role = 'admin';

    if admin_count <= 1 then
      raise exception 'Cannot remove access for the last admin.';
    end if;
  end if;

  update auth.users
  set
    banned_until = case
      when denied then now() + interval '100 years'
      else null
    end,
    raw_app_meta_data =
      coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('access_denied', denied)
  where id = target_user_id;

  if to_regprocedure('public.write_audit_log(text,uuid,uuid,jsonb)') is not null then
    perform public.write_audit_log(
      case when denied then 'user_access_denied' else 'user_access_restored' end,
      auth.uid(),
      target_user_id,
      jsonb_build_object(
        'denied', denied,
        'target_email', target_email,
        'source', 'admin_set_user_access'
      )
    );
  end if;

  return denied;
end;
$$;

revoke all on function public.admin_set_user_access(uuid, boolean) from public;
grant execute on function public.admin_set_user_access(uuid, boolean) to authenticated;
