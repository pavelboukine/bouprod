create table public.testimonials (
  id uuid primary key default gen_random_uuid(),
  display_name text,
  subtitle_en text,
  subtitle_fr text,
  quote_en text,
  quote_fr text,
  original_language text check (original_language in ('en', 'fr')),
  project_id uuid references public.projects(id) on delete restrict,
  organization_id uuid references public.organizations(id) on delete restrict,
  placement text not null default 'general' check (placement in ('weddings', 'production', 'general')),
  is_featured boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  permission_to_publish boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint testimonials_publication_requires_permission_and_copy check (
    status <> 'published' or (
      coalesce(display_name, '') ~ '[^[:space:]]'
      and coalesce(quote_en, '') ~ '[^[:space:]]'
      and coalesce(quote_fr, '') ~ '[^[:space:]]'
      and original_language is not null
      and permission_to_publish
      and published_at is not null
    )
  )
);
create index testimonials_project_idx on public.testimonials (project_id) where project_id is not null;
create index testimonials_organization_idx on public.testimonials (organization_id) where organization_id is not null;
create index testimonials_order_idx on public.testimonials (display_order, id);
create trigger testimonials_set_updated_at before update on public.testimonials
  for each row execute function private.set_updated_at();
create trigger testimonials_set_published_at before insert or update on public.testimonials
  for each row execute function private.set_project_published_at();

alter table public.testimonials enable row level security;
revoke all on public.testimonials from public, anon, authenticated;
grant select (id, display_name, subtitle_en, subtitle_fr, quote_en, quote_fr, original_language,
  project_id, organization_id, placement, is_featured, display_order) on public.testimonials to anon;
grant select, insert, update, delete on public.testimonials to authenticated;

-- Public reads run as anon even when an application visitor has an Auth session.
-- Existing project and organization RLS determine whether a reference is visible.
create policy testimonials_public_read on public.testimonials for select to anon using (
  status = 'published' and permission_to_publish
  and (project_id is null or exists (select 1 from public.projects where id = testimonials.project_id))
  and (organization_id is null or exists (select 1 from public.organizations where id = testimonials.organization_id))
);
create policy testimonials_staff_read on public.testimonials for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));
create policy testimonials_staff_insert on public.testimonials for insert to authenticated
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy testimonials_staff_update on public.testimonials for update to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy testimonials_admin_delete on public.testimonials for delete to authenticated
  using ((select private.current_team_role()) = 'administrator' and status <> 'published');

create view public.public_testimonials with (security_barrier = true) as
select id, display_name, subtitle_en, subtitle_fr, quote_en, quote_fr, original_language,
  project_id, organization_id, placement, is_featured, display_order
from public.testimonials;
-- The view owner is deliberately unprivileged and subject to base-table RLS.
-- Ownership transfer requires schema CREATE. This grant is revoked within the migration.
grant create on schema public to anon;
alter view public.public_testimonials owner to anon;
revoke create on schema public from anon;
revoke all on public.public_testimonials from public, anon, authenticated;
grant select on public.public_testimonials to anon, authenticated;

create function public.save_testimonial_order(expected_order uuid[], desired_order uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;
  lock table public.testimonials in share row exclusive mode;
  select coalesce(array_agg(id order by display_order, id), '{}'::uuid[])
    into current_order from public.testimonials;
  if current_order is distinct from expected_order then
    raise exception 'Testimonial order changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null
    or cardinality(desired_order) <> cardinality(current_order)
    or cardinality(desired_order) <> (select count(distinct item) from unnest(desired_order) as item)
    or not (desired_order <@ current_order)
  then
    raise exception 'Testimonial order must contain each testimonial once.' using errcode = '23514';
  end if;
  update public.testimonials as testimonial set display_order = item.position - 1
    from unnest(desired_order) with ordinality as item(id, position)
    where testimonial.id = item.id and testimonial.display_order is distinct from item.position - 1;
end;
$$;
revoke all on function public.save_testimonial_order(uuid[], uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.save_testimonial_order(uuid[], uuid[]) to authenticated;
