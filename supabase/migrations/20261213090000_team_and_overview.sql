-- A single row serializes operations that reduce the active administrator set.
create table private.team_admin_guard (singleton boolean primary key default true check (singleton));
insert into private.team_admin_guard default values;
alter table private.team_admin_guard enable row level security;
revoke all on private.team_admin_guard from public, anon, authenticated, service_role;

create function private.protect_final_administrator()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'Team memberships cannot be truncated.' using errcode = '23514';
  end if;
  if old.is_active and old.role = 'administrator' then
    if tg_op = 'UPDATE' then
      if new.is_active and new.role = 'administrator' then return null; end if;
    end if;
    -- Update the guard row so repeatable-read transactions also serialize or abort.
    update private.team_admin_guard set singleton = true where singleton;
    if not exists (
      select 1 from public.team_members m join auth.users u on u.id = m.user_id
      where m.is_active and m.role = 'administrator' and u.email_confirmed_at is not null
        and coalesce(u.encrypted_password, '') <> ''
    ) then
      raise exception 'At least one active administrator is required.' using errcode = '23514', constraint = 'team_requires_active_administrator';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.protect_final_administrator() from public, anon, authenticated, service_role;
create trigger team_members_keep_administrator after update or delete on public.team_members
  for each row execute function private.protect_final_administrator();
create trigger team_members_prevent_truncate before truncate on public.team_members
  for each statement execute function private.protect_final_administrator();

-- Clients can edit only the two membership controls. Provisioning uses Auth.
revoke insert, update, delete on public.team_members from authenticated;
grant update(role, is_active) on public.team_members to authenticated;

create table private.team_invite_requests (
  email text primary key,
  ticket uuid not null unique default gen_random_uuid(),
  role text not null check (role in ('administrator', 'editor')),
  approved_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '2 minutes'
);
alter table private.team_invite_requests enable row level security;
revoke all on private.team_invite_requests from public, anon, authenticated, service_role;

create function public.reserve_team_invite(address text, member_role text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  invitation uuid;
  existing uuid;
begin
  if (select private.current_team_role()) is distinct from 'administrator' then
    raise exception 'Active administrator required.' using errcode = '42501';
  end if;
  if member_role is null or member_role not in ('administrator','editor')
    or address is null or length(address) > 254 or address <> lower(address)
    or address !~ '^[^[:space:]@]+@[a-z0-9.-]+\.[a-z][a-z0-9-]*$'
  then
    raise exception 'Invalid invitation.' using errcode = '22023';
  end if;

  -- Auth consumes the reservation under this lock in the account transaction.
  perform pg_advisory_xact_lock(19720816, hashtext(address));
  select u.id into existing from auth.users u where lower(u.email) = address limit 1;
  if existing is not null then
    if exists (select 1 from public.team_members m where m.user_id = existing) then
      return jsonb_build_object('result', 'already_member');
    end if;
    return jsonb_build_object('result', 'existing_account');
  end if;
  delete from private.team_invite_requests where expires_at <= now();
  insert into private.team_invite_requests(email, role, approved_by)
    values (address, member_role, auth.uid())
    on conflict (email) do nothing returning ticket into invitation;
  if invitation is null then return jsonb_build_object('result', 'in_progress'); end if;
  return jsonb_build_object('result', 'reserved', 'ticket', invitation);
end;
$$;

create function public.cancel_team_invite(invitation uuid)
returns void language sql security definer set search_path = ''
as $$
  delete from private.team_invite_requests r where r.ticket = invitation;
$$;

create function private.provision_invited_team_member()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  marker text := new.raw_user_meta_data->>'bouprod_invite';
  approval private.team_invite_requests;
begin
  if marker is null then return null; end if;
  perform pg_advisory_xact_lock(19720816, hashtext(lower(new.email)));
  delete from private.team_invite_requests r where r.email = lower(new.email) and r.ticket::text = marker
    and r.expires_at > now() returning r.* into approval;
  if approval.ticket is null or new.email_confirmed_at is not null or coalesce(new.encrypted_password, '') <> '' then
    raise exception 'Invitation approval unavailable.' using errcode = '42501';
  end if;
  perform 1 from public.team_members m where m.user_id = approval.approved_by and m.is_active
    and m.role = 'administrator' for update;
  if not found then raise exception 'Invitation approval unavailable.' using errcode = '42501'; end if;
  insert into public.team_members(user_id, role) values (new.id, approval.role);
  return null;
end;
$$;
revoke all on function private.provision_invited_team_member() from public, anon, authenticated, service_role;
create trigger auth_provision_invited_team_member after insert on auth.users
  for each row execute function private.provision_invited_team_member();

create function public.list_team_members()
returns table (user_id uuid, email text, name text, role text, is_active boolean, invited boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select private.current_team_role()) is distinct from 'administrator' then
    raise exception 'Active administrator required.' using errcode = '42501';
  end if;
  return query select m.user_id, u.email::text,
      left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), nullif(btrim(u.raw_user_meta_data->>'name'), '')), 160),
      m.role, m.is_active, (u.invited_at is not null and (u.email_confirmed_at is null or coalesce(u.encrypted_password, '') = '')), m.updated_at
    from public.team_members m join auth.users u on u.id = m.user_id
    order by m.is_active desc, lower(u.email) nulls last, m.user_id;
end;
$$;

create function public.admin_overview_counts()
returns table (public_projects bigint, project_drafts bigint, media_assets bigint, new_inquiries bigint,
  failed_notifications bigint, pending_notifications bigint)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if (select public.admin_membership_role()) is null then
    raise exception 'Active team member required.' using errcode = '42501';
  end if;
  return query select
    (select count(*) from public.projects p where p.status = 'published' and
      (p.event_series_id is null or exists(select 1 from public.event_series s where s.id = p.event_series_id and s.status = 'published'))),
    (select count(*) from public.projects p where p.status = 'draft'),
    (select count(*) from public.media_assets),
    (select count(*) from public.inquiries i where i.status = 'new'),
    (select count(*) from public.inquiry_notifications n join public.inquiries i on i.id = n.inquiry_id
      where n.status = 'failed' and i.status <> 'spam'),
    (select count(*) from public.inquiry_notifications n join public.inquiries i on i.id = n.inquiry_id
      where n.status = 'pending' and i.status <> 'spam');
end;
$$;

revoke all on function public.reserve_team_invite(text, text), public.cancel_team_invite(uuid),
  public.list_team_members(), public.admin_overview_counts() from public, anon, authenticated, service_role;
grant execute on function public.reserve_team_invite(text, text), public.list_team_members(), public.admin_overview_counts() to authenticated;
grant execute on function public.cancel_team_invite(uuid) to service_role;
