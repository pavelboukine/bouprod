create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name ~ '[^[:space:]]'),
  website_url text check (
    website_url ~* '^https?://([a-z0-9][a-z0-9.-]*|\[[a-f0-9:]+\])(:[0-9]+)?([/?#][^[:space:][:cntrl:]]*)?$'
    and position(chr(92) in website_url) = 0
  ),
  description_en text,
  description_fr text,
  logo_asset_id uuid references public.media_assets(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  is_featured boolean not null default false,
  featured_order integer check (featured_order is null or (is_featured and featured_order >= 0)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index organizations_name_unique_idx on public.organizations (lower(btrim(name)));
create index organizations_logo_idx on public.organizations (logo_asset_id) where logo_asset_id is not null;

create table public.project_organizations (
  project_id uuid not null references public.projects(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  relationship text not null check (relationship in (
    'client', 'sponsor', 'production_partner', 'creative_collaborator', 'venue_partner'
  )),
  display_order integer not null default 0 check (display_order >= 0),
  primary key (project_id, organization_id)
);
create index project_organizations_organization_idx on public.project_organizations (organization_id);

create trigger organizations_set_updated_at before update on public.organizations
  for each row execute function private.set_updated_at();

create function private.check_organization_logo()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.logo_asset_id is not null and not exists (
    select 1 from public.media_assets where id = new.logo_asset_id and media_type = 'image' and storage_bucket = 'bouprod-media'
  ) then
    raise exception 'A logo must be a BOUPROD library image.' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke all on function private.check_organization_logo() from public, anon, authenticated, service_role;
create trigger organizations_check_logo after insert or update of logo_asset_id on public.organizations
  for each row execute function private.check_organization_logo();

-- Read only the counterpart's status. A normal organization SELECT here
-- would recurse through organizations_public_read and the association policy.
create function private.organization_is_published(target uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.organizations where id = target and status = 'published');
$$;
revoke all on function private.organization_is_published(uuid) from public, anon, authenticated, service_role;
grant execute on function private.organization_is_published(uuid) to anon, authenticated;

alter table public.organizations enable row level security;
alter table public.project_organizations enable row level security;
revoke all on public.organizations, public.project_organizations from public, anon, authenticated, service_role;
grant select on public.organizations, public.project_organizations to anon;
grant select, insert, update, delete on public.organizations, public.project_organizations to authenticated;

create policy organizations_public_read on public.organizations for select to anon, authenticated
  using (status = 'published' and (
    is_featured or exists (select 1 from public.project_organizations where organization_id = organizations.id)
  ));
create policy project_organizations_public_read on public.project_organizations for select to anon, authenticated
  using (
    (select private.organization_is_published(organization_id))
    and exists (select 1 from public.projects where id = project_id)
  );
create policy organizations_staff_read on public.organizations for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));
create policy organizations_staff_insert on public.organizations for insert to authenticated
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy organizations_staff_update on public.organizations for update to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy organizations_admin_delete on public.organizations for delete to authenticated
  using ((select private.current_team_role()) = 'administrator');
create policy project_organizations_staff_manage on public.project_organizations for all to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));

-- Storage already looks up the exact primary or thumbnail path through media_assets RLS.
create policy media_assets_public_organization_logo on public.media_assets for select to anon, authenticated
  using (exists (select 1 from public.organizations where logo_asset_id = media_assets.id));

create function public.save_project_organizations(target_project uuid, expected_links jsonb, desired_links jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_links jsonb;
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = target_project for update;
  if not found then
    raise exception 'Project unavailable.' using errcode = 'P0002';
  end if;
  perform 1 from public.project_organizations where project_id = target_project for update;
  select coalesce(jsonb_agg(jsonb_build_object('organization_id', organization_id, 'relationship', relationship)
    order by display_order, organization_id), '[]'::jsonb)
    into current_links from public.project_organizations where project_id = target_project;
  if current_links is distinct from expected_links then
    raise exception 'Project organizations changed. Reload and retry.' using errcode = '40001';
  end if;
  if jsonb_typeof(desired_links) is distinct from 'array' then
    raise exception 'An ordered array of links is required.' using errcode = '23514';
  end if;
  if jsonb_array_length(desired_links) <> (
    select count(distinct item->>'organization_id') from jsonb_array_elements(desired_links) as item
  ) then
    raise exception 'Organizations must be distinct.' using errcode = '23514';
  end if;

  delete from public.project_organizations as link where project_id = target_project and not exists (
    select 1 from jsonb_array_elements(desired_links) as item where (item->>'organization_id')::uuid = link.organization_id
  );
  insert into public.project_organizations (project_id, organization_id, relationship, display_order)
    select target_project, (item->>'organization_id')::uuid, item->>'relationship', position - 1
    from jsonb_array_elements(desired_links) with ordinality as links(item, position)
  on conflict (project_id, organization_id)
    do update set relationship = excluded.relationship, display_order = excluded.display_order
    where (project_organizations.relationship, project_organizations.display_order)
      is distinct from (excluded.relationship, excluded.display_order);
end;
$$;

create function public.save_featured_organizations(expected_order uuid[], desired_order uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  lock table public.organizations in share row exclusive mode;
  select coalesce(array_agg(id order by featured_order nulls last, name, id), '{}'::uuid[])
    into current_order from public.organizations where is_featured;
  if current_order is distinct from expected_order then
    raise exception 'Featured organizations changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null or cardinality(desired_order) <> (
    select count(*) from public.organizations where id = any(desired_order)
  ) then
    raise exception 'Featured organizations must exist and be distinct.' using errcode = '23514';
  end if;
  update public.organizations set is_featured = false, featured_order = null
    where is_featured and not (id = any(desired_order));
  update public.organizations as organization set is_featured = true, featured_order = item.position - 1
    from unnest(desired_order) with ordinality as item(id, position)
    where organization.id = item.id and (
      not organization.is_featured or organization.featured_order is distinct from item.position - 1
    );
end;
$$;

revoke all on function public.save_project_organizations(uuid, jsonb, jsonb), public.save_featured_organizations(uuid[], uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.save_project_organizations(uuid, jsonb, jsonb), public.save_featured_organizations(uuid[], uuid[])
  to authenticated;
