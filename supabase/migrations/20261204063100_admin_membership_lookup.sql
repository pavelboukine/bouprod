-- Expose only the caller's active role for the administration session check.
-- Membership table access and all existing content policies are unchanged.
create function public.admin_membership_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_team_role();
$$;

revoke all on function public.admin_membership_role() from public, anon, authenticated, service_role;
grant execute on function public.admin_membership_role() to authenticated;
