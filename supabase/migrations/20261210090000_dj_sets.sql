create table public.dj_sets (
  id uuid primary key default gen_random_uuid(),
  title text,
  artist_name text default 'Boukine',
  youtube_video_id text unique check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  description_en text,
  description_fr text,
  recording_date date,
  recording_location text,
  genre text,
  thumbnail_asset_id uuid references public.media_assets(id) on delete restrict,
  project_id uuid references public.projects(id) on delete restrict,
  is_featured boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint dj_sets_publication_requires_video check (
    status <> 'published' or (
      coalesce(title, '') ~ '[^[:space:]]'
      and coalesce(artist_name, '') ~ '[^[:space:]]'
      and youtube_video_id is not null
      and published_at is not null
    )
  )
);
create index dj_sets_project_idx on public.dj_sets(project_id) where project_id is not null;
create index dj_sets_thumbnail_idx on public.dj_sets(thumbnail_asset_id) where thumbnail_asset_id is not null;
create index dj_sets_order_idx on public.dj_sets(display_order, id);

create trigger dj_sets_set_updated_at before update on public.dj_sets
  for each row execute function private.set_updated_at();
create trigger dj_sets_set_published_at before insert or update on public.dj_sets
  for each row execute function private.set_project_published_at();

create function private.check_dj_set_thumbnail()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.thumbnail_asset_id is not null and not exists (
    select 1 from public.media_assets
      where id = new.thumbnail_asset_id and media_type = 'image' and storage_bucket = 'bouprod-media'
  ) then
    raise exception 'A custom thumbnail must be a BOUPROD library image.' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke all on function private.check_dj_set_thumbnail() from public, anon, authenticated, service_role;
create trigger dj_sets_check_thumbnail after insert or update of thumbnail_asset_id on public.dj_sets
  for each row execute function private.check_dj_set_thumbnail();

alter table public.dj_sets enable row level security;
revoke all on public.dj_sets from public, anon, authenticated;
grant select on public.dj_sets to anon;
grant select, insert, update, delete on public.dj_sets to authenticated;

create policy dj_sets_public_read on public.dj_sets for select to anon, authenticated
  using (status = 'published' and (project_id is null or exists (select 1 from public.projects where id = dj_sets.project_id)));
create policy dj_sets_staff_read on public.dj_sets for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));
create policy dj_sets_staff_insert on public.dj_sets for insert to authenticated
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy dj_sets_staff_update on public.dj_sets for update to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy dj_sets_admin_delete on public.dj_sets for delete to authenticated
  using ((select private.current_team_role()) = 'administrator' and status <> 'published');

-- Storage already checks the exact primary or thumbnail path through media_assets RLS.
create policy media_assets_public_dj_set_thumbnail on public.media_assets for select to anon, authenticated
  using (exists (select 1 from public.dj_sets where thumbnail_asset_id = media_assets.id));

create function public.save_dj_set_order(expected_order uuid[], desired_order uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  lock table public.dj_sets in share row exclusive mode;
  select coalesce(array_agg(id order by display_order, id), '{}'::uuid[])
    into current_order from public.dj_sets;
  if current_order is distinct from expected_order then
    raise exception 'DJ set order changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null
    or cardinality(desired_order) <> cardinality(current_order)
    or cardinality(desired_order) <> (select count(distinct item) from unnest(desired_order) as item)
    or not (desired_order <@ current_order)
  then
    raise exception 'DJ set order must contain each set once.' using errcode = '23514';
  end if;
  update public.dj_sets as dj_set set display_order = item.position - 1
    from unnest(desired_order) with ordinality as item(id, position)
    where dj_set.id = item.id and dj_set.display_order is distinct from item.position - 1;
end;
$$;
revoke all on function public.save_dj_set_order(uuid[], uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.save_dj_set_order(uuid[], uuid[]) to authenticated;
