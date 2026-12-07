begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into auth.users(id) values ('64000000-0000-4000-8000-000000000001'),('64000000-0000-4000-8000-000000000002'),('64000000-0000-4000-8000-000000000003');
insert into team_members(user_id,role,is_active) values
 ('64000000-0000-4000-8000-000000000001','editor',true),('64000000-0000-4000-8000-000000000002','administrator',true),
 ('64000000-0000-4000-8000-000000000003','administrator',false);
insert into categories(id,slug,name_en,name_fr) values ('64000000-0000-4000-8000-000000000004','testimonials-test','Test','Essai');
insert into event_series(id,slug) values ('64000000-0000-4000-8000-000000000005','testimonials-test');
insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
 ('64000000-0000-4000-8000-000000000006','testimonials-test-public','Public','Public','Copy','Texte','64000000-0000-4000-8000-000000000004',null,'published'),
 ('64000000-0000-4000-8000-000000000007','testimonials-test-hidden','Edition','Édition','Copy','Texte','64000000-0000-4000-8000-000000000004','64000000-0000-4000-8000-000000000005','published');
insert into organizations(id,name,status,is_featured) values
 ('64000000-0000-4000-8000-000000000008','Testimonial test public organization','published',true),
 ('64000000-0000-4000-8000-000000000009','Testimonial test unplaced organization','published',false);
insert into testimonials(id,display_name,quote_en,quote_fr,original_language,project_id,organization_id,placement,status,permission_to_publish,is_featured)
values
 ('64000000-0000-4000-8000-000000000010','Testimonial test independent','Quote','Texte','fr',null,null,'weddings','published',true,true),
 ('64000000-0000-4000-8000-000000000011','Testimonial test public links','Quote','Texte','en','64000000-0000-4000-8000-000000000006','64000000-0000-4000-8000-000000000008','production','published',true,false),
 ('64000000-0000-4000-8000-000000000012','Testimonial test private project','Quote','Texte','fr','64000000-0000-4000-8000-000000000007',null,'general','published',true,true),
 ('64000000-0000-4000-8000-000000000013','Testimonial test private organization','Quote','Texte','en',null,'64000000-0000-4000-8000-000000000009','general','published',true,true),
 ('64000000-0000-4000-8000-000000000014','Testimonial test archived','Quote','Texte','fr',null,null,'general','archived',true,true);
insert into testimonials(id) values ('64000000-0000-4000-8000-000000000015');

set local role anon;
select results_eq($$select display_name from public_testimonials where id::text like '64000000-%' order by display_name$$,
  $$values ('Testimonial test independent'::text),('Testimonial test public links'::text)$$,'public projection only returns effectively public testimonials');
select is((select original_language from public_testimonials where id='64000000-0000-4000-8000-000000000010'),'fr','public clients can identify the original language');
select throws_ok($$select permission_to_publish from testimonials$$,'42501',null,'anonymous clients cannot inspect permission confirmation');
select throws_ok($$update public_testimonials set quote_en='Unauthorized'$$,'42501',null,'the public view cannot be mutated by anonymous clients');
select ok(not has_schema_privilege('anon','public','CREATE'),'anonymous schema creation privileges were revoked after view transfer');
set local role authenticated;
set local request.jwt.claims = '{"sub":"64000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from testimonials),0::bigint,'inactive members cannot read the staff table');
select is((select count(*) from public_testimonials where id::text like '64000000-%'),2::bigint,'inactive members retain only public projection access');
set local request.jwt.claims = '{"sub":"64000000-0000-4000-8000-000000000016","role":"authenticated"}';
select is((select count(*) from testimonials),0::bigint,'signed-in nonmembers cannot read any staff data');
select throws_ok($$insert into testimonials(display_name) values ('Unauthorized')$$,'42501',null,'signed-in nonmembers cannot create testimonials');
select throws_ok($$select save_testimonial_order('{}','{}')$$,'42501',null,'signed-in nonmembers cannot change testimonial order');
set local request.jwt.claims = '{"sub":"64000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$update testimonials set display_name='Testimonial test draft',quote_en=E' Quote\nline ',quote_fr='Texte',original_language='en'
  where id='64000000-0000-4000-8000-000000000015'$$,'editors can fill an incomplete draft');
select throws_ok($$update testimonials set status='published' where id='64000000-0000-4000-8000-000000000015'$$,
  '23514',null,'permission to publish is required');
select throws_ok($$update testimonials set status='published',permission_to_publish=true,quote_fr='  ' where id='64000000-0000-4000-8000-000000000015'$$,
  '23514',null,'both languages require nonblank text');
select throws_ok($$update testimonials set status='published',permission_to_publish=true,original_language=null where id='64000000-0000-4000-8000-000000000015'$$,
  '23514',null,'publication requires an original language');
select lives_ok($$update testimonials set status='published',permission_to_publish=true where id='64000000-0000-4000-8000-000000000015'$$,
  'editors can publish a complete testimonial');
select is((select quote_en from testimonials where id='64000000-0000-4000-8000-000000000015'),E' Quote\nline ','original wording and spacing are preserved');
select ok((select published_at is not null from testimonials where id='64000000-0000-4000-8000-000000000015'),'publication stamps the timestamp');
with removed as (delete from testimonials where id='64000000-0000-4000-8000-000000000014' returning 1)
select is((select count(*) from removed),0::bigint,'editor cannot permanently delete archived content');
select lives_ok($$select save_testimonial_order(
  (select array_agg(id order by display_order,id) from testimonials),
  (select array_agg(id order by display_order desc,id desc) from testimonials)
)$$,'staff can atomically reorder all testimonials');
select throws_ok($$select save_testimonial_order('{}','{}')$$,'40001',null,'a stale ordering snapshot cannot overwrite the current order');
set local request.jwt.claims = '{"sub":"64000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$delete from projects where id='64000000-0000-4000-8000-000000000006'$$,'23503',null,'a testimonial protects its project reference');
select throws_ok($$delete from organizations where id='64000000-0000-4000-8000-000000000008'$$,'23503',null,'a testimonial protects its organization reference');
with removed as (delete from testimonials where id='64000000-0000-4000-8000-000000000011' returning 1)
select is((select count(*) from removed),0::bigint,'even administrators must unpublish before deleting a testimonial');
update testimonials set status='archived' where id='64000000-0000-4000-8000-000000000011';
with removed as (delete from testimonials where id='64000000-0000-4000-8000-000000000011' returning 1)
select is((select count(*) from removed),1::bigint,'administrator can delete archived testimonials');
select is((select count(*) from projects where id='64000000-0000-4000-8000-000000000006')
  + (select count(*) from organizations where id='64000000-0000-4000-8000-000000000008'),2::bigint,'testimonial deletion preserves both associated records');
reset role;
select * from finish();
rollback;
