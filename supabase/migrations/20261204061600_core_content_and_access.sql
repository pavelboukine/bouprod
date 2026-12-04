create schema private;
revoke all on schema private from public, anon, authenticated, service_role;

create table public.team_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('administrator', 'editor')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en text not null check (name_en ~ '[^[:space:]]'),
  name_fr text not null check (name_fr ~ '[^[:space:]]'),
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.event_series (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title_en text,
  title_fr text,
  description_en text,
  description_fr text,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_series_publication_requires_bilingual_copy check (
    status <> 'published' or (
      coalesce(title_en, '') ~ '[^[:space:]]' and coalesce(title_fr, '') ~ '[^[:space:]]'
      and coalesce(description_en, '') ~ '[^[:space:]]' and coalesce(description_fr, '') ~ '[^[:space:]]'
    )
  )
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  slug text unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title_en text,
  title_fr text,
  description_en text,
  description_fr text,
  event_date date,
  end_date date,
  venue text,
  location text,
  category_id uuid references public.categories (id) on delete restrict,
  event_series_id uuid references public.event_series (id) on delete restrict,
  involvement_en text,
  involvement_fr text,
  attendance integer check (attendance >= 0),
  is_featured boolean not null default false,
  display_order integer not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_event_date_range check (end_date is null or (event_date is not null and end_date >= event_date)),
  constraint projects_publication_requires_complete_content check (
    status <> 'published' or (
      slug is not null and category_id is not null and published_at is not null
      and coalesce(title_en, '') ~ '[^[:space:]]' and coalesce(title_fr, '') ~ '[^[:space:]]'
      and coalesce(description_en, '') ~ '[^[:space:]]' and coalesce(description_fr, '') ~ '[^[:space:]]'
    )
  )
);

create index projects_category_id_idx on public.projects (category_id);
create index projects_event_series_id_idx on public.projects (event_series_id);
create index projects_public_order_idx on public.projects (display_order, slug) where status = 'published';

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  media_type text not null check (media_type in ('image', 'video', 'external_video')),
  storage_bucket text,
  object_path text,
  provider text,
  external_id text,
  original_filename text,
  mime_type text,
  file_size_bytes bigint check (file_size_bytes > 0),
  width integer check (width > 0),
  height integer check (height > 0),
  duration_seconds numeric(12, 3) check (duration_seconds > 0 and duration_seconds <> 'NaN'::numeric),
  alt_text_en text,
  alt_text_fr text,
  credits text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (storage_bucket, object_path),
  unique (provider, external_id),
  constraint media_assets_source check (
    (
      media_type in ('image', 'video')
      and coalesce(storage_bucket, '') ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]*$'
      and coalesce(object_path, '') ~ '[^[:space:]]'
      and object_path !~ '(^/|^[a-zA-Z][a-zA-Z0-9+.-]*:|[?#]|(^|/)\.\.?(/|$))'
      and provider is null and external_id is null
      and (mime_type is null or mime_type like media_type || '/_%')
      and (media_type <> 'image' or duration_seconds is null)
    ) or (
      media_type = 'external_video'
      and provider is not null and provider = 'youtube'
      and coalesce(external_id, '') ~ '^[a-zA-Z0-9_-]{11}$'
      and storage_bucket is null and object_path is null
      and original_filename is null and mime_type is null and file_size_bytes is null
    )
  )
);

create table public.project_media (
  project_id uuid not null references public.projects (id) on delete cascade,
  media_asset_id uuid not null references public.media_assets (id) on delete restrict,
  placement text not null check (placement in ('cover', 'gallery')),
  display_order integer not null default 0,
  primary key (project_id, media_asset_id, placement)
);

create unique index project_media_one_cover_idx on public.project_media (project_id) where placement = 'cover';
create index project_media_asset_id_idx on public.project_media (media_asset_id);

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := old.created_at;
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create function private.set_project_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.published_at := null;
  else
    new.published_at := old.published_at;
  end if;
  if new.status = 'published' then
    if tg_op = 'INSERT' then
      new.published_at := statement_timestamp();
    elsif old.status <> 'published' then
      new.published_at := statement_timestamp();
    end if;
  end if;
  return new;
end;
$$;

create trigger team_members_set_updated_at before update on public.team_members
  for each row execute function private.set_updated_at();
create trigger categories_set_updated_at before update on public.categories
  for each row execute function private.set_updated_at();
create trigger event_series_set_updated_at before update on public.event_series
  for each row execute function private.set_updated_at();
create trigger projects_set_updated_at before update on public.projects
  for each row execute function private.set_updated_at();
create trigger projects_set_published_at before insert or update on public.projects
  for each row execute function private.set_project_published_at();
create trigger media_assets_set_updated_at before update on public.media_assets
  for each row execute function private.set_updated_at();

-- Resolve only the caller's active role, bypassing membership RLS without recursion.
create function private.current_team_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select member.role
  from public.team_members as member
  where member.user_id = auth.uid() and member.is_active;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated, service_role;
revoke all on function private.set_project_published_at() from public, anon, authenticated, service_role;
revoke all on function private.current_team_role() from public, anon, authenticated, service_role;
-- Policy expressions resolve the function at creation time. Keep schema usage
-- private so authenticated callers cannot invoke it by name in their own SQL.
grant execute on function private.current_team_role() to authenticated;

revoke all on public.team_members, public.categories, public.event_series,
  public.projects, public.media_assets, public.project_media
  from public, anon, authenticated, service_role;
grant select on public.categories, public.event_series, public.projects,
  public.media_assets, public.project_media to anon;
grant select, insert, update, delete on public.team_members, public.categories,
  public.event_series, public.projects, public.media_assets, public.project_media to authenticated;

alter table public.team_members enable row level security;
alter table public.categories enable row level security;
alter table public.event_series enable row level security;
alter table public.projects enable row level security;
alter table public.media_assets enable row level security;
alter table public.project_media enable row level security;

create policy team_members_admin_manage on public.team_members
  for all to authenticated using ((select private.current_team_role()) = 'administrator')
  with check ((select private.current_team_role()) = 'administrator');

create policy categories_public_read on public.categories for select to anon, authenticated using (true);
create policy event_series_public_read on public.event_series
  for select to anon, authenticated using (status = 'published');
create policy projects_public_read on public.projects for select to anon, authenticated
  using (
    status = 'published' and (
      event_series_id is null or exists (
        select 1 from public.event_series as series
        where series.id = projects.event_series_id and series.status = 'published'
      )
    )
  );

-- Visibility travels from series to projects to links to media. Keep it acyclic.
create policy project_media_public_read on public.project_media for select to anon, authenticated
  using (exists (select 1 from public.projects as project where project.id = project_media.project_id));
create policy media_assets_public_read on public.media_assets for select to anon, authenticated
  using (exists (select 1 from public.project_media as link where link.media_asset_id = media_assets.id));

-- Apply the same staff rules to all four core content tables. Only admins delete.
do $$
declare
  content_table text;
begin
  foreach content_table in array array['categories', 'event_series', 'projects', 'media_assets'] loop
    execute format('create policy staff_read on public.%I for select to authenticated using ((select private.current_team_role()) in (''administrator'', ''editor''))', content_table);
    execute format('create policy staff_insert on public.%I for insert to authenticated with check ((select private.current_team_role()) in (''administrator'', ''editor''))', content_table);
    execute format('create policy staff_update on public.%I for update to authenticated using ((select private.current_team_role()) in (''administrator'', ''editor'')) with check ((select private.current_team_role()) in (''administrator'', ''editor''))', content_table);
    execute format('create policy admin_delete on public.%I for delete to authenticated using ((select private.current_team_role()) = ''administrator'')', content_table);
  end loop;
end;
$$;

create policy project_media_staff_manage on public.project_media
  for all to authenticated using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
