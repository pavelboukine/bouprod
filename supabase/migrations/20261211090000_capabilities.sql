create table public.capabilities (
  id uuid primary key default gen_random_uuid(),
  title_en text,
  title_fr text,
  description_en text,
  description_fr text,
  cover_asset_id uuid references public.media_assets(id) on delete restrict,
  placement text not null default 'production' check (placement in ('production', 'weddings', 'both')),
  display_order integer not null default 0 check (display_order >= 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint capabilities_publication_requires_bilingual_copy check (
    status <> 'published' or (
      coalesce(title_en, '') ~ '[^[:space:]]'
      and coalesce(title_fr, '') ~ '[^[:space:]]'
      and coalesce(description_en, '') ~ '[^[:space:]]'
      and coalesce(description_fr, '') ~ '[^[:space:]]'
      and published_at is not null
    )
  )
);
create index capabilities_cover_idx on public.capabilities(cover_asset_id) where cover_asset_id is not null;
create index capabilities_order_idx on public.capabilities(display_order, id);

create table public.capability_projects (
  capability_id uuid not null references public.capabilities(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  display_order integer not null default 0 check (display_order >= 0),
  primary key (capability_id, project_id)
);
create index capability_projects_project_idx on public.capability_projects(project_id);

create trigger capabilities_set_updated_at before update on public.capabilities
  for each row execute function private.set_updated_at();
create trigger capabilities_set_published_at before insert or update on public.capabilities
  for each row execute function private.set_project_published_at();

create function private.check_capability_cover()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.cover_asset_id is not null and not exists (
    select 1 from public.media_assets
      where id = new.cover_asset_id and media_type = 'image' and storage_bucket = 'bouprod-media'
  ) then
    raise exception 'A capability cover must be a BOUPROD library image.' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke all on function private.check_capability_cover() from public, anon, authenticated, service_role;
create trigger capabilities_check_cover after insert or update of cover_asset_id on public.capabilities
  for each row execute function private.check_capability_cover();

alter table public.capabilities enable row level security;
alter table public.capability_projects enable row level security;
revoke all on public.capabilities, public.capability_projects from public, anon, authenticated;
grant select on public.capabilities, public.capability_projects to anon;
grant select, insert, update, delete on public.capabilities, public.capability_projects to authenticated;

create policy capabilities_public_read on public.capabilities for select to anon, authenticated
  using (status = 'published');
create policy capabilities_staff_read on public.capabilities for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));
create policy capabilities_staff_insert on public.capabilities for insert to authenticated
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy capabilities_staff_update on public.capabilities for update to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy capabilities_admin_delete on public.capabilities for delete to authenticated
  using ((select private.current_team_role()) = 'administrator' and status <> 'published');

create policy capability_projects_public_read on public.capability_projects for select to anon, authenticated
  using (exists (select 1 from public.capabilities where id = capability_id)
    and exists (select 1 from public.projects where id = project_id));
create policy capability_projects_staff_manage on public.capability_projects for all to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));

-- The existing Storage policy checks exact variant paths through visible media metadata.
create policy media_assets_public_capability_cover on public.media_assets for select to anon, authenticated
  using (exists (select 1 from public.capabilities where cover_asset_id = media_assets.id));

create function public.save_capability_projects(target_capability uuid, expected_order uuid[], desired_order uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  perform 1 from public.capabilities where id = target_capability for update;
  if not found then
    raise exception 'Capability unavailable.' using errcode = 'P0002';
  end if;
  perform 1 from public.capability_projects where capability_id = target_capability for update;
  select coalesce(array_agg(project_id order by display_order, project_id), '{}'::uuid[])
    into current_order from public.capability_projects where capability_id = target_capability;
  if current_order is distinct from expected_order then
    raise exception 'Related projects changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null or cardinality(desired_order) <> (
    select count(distinct item) from unnest(desired_order) as item
  ) then
    raise exception 'Related projects must be distinct and non-null.' using errcode = '23514';
  end if;
  delete from public.capability_projects
    where capability_id = target_capability and not (project_id = any(desired_order));
  insert into public.capability_projects (capability_id, project_id, display_order)
    select target_capability, item.id, item.position - 1 from unnest(desired_order) with ordinality as item(id, position)
    on conflict (capability_id, project_id) do update set display_order = excluded.display_order
      where capability_projects.display_order is distinct from excluded.display_order;
end;
$$;

create function public.save_capability_order(expected_order uuid[], desired_order uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  lock table public.capabilities in share row exclusive mode;
  select coalesce(array_agg(id order by display_order, id), '{}'::uuid[]) into current_order from public.capabilities;
  if current_order is distinct from expected_order then
    raise exception 'Capability order changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null
    or cardinality(desired_order) <> cardinality(current_order)
    or cardinality(desired_order) <> (select count(distinct item) from unnest(desired_order) as item)
    or not (desired_order <@ current_order)
  then
    raise exception 'Capability order must contain each record once.' using errcode = '23514';
  end if;
  update public.capabilities as capability set display_order = item.position - 1
    from unnest(desired_order) with ordinality as item(id, position)
    where capability.id = item.id and capability.display_order is distinct from item.position - 1;
end;
$$;
revoke all on function public.save_capability_projects(uuid, uuid[], uuid[]), public.save_capability_order(uuid[], uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.save_capability_projects(uuid, uuid[], uuid[]), public.save_capability_order(uuid[], uuid[]) to authenticated;
