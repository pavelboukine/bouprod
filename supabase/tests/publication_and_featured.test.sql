begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

insert into auth.users(id) values ('62000000-0000-4000-8000-000000000001');
insert into team_members(user_id, role, is_active) values ('62000000-0000-4000-8000-000000000001','editor',true);
insert into categories(id,slug,name_en,name_fr) values ('62000000-0000-4000-8000-000000000002','publication-test','Test','Essai');
insert into event_series(id,slug,title_en,title_fr,description_en,description_fr)
values ('62000000-0000-4000-8000-000000000003','publication-test','Series','Série','Series copy','Texte');
insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,display_order) values
  ('62000000-0000-4000-8000-000000000004','publication-complete','Project','Projet','Description','Texte',
    '62000000-0000-4000-8000-000000000002','62000000-0000-4000-8000-000000000003',7),
  ('62000000-0000-4000-8000-000000000005','publication-incomplete',null,null,null,null,null,null,3);

-- Existing local content can coexist with these fixtures.
create temp table featured_before as select coalesce(array_agg(id order by featured_order nulls last,display_order,slug nulls last,id),'{}') as ids
  from projects where is_featured;
grant select on featured_before to authenticated;
set local role anon;
select throws_ok($$select save_featured_projects('{}','{}')$$,'42501',null,'anonymous callers cannot change featured membership or order');
select throws_ok($$select set_event_series_publication('62000000-0000-4000-8000-000000000003',now(),'published',0)$$,'42501',null,
  'anonymous callers cannot change series status');
set local role authenticated;
set local request.jwt.claims = '{"sub":"62000000-0000-4000-8000-000000000006","role":"authenticated"}';
select throws_ok($$select save_featured_projects('{}','{}')$$,'42501',null,'a signed-in nonmember cannot change featured work');
set local request.jwt.claims = '{"sub":"62000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$update projects set status='published' where slug='publication-incomplete'$$,'23514',null,'incomplete projects cannot publish');
select lives_ok($$update projects set status='published' where slug='publication-complete'$$,'an editor can publish complete saved content');
select ok((select published_at is not null from projects where slug='publication-complete'),'publication sets the timestamp');
select lives_ok($$select save_featured_projects(
  (select ids from featured_before), (select ids from featured_before) ||
  '{62000000-0000-4000-8000-000000000005,62000000-0000-4000-8000-000000000004}'::uuid[]
)$$,'staff can feature drafts and published projects');
select is((select status from projects where slug='publication-incomplete'),'draft','featuring preserves the draft state');
select is((select display_order from projects where slug='publication-complete'),7,'featured order does not change portfolio order');
select throws_ok($$select save_featured_projects((select ids from featured_before),'{}')$$,'40001',null,'a stale featured snapshot cannot overwrite the new order');
select throws_ok($$select save_featured_projects(
  (select ids from featured_before) || '{62000000-0000-4000-8000-000000000005,62000000-0000-4000-8000-000000000004}'::uuid[],
  '{62000000-0000-4000-8000-000000000004,62000000-0000-4000-8000-000000000004}'::uuid[]
)$$,'23514',null,'duplicate featured project IDs are rejected');
select throws_ok($$select set_event_series_publication(id,updated_at,'published',0) from event_series where slug='publication-test'$$,
  '40001',null,'series status cannot change with a stale published edition count');
select lives_ok($$select set_event_series_publication(id,updated_at,'published',1) from event_series where slug='publication-test'$$,
  'staff can publish the series with a matching impact count');
set local role anon;
select results_eq($$select slug from projects where slug in ('publication-complete','publication-incomplete') and is_featured$$,
  $$values ('publication-complete'::text)$$,'only publicly visible featured projects are returned');
set local role authenticated;
select lives_ok($$select set_event_series_publication(id,updated_at,'archived',1) from event_series where slug='publication-test'$$,
  'staff can archive a series');
select is((select status from projects where slug='publication-complete'),'published','archiving the series preserves each edition status');
set local role anon;
select is((select count(*) from projects where slug='publication-complete'),0::bigint,'archived series hides the edition again');
reset role;
select * from finish();
rollback;
