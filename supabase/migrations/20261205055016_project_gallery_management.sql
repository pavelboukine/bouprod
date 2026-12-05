-- Check direct writes as well as writes through the transaction below.
create function private.check_project_cover_image()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.placement = 'cover' and not exists (
    select 1 from public.media_assets where id = new.media_asset_id and media_type = 'image'
  ) then
    raise exception 'A project cover must be an image.' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function private.check_project_cover_image() from public, anon, authenticated, service_role;

create trigger project_media_cover_image
after insert or update of placement, media_asset_id on public.project_media
for each row execute function private.check_project_cover_image();

create function public.save_project_media(
  target_project uuid,
  expected_gallery uuid[],
  gallery uuid[],
  expected_cover uuid default null,
  cover uuid default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_cover uuid;
  current_gallery uuid[];
begin
  if public.admin_membership_role() is null then
    raise exception 'Active team membership required.' using errcode = '42501';
  end if;

  -- Serializes workspace saves and conflicts with FK checks on new links.
  perform 1 from public.projects where id = target_project for update;
  if not found then
    raise exception 'Project unavailable.' using errcode = 'P0002';
  end if;
  perform 1 from public.project_media where project_id = target_project for update;

  select media_asset_id into current_cover from public.project_media
    where project_id = target_project and placement = 'cover';
  select coalesce(array_agg(media_asset_id order by display_order, media_asset_id), '{}'::uuid[])
    into current_gallery from public.project_media where project_id = target_project and placement = 'gallery';

  if current_gallery is distinct from expected_gallery or current_cover is distinct from expected_cover then
    raise exception 'Project media changed. Reload and retry.' using errcode = '40001';
  end if;
  if gallery is null or cardinality(gallery) <> (select count(distinct item) from unnest(gallery) as item) then
    raise exception 'Gallery assets must be distinct and non-null.' using errcode = '23514';
  end if;

  delete from public.project_media
    where project_id = target_project
      and ((placement = 'cover' and media_asset_id is distinct from cover)
        or (placement = 'gallery' and not (media_asset_id = any(gallery))));

  if cover is not null and cover is distinct from current_cover then
    insert into public.project_media (project_id, media_asset_id, placement)
    values (target_project, cover, 'cover');
  end if;

  insert into public.project_media (project_id, media_asset_id, placement, display_order)
    select target_project, item, 'gallery', position - 1
    from unnest(gallery) with ordinality as items(item, position)
  on conflict (project_id, media_asset_id, placement)
    do update set display_order = excluded.display_order
    where project_media.display_order is distinct from excluded.display_order;
end;
$$;

revoke all on function public.save_project_media(uuid, uuid[], uuid[], uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.save_project_media(uuid, uuid[], uuid[], uuid, uuid) to authenticated;
