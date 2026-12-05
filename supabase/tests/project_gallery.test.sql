begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

insert into auth.users (id) values ('61000000-0000-4000-8000-000000000001');
insert into team_members (user_id, role, is_active)
values ('61000000-0000-4000-8000-000000000001', 'editor', true);
insert into projects (id, slug) values ('61000000-0000-4000-8000-000000000002', 'project-gallery-test');
insert into media_assets (id, media_type, storage_bucket, object_path) values
  ('61000000-0000-4000-8000-000000000003', 'image', 'fixtures', 'gallery-a.jpg'),
  ('61000000-0000-4000-8000-000000000004', 'image', 'fixtures', 'gallery-b.jpg'),
  ('61000000-0000-4000-8000-000000000005', 'video', 'fixtures', 'gallery-c.webm');

set local role anon;
select throws_ok($$select save_project_media('61000000-0000-4000-8000-000000000002', '{}', '{}')$$,
  '42501', null, 'anonymous callers cannot execute the media save');
set local role authenticated;
set local request.jwt.claims = '{"sub":"61000000-0000-4000-8000-000000000006","role":"authenticated"}';
select throws_ok($$select save_project_media('61000000-0000-4000-8000-000000000002', '{}', '{}')$$,
  '42501', 'Active team membership required.', 'signed-in nonmembers cannot execute a media save');
set local request.jwt.claims = '{"sub":"61000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select save_project_media(
  '61000000-0000-4000-8000-000000000002', '{}',
  '{61000000-0000-4000-8000-000000000003,61000000-0000-4000-8000-000000000004}',
  null, '61000000-0000-4000-8000-000000000003'
)$$, 'staff can set the cover and gallery together');
select throws_ok($$select save_project_media('61000000-0000-4000-8000-000000000002', '{}', '{}')$$,
  '40001', 'Project media changed. Reload and retry.', 'stale saves are detected');
select throws_ok($$select save_project_media(
  '61000000-0000-4000-8000-000000000002',
  '{61000000-0000-4000-8000-000000000003,61000000-0000-4000-8000-000000000004}',
  '{61000000-0000-4000-8000-000000000003,61000000-0000-4000-8000-000000000003}',
  '61000000-0000-4000-8000-000000000003'
)$$, '23514', 'Gallery assets must be distinct and non-null.', 'duplicates are rejected');
select throws_ok($$select save_project_media(
  '61000000-0000-4000-8000-000000000002',
  '{61000000-0000-4000-8000-000000000003,61000000-0000-4000-8000-000000000004}', '{}',
  '61000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-000000000005'
)$$, '23514', 'A project cover must be an image.', 'video cover fails after the proposed delete');
select is((select count(*) from project_media where project_id = '61000000-0000-4000-8000-000000000002'),
  3::bigint, 'failed save preserves all placements');
select lives_ok($$select save_project_media(
  '61000000-0000-4000-8000-000000000002',
  '{61000000-0000-4000-8000-000000000003,61000000-0000-4000-8000-000000000004}',
  '{61000000-0000-4000-8000-000000000004,61000000-0000-4000-8000-000000000003}',
  '61000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-000000000004'
)$$, 'cover replacement and reorder commit together');
select results_eq($$
  select media_asset_id, display_order from project_media
  where project_id='61000000-0000-4000-8000-000000000002' and placement='gallery' order by display_order
$$, $$values ('61000000-0000-4000-8000-000000000004'::uuid, 0), ('61000000-0000-4000-8000-000000000003'::uuid, 1)$$,
  'gallery positions are consecutive and deterministic');
select is((select media_asset_id from project_media where project_id = '61000000-0000-4000-8000-000000000002' and placement = 'cover'),
  '61000000-0000-4000-8000-000000000004'::uuid, 'the replacement is the only cover');
select lives_ok($$select save_project_media(
  '61000000-0000-4000-8000-000000000002',
  '{61000000-0000-4000-8000-000000000004,61000000-0000-4000-8000-000000000003}',
  '{61000000-0000-4000-8000-000000000004,61000000-0000-4000-8000-000000000003}',
  '61000000-0000-4000-8000-000000000004'
)$$, 'the cover can be cleared');
select is((select count(*) from project_media where project_id = '61000000-0000-4000-8000-000000000002' and placement = 'gallery'),
  2::bigint, 'clearing the cover preserves the gallery');
reset role;
select * from finish();
rollback;
