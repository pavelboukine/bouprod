begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into auth.users(id) values ('66000000-0000-4000-8000-000000000001'),('66000000-0000-4000-8000-000000000002'),
 ('66000000-0000-4000-8000-000000000003');
insert into team_members(user_id,role,is_active) values
 ('66000000-0000-4000-8000-000000000001','editor',true),('66000000-0000-4000-8000-000000000002','administrator',true),
 ('66000000-0000-4000-8000-000000000003','administrator',false);
insert into categories(id,slug,name_en,name_fr) values ('66000000-0000-4000-8000-000000000004','capability-test','Test','Essai');
insert into event_series(id,slug) values ('66000000-0000-4000-8000-000000000005','capability-test');
insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
 ('66000000-0000-4000-8000-000000000006','capability-test-public','Project','Projet','Copy','Texte','66000000-0000-4000-8000-000000000004',null,'published'),
 ('66000000-0000-4000-8000-000000000007','capability-test-hidden','Edition','Édition','Copy','Texte','66000000-0000-4000-8000-000000000004','66000000-0000-4000-8000-000000000005','published');
insert into projects(id,slug) values ('66000000-0000-4000-8000-000000000016','capability-test-draft');
insert into media_assets(id,media_type,storage_bucket,object_path) values
 ('66000000-0000-4000-8000-000000000008','image','bouprod-media','assets/66000000-0000-4000-8000-000000000008.png'),
 ('66000000-0000-4000-8000-000000000009','image','bouprod-media','assets/66000000-0000-4000-8000-000000000009.png'),
 ('66000000-0000-4000-8000-000000000010','video','bouprod-media','assets/66000000-0000-4000-8000-000000000010.webm');
insert into capabilities(id,title_en,title_fr,description_en,description_fr,placement,cover_asset_id,status) values
 ('66000000-0000-4000-8000-000000000011','Test','Essai','Copy','Texte','both','66000000-0000-4000-8000-000000000008','published'),
 ('66000000-0000-4000-8000-000000000012',null,null,null,null,'weddings','66000000-0000-4000-8000-000000000009','archived');
insert into capability_projects(capability_id,project_id) values
 ('66000000-0000-4000-8000-000000000011','66000000-0000-4000-8000-000000000006'),
 ('66000000-0000-4000-8000-000000000011','66000000-0000-4000-8000-000000000007'),
 ('66000000-0000-4000-8000-000000000011','66000000-0000-4000-8000-000000000016'),
 ('66000000-0000-4000-8000-000000000012','66000000-0000-4000-8000-000000000006');

set local role anon;
select results_eq($$select placement from capabilities where id::text like '66000000-%'$$,$$values ('both'::text)$$,'anonymous reads see published capabilities only');
select results_eq($$select project_id from capability_projects where capability_id::text like '66000000-%'$$,
  $$values ('66000000-0000-4000-8000-000000000006'::uuid)$$,'public junctions omit hidden parents, projects and editions');
select results_eq($$select id from media_assets where id::text like '66000000-%'$$,
  $$values ('66000000-0000-4000-8000-000000000008'::uuid)$$,'only the published capability cover is exposed');
select throws_ok($$insert into capabilities default values$$,'42501',null,'anonymous clients cannot write');
select throws_ok($$select save_capability_order('{}','{}')$$,'42501',null,'anonymous clients cannot reorder');
set local role authenticated;
set local request.jwt.claims = '{"sub":"66000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from capabilities where id::text like '66000000-%'),1::bigint,'inactive members have public access only');
select throws_ok($$select save_capability_projects(null,'{}','{}')$$,'42501',null,'inactive members cannot manage links');
set local request.jwt.claims = '{"sub":"66000000-0000-4000-8000-000000000015","role":"authenticated"}';
select is((select count(*) from capability_projects where capability_id::text like '66000000-%'),1::bigint,'nonmembers get only public links');
select throws_ok($$insert into capabilities default values$$,'42501',null,'nonmembers cannot create a capability');
set local request.jwt.claims = '{"sub":"66000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$insert into capabilities(id) values ('66000000-0000-4000-8000-000000000014')$$,'editors can create empty drafts');
select is((select placement from capabilities where id='66000000-0000-4000-8000-000000000014'),'production','drafts default to Production');
select throws_ok($$update capabilities set status='published' where id='66000000-0000-4000-8000-000000000014'$$,
 '23514',null,'an incomplete draft cannot publish');
select throws_ok($$update capabilities set placement='invalid' where id='66000000-0000-4000-8000-000000000014'$$,
 '23514',null,'placement is validated');
select throws_ok($$update capabilities set cover_asset_id='66000000-0000-4000-8000-000000000010' where id='66000000-0000-4000-8000-000000000014'$$,
 '23514',null,'videos cannot be covers');
select lives_ok($$update capabilities set title_en='Test',title_fr='Essai',description_en='Copy',description_fr='Texte',status='published'
 where id='66000000-0000-4000-8000-000000000014'$$,'bilingual copy suffices for publication');
select ok((select published_at is not null from capabilities where id='66000000-0000-4000-8000-000000000014'),'publication stamps the timestamp');
select lives_ok($$select save_capability_projects('66000000-0000-4000-8000-000000000014','{}',
  '{66000000-0000-4000-8000-000000000016,66000000-0000-4000-8000-000000000007}')$$,'editors can attach multiple private projects');
select throws_ok($$select save_capability_projects('66000000-0000-4000-8000-000000000014','{}','{}')$$,'40001',null,'a stale related project order fails');
select throws_ok($$select save_capability_projects('66000000-0000-4000-8000-000000000014',
  '{66000000-0000-4000-8000-000000000016,66000000-0000-4000-8000-000000000007}',
  '{66000000-0000-4000-8000-000000000016,66000000-0000-4000-8000-000000000016}')$$,'23514',null,'duplicate project IDs fail');
select lives_ok($$select save_capability_order(
  (select array_agg(id order by display_order,id) from capabilities),
  (select array_agg(id order by display_order desc,id desc) from capabilities)
)$$,'staff can atomically reorder all capabilities');
select throws_ok($$select save_capability_order('{}','{}')$$,'40001',null,'stale capability order cannot overwrite current order');
with removed as (delete from capabilities where id='66000000-0000-4000-8000-000000000012' returning 1)
select is((select count(*) from removed),0::bigint,'editors cannot delete archived capabilities');
set local request.jwt.claims = '{"sub":"66000000-0000-4000-8000-000000000002","role":"authenticated"}';
with removed as (delete from capabilities where id='66000000-0000-4000-8000-000000000011' returning 1)
select is((select count(*) from removed),0::bigint,'even administrators must unpublish before deletion');
delete from capabilities where id='66000000-0000-4000-8000-000000000012';
select ok(not exists (select 1 from capability_projects where capability_id='66000000-0000-4000-8000-000000000012')
  and exists (select 1 from projects where id='66000000-0000-4000-8000-000000000006')
  and exists (select 1 from media_assets where id='66000000-0000-4000-8000-000000000009'),'capability deletion clears links and preserves projects and assets');
delete from projects where id='66000000-0000-4000-8000-000000000016';
select ok(not exists (select 1 from capability_projects where project_id='66000000-0000-4000-8000-000000000016')
  and exists (select 1 from capabilities where id='66000000-0000-4000-8000-000000000014'),'ordinary project deletion clears links and preserves capabilities');

reset role;
select * from finish();
rollback;
