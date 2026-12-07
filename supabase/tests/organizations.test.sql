begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into auth.users(id) values ('63000000-0000-4000-8000-000000000001'), ('63000000-0000-4000-8000-000000000002');
insert into team_members(user_id, role, is_active) values
 ('63000000-0000-4000-8000-000000000001','editor',true),('63000000-0000-4000-8000-000000000002','administrator',true);
insert into categories(id,slug,name_en,name_fr) values ('63000000-0000-4000-8000-000000000003','organizations-test','Test','Essai');
insert into event_series(id,slug) values ('63000000-0000-4000-8000-000000000004','organizations-test-series');
insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
 ('63000000-0000-4000-8000-000000000005','organizations-test-public','Project','Projet','Copy','Texte','63000000-0000-4000-8000-000000000003',null,'published'),
 ('63000000-0000-4000-8000-000000000006','organizations-test-hidden','Edition','Édition','Copy','Texte','63000000-0000-4000-8000-000000000003','63000000-0000-4000-8000-000000000004','published');
insert into media_assets(id,media_type,storage_bucket,object_path) values
 ('63000000-0000-4000-8000-000000000007','image','bouprod-media','assets/63000000-0000-4000-8000-000000000007.png'),
 ('63000000-0000-4000-8000-000000000008','image','bouprod-media','assets/63000000-0000-4000-8000-000000000008.png'),
 ('63000000-0000-4000-8000-000000000009','video','bouprod-media','assets/63000000-0000-4000-8000-000000000009.mp4');
insert into organizations(id,name,status,is_featured,logo_asset_id) values
 ('63000000-0000-4000-8000-000000000010','Org test homepage','published',true,'63000000-0000-4000-8000-000000000007'),
 ('63000000-0000-4000-8000-000000000011','Org test sponsor','published',false,null),
 ('63000000-0000-4000-8000-000000000012','Org test hidden','published',false,'63000000-0000-4000-8000-000000000008'),
 ('63000000-0000-4000-8000-000000000013','Org test draft','draft',true,'63000000-0000-4000-8000-000000000008'),
 ('63000000-0000-4000-8000-000000000014','Org test archived','archived',false,null);
insert into project_organizations(project_id,organization_id,relationship) values
 ('63000000-0000-4000-8000-000000000005','63000000-0000-4000-8000-000000000011','sponsor'),
 ('63000000-0000-4000-8000-000000000005','63000000-0000-4000-8000-000000000013','client'),
 ('63000000-0000-4000-8000-000000000005','63000000-0000-4000-8000-000000000014','client'),
 ('63000000-0000-4000-8000-000000000006','63000000-0000-4000-8000-000000000011','creative_collaborator'),
 ('63000000-0000-4000-8000-000000000006','63000000-0000-4000-8000-000000000012','venue_partner');

create temp table featured_org_before as select coalesce(array_agg(id order by featured_order nulls last,name,id),'{}') as ids
  from organizations where is_featured;
grant select on featured_org_before to authenticated;

set local role anon;
select results_eq($$select name from organizations where name like 'Org test %' order by name$$,
  $$values ('Org test homepage'::text),('Org test sponsor'::text)$$,'only placed published organizations are public');
select results_eq($$select relationship from project_organizations where project_id::text like '63000000-%'$$,
  $$values ('sponsor'::text)$$,'direct association reads hide draft and archived organizations and private editions');
select is((select count(*) from media_assets where id='63000000-0000-4000-8000-000000000007'),1::bigint,'homepage logo is public');
select is((select count(*) from media_assets where id='63000000-0000-4000-8000-000000000008'),0::bigint,'draft and private edition logos are private');
select throws_ok($$select save_featured_organizations('{}','{}')$$,'42501',null,'anonymous clients cannot reorder homepage organizations');

set local role authenticated;
set local request.jwt.claims = '{"sub":"63000000-0000-4000-8000-000000000015","role":"authenticated"}';
select throws_ok($$insert into organizations(name) values ('Unauthorized')$$,'42501',null,'nonmembers cannot add organizations');
select throws_ok($$select save_project_organizations('63000000-0000-4000-8000-000000000005','[]','[]')$$,'42501',null,'nonmembers cannot write project associations');
set local request.jwt.claims = '{"sub":"63000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$insert into organizations(name,website_url) values ('Org test new','https://example.test/partner?a=1')$$,'editor can create a draft without a logo');
select throws_ok($$insert into organizations(name) values ('  org test NEW  ')$$,'23505',null,'duplicate names are rejected case-insensitively');
select throws_ok($$update organizations set website_url='javascript:alert(1)' where name='Org test new'$$,'23514',null,'non-HTTP websites are rejected');
select throws_ok($$update organizations set website_url='https://user@example.test/' where name='Org test new'$$,'23514',null,'websites with credentials are rejected');
select throws_ok($$update organizations set logo_asset_id='63000000-0000-4000-8000-000000000009' where name='Org test new'$$,
  '23514',null,'videos cannot be organization logos');
with removed as (delete from organizations where name='Org test new' returning 1)
select is((select count(*) from removed),0::bigint,'editor cannot delete even an unused organization');
select throws_ok($$insert into project_organizations(project_id, organization_id, relationship)
  values ('63000000-0000-4000-8000-000000000005','63000000-0000-4000-8000-000000000011','client')$$,
  '23505',null,'the same organization cannot be added twice to one project');
select is((select count(*) from project_organizations where organization_id='63000000-0000-4000-8000-000000000011'),
  2::bigint,'an organization can have separate roles on different projects');
select lives_ok($$select save_project_organizations('63000000-0000-4000-8000-000000000006',
  '[{"organization_id":"63000000-0000-4000-8000-000000000011","relationship":"creative_collaborator"},
    {"organization_id":"63000000-0000-4000-8000-000000000012","relationship":"venue_partner"}]',
  '[{"organization_id":"63000000-0000-4000-8000-000000000012","relationship":"production_partner"}]')$$,
  'the relationship and removals save atomically');
select throws_ok($$select save_project_organizations('63000000-0000-4000-8000-000000000006','[]','[]')$$,
  '40001',null,'a stale association edit cannot overwrite the saved roles');
select is((select relationship from project_organizations where project_id='63000000-0000-4000-8000-000000000005'
  and organization_id='63000000-0000-4000-8000-000000000011'),'sponsor','detaching on one project preserves the other project');
select lives_ok($$select save_featured_organizations((select ids from featured_org_before),
  (select array_prepend(id,ids) from organizations cross join featured_org_before where name='Org test new'))$$,
  'editors can order a draft on the homepage');
select throws_ok($$select save_featured_organizations((select ids from featured_org_before),'{}')$$,
  '40001',null,'stale homepage ordering is rejected');
select is((select status from organizations where name='Org test new'),'draft','featuring does not publish');
set local request.jwt.claims = '{"sub":"63000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$delete from organizations where name='Org test sponsor'$$,'23503',null,'referenced organization deletion is blocked');
select lives_ok($$delete from organizations where name='Org test homepage'$$,'an administrator can delete an unused organization');
select is((select count(*) from media_assets where id='63000000-0000-4000-8000-000000000007'),1::bigint,'organization deletion keeps its media');
set local role anon;
select is((select count(*) from media_assets where id='63000000-0000-4000-8000-000000000007'),0::bigint,'deleting the last public logo reference hides the asset');
reset role;
select * from finish();
rollback;
