begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select is((select public from storage.buckets where id = 'bouprod-media'), false, 'media bucket is private');
select is((select file_size_limit from storage.buckets where id = 'bouprod-media'), 25165824::bigint, 'configured bucket limit is 24 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'bouprod-media'),
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'], 'bucket permits only approved raster and web video types');
select ok((select relrowsecurity from pg_class where oid = 'storage.objects'::regclass), 'storage objects are subject to RLS');
select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and policyname like 'bouprod_media_%' and cmd in ('ALL', 'UPDATE', 'DELETE')), 0::bigint,
  'BOUPROD policies grant no object overwrite or delete');

select * from finish();
rollback;
