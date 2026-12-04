begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

select ok(has_column_privilege('authenticated', 'public.media_assets', 'alt_text_en', 'UPDATE'), 'staff metadata column can be updated subject to RLS');
select ok(not has_column_privilege('authenticated', 'public.media_assets', 'object_path', 'UPDATE'), 'client cannot change original path');
select ok(not has_column_privilege('authenticated', 'public.media_assets', 'thumbnail_object_path', 'UPDATE'), 'client cannot change thumbnail path');
select ok(not has_function_privilege('anon', 'public.media_library_stats()', 'EXECUTE'), 'anonymous client cannot call the staff stats RPC');
select throws_ok($stmt$
  insert into media_assets(id, media_type, storage_bucket, object_path, thumbnail_object_path, thumbnail_size_bytes)
  values ('60000000-0000-4000-8000-000000000001','image','bouprod-media','assets/primary.webp','assets/unrelated.thumb.webp',100)
$stmt$, '23514', null, 'thumbnail path must be derived from asset ID');
set local role authenticated;
set local request.jwt.claims = '{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select total from public.media_library_stats()), 0::bigint, 'non-members see no staff totals');
reset role;
select * from finish();
rollback;
