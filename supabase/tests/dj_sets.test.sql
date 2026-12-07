begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into auth.users(id) values ('65000000-0000-4000-8000-000000000001'),('65000000-0000-4000-8000-000000000002'),
 ('65000000-0000-4000-8000-000000000003');
insert into team_members(user_id,role,is_active) values
 ('65000000-0000-4000-8000-000000000001','editor',true),('65000000-0000-4000-8000-000000000002','administrator',true),
 ('65000000-0000-4000-8000-000000000003','administrator',false);
insert into categories(id,slug,name_en,name_fr) values ('65000000-0000-4000-8000-000000000004','dj-set-test','Test','Essai');
insert into event_series(id,slug) values ('65000000-0000-4000-8000-000000000005','dj-set-test');
insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
 ('65000000-0000-4000-8000-000000000006','dj-set-test-public','Project','Projet','Copy','Texte','65000000-0000-4000-8000-000000000004',null,'published'),
 ('65000000-0000-4000-8000-000000000007','dj-set-test-hidden','Edition','Édition','Copy','Texte','65000000-0000-4000-8000-000000000004','65000000-0000-4000-8000-000000000005','published');
insert into media_assets(id,media_type,storage_bucket,object_path) values
 ('65000000-0000-4000-8000-000000000008','image','bouprod-media','assets/65000000-0000-4000-8000-000000000008.png'),
 ('65000000-0000-4000-8000-000000000009','image','bouprod-media','assets/65000000-0000-4000-8000-000000000009.png'),
 ('65000000-0000-4000-8000-000000000010','video','bouprod-media','assets/65000000-0000-4000-8000-000000000010.webm');
insert into dj_sets(id,title,artist_name,youtube_video_id,project_id,thumbnail_asset_id,status,is_featured) values
 ('65000000-0000-4000-8000-000000000011','Test public set','Fixture artist','Ph63Db00011','65000000-0000-4000-8000-000000000006','65000000-0000-4000-8000-000000000008','published',true),
 ('65000000-0000-4000-8000-000000000012','Test hidden set','Fixture artist','Ph63Db00012','65000000-0000-4000-8000-000000000007','65000000-0000-4000-8000-000000000009','published',true),
 ('65000000-0000-4000-8000-000000000013','Test archived set','Fixture artist','Ph63Db00013',null,null,'archived',true);
insert into dj_sets(id,thumbnail_asset_id,is_featured) values
 ('65000000-0000-4000-8000-000000000014','65000000-0000-4000-8000-000000000009',true);

set local role anon;
select results_eq($$select title from dj_sets where id::text like '65000000-%'$$,
  $$values ('Test public set'::text)$$,'the public feed excludes draft, archived and hidden-project sets');
select results_eq($$select id from media_assets where id::text like '65000000-%'$$,
  $$values ('65000000-0000-4000-8000-000000000008'::uuid)$$,'only the thumbnail with an effectively public reference is visible');
select throws_ok($$select save_dj_set_order('{}','{}')$$,'42501',null,'anonymous clients cannot reorder sets');
select throws_ok($$insert into dj_sets(title) values ('Unauthorized')$$,'42501',null,'anonymous clients cannot add sets');
set local role authenticated;
set local request.jwt.claims = '{"sub":"65000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from dj_sets where id::text like '65000000-%'),1::bigint,'inactive members can only see public sets');
select throws_ok($$select save_dj_set_order('{}','{}')$$,'42501',null,'inactive members cannot reorder sets');
set local request.jwt.claims = '{"sub":"65000000-0000-4000-8000-000000000015","role":"authenticated"}';
select is((select count(*) from dj_sets where id::text like '65000000-%'),1::bigint,'signed-in nonmembers see only publicly visible sets');
select throws_ok($$insert into dj_sets(title) values ('Unauthorized')$$,'42501',null,'signed-in nonmembers cannot create sets');
set local request.jwt.claims = '{"sub":"65000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select artist_name from dj_sets where id='65000000-0000-4000-8000-000000000014'),'Boukine','an incomplete draft has the default artist');
select throws_ok($$update dj_sets set status='published' where id='65000000-0000-4000-8000-000000000014'$$,
 '23514',null,'incomplete drafts cannot publish');
select throws_ok($$update dj_sets set youtube_video_id='Ph63Db00011' where id='65000000-0000-4000-8000-000000000014'$$,
 '23505',null,'duplicate YouTube IDs are rejected');
select throws_ok($$update dj_sets set youtube_video_id=E'Ph63Db00014\n' where id='65000000-0000-4000-8000-000000000014'$$,
 '23514',null,'malformed YouTube IDs are rejected');
select throws_ok($$update dj_sets set thumbnail_asset_id='65000000-0000-4000-8000-000000000010' where id='65000000-0000-4000-8000-000000000014'$$,
 '23514',null,'non-image assets cannot be thumbnails');
select lives_ok($$update dj_sets set title='Independent set',youtube_video_id='Ph63Db00014',status='published'
 where id='65000000-0000-4000-8000-000000000014'$$,'a title, artist name and video ID suffice for publication');
select ok((select published_at is not null from dj_sets where id='65000000-0000-4000-8000-000000000014'),'publication stamps the timestamp');
with removed as (delete from dj_sets where id='65000000-0000-4000-8000-000000000013' returning 1)
select is((select count(*) from removed),0::bigint,'editors cannot permanently delete archived sets');
select lives_ok($$select save_dj_set_order(
  (select array_agg(id order by display_order,id) from dj_sets),
  (select array_agg(id order by display_order desc,id desc) from dj_sets)
)$$,'staff can atomically reorder all sets');
select throws_ok($$select save_dj_set_order('{}','{}')$$,'40001',null,'a stale ordering snapshot cannot overwrite the saved order');
set local request.jwt.claims = '{"sub":"65000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$delete from projects where id='65000000-0000-4000-8000-000000000006'$$,'23503',null,'a set protects its project reference');
select throws_ok($$delete from media_assets where id='65000000-0000-4000-8000-000000000008'$$,'23503',null,'a set protects its thumbnail reference');
with removed as (delete from dj_sets where id='65000000-0000-4000-8000-000000000011' returning 1)
select is((select count(*) from removed),0::bigint,'even administrators must unpublish before deleting a set');
update dj_sets set status='archived' where id='65000000-0000-4000-8000-000000000011';
with removed as (delete from dj_sets where id='65000000-0000-4000-8000-000000000011' returning 1)
select is((select count(*) from removed),1::bigint,'administrators can delete archived sets');
select is((select count(*) from projects where id='65000000-0000-4000-8000-000000000006')
 + (select count(*) from media_assets where id='65000000-0000-4000-8000-000000000008'),2::bigint,'deleting the set preserves its project and image');
set local role anon;
select is((select count(*) from media_assets where id='65000000-0000-4000-8000-000000000008'),0::bigint,'removing the last visible thumbnail reference hides its asset');
select is((select count(*) from media_assets where id='65000000-0000-4000-8000-000000000009'),1::bigint,'a published independent set exposes its matching shared image');
reset role;
select * from finish();
rollback;
