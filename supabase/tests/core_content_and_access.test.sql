begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Synthetic identities and content exist only within this transaction.
insert into auth.users (id, raw_user_meta_data) values
  ('10000000-0000-0000-0000-000000000001', '{}'),
  ('10000000-0000-0000-0000-000000000002', '{}'),
  ('10000000-0000-0000-0000-000000000003', '{"role":"administrator"}'),
  ('10000000-0000-0000-0000-000000000004', '{}');

insert into team_members (user_id, role, is_active) values
  ('10000000-0000-0000-0000-000000000001', 'administrator', true),
  ('10000000-0000-0000-0000-000000000002', 'editor', true),
  ('10000000-0000-0000-0000-000000000004', 'administrator', false);

insert into categories (id, slug, name_en, name_fr) values
  ('20000000-0000-0000-0000-000000000001', 'test-category', 'Test event', 'Événement test');

insert into event_series (id, slug, title_en, title_fr, description_en, description_fr, status) values
  ('30000000-0000-0000-0000-000000000001', 'test-public-series', 'Test series', 'Série test', 'Summary', 'Résumé', 'published'),
  ('30000000-0000-0000-0000-000000000002', 'test-draft-series', null, null, null, null, 'draft'),
  ('30000000-0000-0000-0000-000000000003', 'test-archived-series', null, null, null, null, 'archived');

insert into projects (id, slug, title_en, title_fr, description_en, description_fr, category_id, event_series_id, status) values
  ('40000000-0000-0000-0000-000000000001', 'test-public-project', 'Show', 'Spectacle', 'Description', 'Description',
    '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'published'),
  ('40000000-0000-0000-0000-000000000002', 'test-draft-project', null, null, null, null, null, null, 'draft'),
  ('40000000-0000-0000-0000-000000000003', 'test-archived-project', null, null, null, null, null, null, 'archived'),
  ('40000000-0000-0000-0000-000000000004', 'test-hidden-edition', 'Hidden edition', 'Édition cachée', 'Description', 'Description',
    '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'published'),
  ('40000000-0000-0000-0000-000000000005', 'test-independent-project', 'Show', 'Spectacle', 'Description', 'Description',
    '20000000-0000-0000-0000-000000000001', null, 'published');

insert into media_assets (id, media_type, storage_bucket, object_path, mime_type) values
  ('50000000-0000-0000-0000-000000000001', 'image', 'test-media', 'public/cover.jpg', 'image/jpeg'),
  ('50000000-0000-0000-0000-000000000002', 'video', 'test-media', 'draft/clip.mp4', 'video/mp4');
insert into media_assets (id, media_type, provider, external_id) values
  ('50000000-0000-0000-0000-000000000003', 'external_video', 'youtube', 'TESTVIDEO01');

insert into project_media (project_id, media_asset_id, placement) values
  ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'cover'),
  ('40000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', 'gallery'),
  ('40000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000002', 'gallery'),
  ('40000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000002', 'gallery');

set local role anon;
select is((select array_agg(slug order by slug) from projects where id::text like '40000000-0000-0000-0000-%'),
  array['test-independent-project', 'test-public-project'], 'anonymous sees published standalone projects and visible editions');
select is((select array_agg(slug) from event_series where id::text like '30000000-0000-0000-0000-%'), array['test-public-series'], 'only published series are public');
select is((select name_fr from categories where slug = 'test-category'), 'Événement test', 'anonymous can read French category names');
select is((select count(*) from project_media where project_id::text like '40000000-0000-0000-0000-%'), 1::bigint, 'relationships are visible only for visible projects');
select is((select object_path from media_assets where id::text like '50000000-0000-0000-0000-%'), 'public/cover.jpg', 'shared media is public through the published link only');
select throws_ok('select * from team_members', '42501', null, 'anonymous cannot read memberships');
select throws_ok('insert into projects default values', '42501', null, 'anonymous cannot insert');
select throws_ok('update projects set is_featured = true', '42501', null, 'anonymous cannot update');
select throws_ok('delete from projects', '42501', null, 'anonymous cannot delete');
select ok(not has_function_privilege('anon', (select oid from pg_proc where pronamespace = (select oid from pg_namespace where nspname = 'private') and proname = 'current_team_role'), 'execute'), 'anonymous cannot execute role helper');
select throws_ok('select private.current_team_role()', '42501', null, 'anonymous cannot call private helper');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated","user_metadata":{"role":"administrator"}}';
select is((select count(*) from projects where id::text like '40000000-0000-0000-0000-%'), 2::bigint, 'non-member sees only public projects despite untrusted role metadata');
select is((select count(*) from team_members), 0::bigint, 'non-member cannot list members');
select throws_ok('insert into projects default values', '42501', null, 'non-member cannot create project');
with changed as (update projects set is_featured = true where id = '40000000-0000-0000-0000-000000000001' returning 1)
select is((select count(*) from changed), 0::bigint, 'non-member cannot update projects');
with removed as (delete from projects where id = '40000000-0000-0000-0000-000000000001' returning 1)
select is((select count(*) from removed), 0::bigint, 'non-member cannot delete projects');
select throws_ok($stmt$insert into team_members values ('10000000-0000-0000-0000-000000000003', 'administrator')$stmt$,
  '42501', null, 'non-member cannot enroll themselves');
select throws_ok('select private.current_team_role()', '42501', null, 'authenticated client cannot directly call role helper');
select ok(not has_function_privilege('authenticated', (select oid from pg_proc where pronamespace = (select oid from pg_namespace where nspname = 'private') and proname = 'set_updated_at'), 'execute'), 'trigger function execution is restricted');
select ok(not has_function_privilege('authenticated', (select oid from pg_proc where pronamespace = (select oid from pg_namespace where nspname = 'private') and proname = 'set_project_published_at'), 'execute'), 'publication trigger execution is restricted');

set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*) from projects where id::text like '40000000-0000-0000-0000-%'), 2::bigint, 'inactive administrator sees only public projects');
select is((select count(*) from team_members), 0::bigint, 'inactive administrator cannot see members');
select throws_ok('insert into projects default values', '42501', null, 'inactive administrator cannot write content');

set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from projects where id::text like '40000000-0000-0000-0000-%'), 5::bigint, 'editor can read projects in all states');
select is((select count(*) from event_series where id::text like '30000000-0000-0000-0000-%'), 3::bigint, 'editor can read unpublished series');
select is((select count(*) from media_assets where id::text like '50000000-0000-0000-0000-%'), 3::bigint, 'editor can see draft and unattached media');
select lives_ok($stmt$insert into projects (id) values ('40000000-0000-0000-0000-000000000006')$stmt$, 'editor can insert an incomplete draft');
select lives_ok($stmt$update projects set slug = 'test-editor-project', title_en = 'Show', title_fr = 'Spectacle',
  description_en = 'Summary', description_fr = 'Résumé', category_id = '20000000-0000-0000-0000-000000000001'
  where id = '40000000-0000-0000-0000-000000000006'$stmt$, 'editor can edit a draft');
select throws_ok($stmt$update projects set status = 'published', description_fr = E' \t\n' where slug = 'test-editor-project'$stmt$,
  '23514', null, 'publication rejects whitespace-only translations');
select throws_ok($stmt$update projects set status = 'published', title_en = null where slug = 'test-editor-project'$stmt$,
  '23514', null, 'publication rejects missing titles');
select throws_ok($stmt$update projects set status = 'published', category_id = null where slug = 'test-editor-project'$stmt$,
  '23514', null, 'publication requires a category');
select throws_ok($stmt$update projects set status = 'published', slug = null where slug = 'test-editor-project'$stmt$,
  '23514', null, 'publication requires a slug');
select throws_ok($stmt$update projects set slug = 'Invalid Slug' where slug = 'test-editor-project'$stmt$,
  '23514', null, 'slug format applies to drafts as well');
select lives_ok($stmt$update projects set status = 'published' where slug = 'test-editor-project'$stmt$,
  'editor may publish without media');
select ok((select published_at is not null from projects where slug = 'test-editor-project'), 'publishing records a timestamp');
with changed as (update projects set published_at = null where slug = 'test-editor-project' returning published_at)
select is((select count(published_at) from changed), 1::bigint, 'clients cannot clear the publication timestamp');
select lives_ok($stmt$update projects set status = 'archived' where slug = 'test-editor-project'$stmt$, 'editor can archive');
select ok((select status = 'archived' and published_at is not null from projects where slug = 'test-editor-project'),
  'archiving retains the last publication timestamp');
with removed as (delete from projects where slug = 'test-editor-project' returning 1)
select is((select count(*) from removed), 0::bigint, 'editor cannot permanently delete projects');
with removed as (delete from categories where slug = 'test-category' returning 1)
select is((select count(*) from removed), 0::bigint, 'editor cannot delete categories');
with removed as (delete from event_series where slug = 'test-public-series' returning 1)
select is((select count(*) from removed), 0::bigint, 'editor cannot delete series');
with removed as (delete from media_assets where id = '50000000-0000-0000-0000-000000000003' returning 1)
select is((select count(*) from removed), 0::bigint, 'editor cannot delete media');
select is((select count(*) from team_members), 0::bigint, 'editor cannot list memberships');
with changed as (update team_members set role = 'administrator' where user_id = '10000000-0000-0000-0000-000000000002' returning 1)
select is((select count(*) from changed), 0::bigint, 'editor cannot escalate privileges');
select throws_ok($stmt$insert into team_members values ('10000000-0000-0000-0000-000000000003', 'editor')$stmt$,
  '42501', null, 'editor cannot manage membership');
select throws_ok($stmt$insert into projects (slug) values ('test-public-project')$stmt$, '23505', null, 'project slug is unique');
select throws_ok($stmt$insert into projects (category_id) values ('20000000-0000-0000-0000-000000000099')$stmt$,
  '23503', null, 'category foreign key is enforced');
select throws_ok($stmt$insert into projects (event_date, end_date) values ('2026-02-02', '2026-02-01')$stmt$,
  '23514', null, 'reversed date range is rejected');
select throws_ok($stmt$insert into projects (end_date) values ('2026-02-01')$stmt$, '23514', null, 'end date requires event date');
select throws_ok('insert into projects (attendance) values (-1)', '23514', null, 'negative attendance is rejected');
select throws_ok($stmt$update event_series set status = 'published' where slug = 'test-draft-series'$stmt$,
  '23514', null, 'publishing a series requires bilingual copy');
select throws_ok($stmt$insert into media_assets (media_type, storage_bucket, object_path, provider)
  values ('image', 'test-media', 'image.jpg', 'youtube')$stmt$, '23514', null, 'hosted and external media fields cannot be mixed');
select throws_ok($stmt$insert into media_assets (media_type, external_id) values ('external_video', 'TESTVIDEO02')$stmt$,
  '23514', null, 'external video requires its provider');
select throws_ok($stmt$insert into media_assets (media_type, storage_bucket, object_path)
  values ('image', 'test-media', 'https://example.test/signed')$stmt$, '23514', null, 'hosted media requires an object path');
select throws_ok($stmt$insert into media_assets (media_type, storage_bucket, object_path)
  values ('image', 'test-media', 'public/cover.jpg')$stmt$, '23505', null, 'a storage object identifies one asset');
select throws_ok($stmt$insert into project_media values (
  '40000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002','cover')$stmt$,
  '23505', null, 'second cover is rejected');
select throws_ok($stmt$insert into project_media values (
  '40000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','cover')$stmt$,
  '23505', null, 'duplicate association is rejected');
select lives_ok($stmt$insert into project_media values (
  '40000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000003','gallery')$stmt$,
  'editor can add a media association');
with changed as (update project_media set display_order = 7 where media_asset_id = '50000000-0000-0000-0000-000000000003' returning display_order)
select is((select display_order from changed), 7, 'editor can reorder a media association');
with removed as (delete from project_media where media_asset_id = '50000000-0000-0000-0000-000000000003' returning 1)
select is((select count(*) from removed), 1::bigint, 'editor can remove a media association');

set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from team_members where user_id::text like '10000000-0000-0000-0000-%'), 3::bigint, 'administrator can list memberships without recursion');
select throws_ok($stmt$insert into team_members values ('10000000-0000-0000-0000-000000000003','editor')$stmt$, '42501', null, 'administrator provisions through Auth invitation');
with changed as (update team_members set is_active = false where user_id = '10000000-0000-0000-0000-000000000002' returning is_active)
select is((select is_active from changed), false, 'administrator can deactivate a member');
select throws_ok($stmt$delete from team_members where user_id = '10000000-0000-0000-0000-000000000002'$stmt$,
  '42501', null, 'administrator cannot permanently delete through the API');
select throws_ok($stmt$delete from media_assets where id = '50000000-0000-0000-0000-000000000001'$stmt$,
  '23503', null, 'referenced media cannot be deleted by administrator');
select throws_ok($stmt$delete from categories where slug = 'test-category'$stmt$, '23503', null, 'in-use category cannot be deleted');
select throws_ok($stmt$delete from event_series where slug = 'test-public-series'$stmt$, '23503', null, 'in-use series cannot be deleted');
with removed as (delete from projects where slug = 'test-draft-project' returning 1)
select is((select count(*) from removed), 1::bigint, 'administrator can permanently delete a project');
select is((select count(*) from project_media where project_id = '40000000-0000-0000-0000-000000000002'),
  0::bigint, 'deleting a project cascades to its links');
select is((select count(*) from media_assets where id::text like '50000000-0000-0000-0000-%'), 3::bigint, 'project deletion preserves reusable media');
with removed as (delete from media_assets where id = '50000000-0000-0000-0000-000000000003' returning 1)
select is((select count(*) from removed), 1::bigint, 'administrator can delete unreferenced media');

update event_series set status = 'archived' where slug = 'test-public-series';
set local role anon;
select is((select array_agg(slug) from projects where id::text like '40000000-0000-0000-0000-%'), array['test-independent-project'],
  'archiving a series hides its editions and editor-archived projects stay hidden');
select is((select count(*) from project_media where project_id::text like '40000000-0000-0000-0000-%'), 0::bigint, 'archiving a series hides edition media links');
select is((select count(*) from media_assets where id::text like '50000000-0000-0000-0000-%'), 0::bigint, 'media becomes private when its last visible project is hidden');

reset role;
select * from finish();
rollback;
