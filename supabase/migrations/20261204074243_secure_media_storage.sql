insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bouprod-media', 'bouprod-media', false, 25165824,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
);

-- Standard authenticated upload only. A signed upload token could outlive
-- active membership. No UPDATE or DELETE policies are granted for this bucket.
create policy bouprod_media_staff_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'bouprod-media'
    and storage.allow_only_operation('object.upload')
    and (select private.current_team_role()) in ('administrator', 'editor')
    and name ~ '^assets/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp|mp4|webm)$'
  );

create policy bouprod_media_staff_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'bouprod-media'
    and (select private.current_team_role()) in ('administrator', 'editor')
  );

-- The metadata query runs as the caller and inherits the existing visibility
-- chain through project links, projects, and their event series.
create policy bouprod_media_public_delivery on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'bouprod-media'
    and storage.allow_any_operation(array[
      'object.get_authenticated', 'object.get_authenticated_info',
      'object.sign', 'object.sign_many'
    ])
    and exists (
      select 1 from public.media_assets as asset
      where asset.storage_bucket = objects.bucket_id and asset.object_path = objects.name
    )
  );
