alter table public.media_assets
  add column thumbnail_object_path text unique,
  add column thumbnail_size_bytes bigint,
  add constraint media_assets_thumbnail_variant check (
    (thumbnail_object_path is null and thumbnail_size_bytes is null)
    or (
      media_type = 'image' and storage_bucket is not null and storage_bucket = 'bouprod-media'
      and thumbnail_object_path is not null
      and thumbnail_object_path in ('assets/' || id || '.thumb.webp', 'assets/' || id || '.thumb.png')
      and thumbnail_size_bytes is not null and thumbnail_size_bytes between 1 and 25165824
    )
  );

-- Editors and admins can change descriptions without changing the identity of
-- any uploaded file, variant, external source, or measurement.
revoke update on public.media_assets from authenticated;
grant update (alt_text_en, alt_text_fr, credits) on public.media_assets to authenticated;

alter policy bouprod_media_staff_upload on storage.objects with check (
  bucket_id = 'bouprod-media'
  and storage.allow_any_operation(array['object.upload', 'tus.upload.create', 'tus.upload.part'])
  and (select private.current_team_role()) in ('administrator', 'editor')
  and name ~ '^assets/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}([.](jpg|png|webp|mp4|webm)|[.]thumb[.](png|webp))$'
);

alter policy bouprod_media_public_delivery on storage.objects using (
  bucket_id = 'bouprod-media'
  and storage.allow_any_operation(array[
    'object.get_authenticated', 'object.get_authenticated_info', 'object.sign', 'object.sign_many'
  ])
  and exists (
    select 1 from public.media_assets as asset
    where asset.storage_bucket = objects.bucket_id
      and (asset.object_path = objects.name or asset.thumbnail_object_path = objects.name)
  )
);

create function public.media_library_stats()
returns table(total bigint, images bigint, videos bigint, stored_bytes bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*), count(*) filter (where media_type = 'image'),
    count(*) filter (where media_type in ('video', 'external_video')),
    coalesce(sum(coalesce(file_size_bytes, 0) + coalesce(thumbnail_size_bytes, 0)), 0)::bigint
  from public.media_assets
  where public.admin_membership_role() is not null;
$$;

revoke all on function public.media_library_stats() from public, anon, authenticated, service_role;
grant execute on function public.media_library_stats() to authenticated;
