alter table public.projects
  add column featured_order integer,
  add constraint projects_featured_order check (
    featured_order is null or (is_featured and featured_order >= 0)
  );

create function public.save_featured_projects(expected_order uuid[], desired_order uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_order uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;

  -- Include ordinary project edits that can add or remove a featured project.
  lock table public.projects in share row exclusive mode;
  select coalesce(array_agg(id order by featured_order nulls last, display_order, slug nulls last, id), '{}'::uuid[])
    into current_order from public.projects where is_featured;
  if current_order is distinct from expected_order then
    raise exception 'Featured selection changed. Reload and retry.' using errcode = '40001';
  end if;
  if desired_order is null or cardinality(desired_order) <> (
    select count(*) from public.projects where id = any(desired_order)
  ) then
    raise exception 'Featured projects must exist and be distinct.' using errcode = '23514';
  end if;

  update public.projects set is_featured = false, featured_order = null
    where is_featured and not (id = any(desired_order));
  update public.projects as project
    set is_featured = true, featured_order = item.position - 1
    from unnest(desired_order) with ordinality as item(id, position)
    where project.id = item.id and (
      not project.is_featured or project.featured_order is distinct from item.position - 1
    );
end;
$$;

create function public.set_event_series_publication(
  target_series uuid, expected_updated_at timestamptz, next_status text, expected_published_editions bigint
)
returns public.event_series
language plpgsql
security invoker
set search_path = ''
as $$
declare
  updated_series public.event_series;
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;

  -- Hold edition associations and statuses stable between the count and update.
  lock table public.projects in share row exclusive mode;
  if expected_published_editions is distinct from (
    select count(*) from public.projects where event_series_id = target_series and status = 'published'
  ) then
    raise exception 'Published editions changed. Review the impact again.' using errcode = '40001';
  end if;

  update public.event_series set status = next_status
    where id = target_series and updated_at = expected_updated_at and status <> next_status
    returning * into updated_series;
  if not found then
    raise exception 'Event series changed. Reload and retry.' using errcode = '40001';
  end if;
  return updated_series;
end;
$$;

revoke all on function public.save_featured_projects(uuid[], uuid[]),
  public.set_event_series_publication(uuid, timestamptz, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.save_featured_projects(uuid[], uuid[]),
  public.set_event_series_publication(uuid, timestamptz, text, bigint) to authenticated;
