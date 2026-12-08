begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

insert into auth.users(id) values ('67000000-0000-4000-8000-000000000001'),('67000000-0000-4000-8000-000000000002'),
 ('67000000-0000-4000-8000-000000000003');
insert into team_members(user_id,role,is_active) values
 ('67000000-0000-4000-8000-000000000001','editor',true),('67000000-0000-4000-8000-000000000002','administrator',true),
 ('67000000-0000-4000-8000-000000000003','administrator',false);
insert into inquiries(id,first_name,last_name,email,inquiry_type,message,language) values
 ('67000000-0000-4000-8000-000000000004','Fixture','Person','inquiry-db@example.test','general','Essai','fr');
insert into inquiry_notifications(inquiry_id) values ('67000000-0000-4000-8000-000000000004');

set local role anon;
select throws_ok($$select email from inquiries$$,'42501',null,'anonymous visitors cannot read PII');
select throws_ok($$insert into inquiries default values$$,'42501',null,'anonymous visitors cannot insert');
select throws_ok($$update inquiries set status='spam'$$,'42501',null,'anonymous visitors cannot update');
select throws_ok($$delete from inquiries$$,'42501',null,'anonymous visitors cannot delete');
select throws_ok($$select status from inquiry_notifications$$,'42501',null,'notification rows are private');
select throws_ok($$select submit_inquiry(null,null,null,'{}')$$,'42501',null,'anonymous visitors cannot bypass the endpoint');

set local role authenticated;
set local request.jwt.claims = '{"sub":"67000000-0000-4000-8000-000000000015","role":"authenticated"}';
select is((select count(*) from inquiries),0::bigint,'nonmembers see no inquiries');
select is((select count(status) from inquiry_notifications),0::bigint,'nonmembers see no notifications');
with updated as (update inquiries set status='spam' returning 1)
select is((select count(*) from updated),0::bigint,'nonmembers cannot update inquiries');
set local request.jwt.claims = '{"sub":"67000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from inquiries),0::bigint,'inactive members lose inquiry access');
select throws_ok($$select delete_inquiry(null,null)$$,'42501',null,'inactive administrators cannot delete');

set local request.jwt.claims = '{"sub":"67000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select email from inquiries where id='67000000-0000-4000-8000-000000000004'),'inquiry-db@example.test','editors can review inquiry data');
select is((select status from inquiry_notifications where inquiry_id='67000000-0000-4000-8000-000000000004'),'pending','editors can see delivery status');
select throws_ok($$select lease_id from inquiry_notifications$$,'42501',null,'editors cannot access the delivery lease');
select throws_ok($$update inquiries set email='wrong@example.test'$$,'42501',null,'editors cannot change the submitted information');
select throws_ok($$insert into inquiries default values$$,'42501',null,'editors must use the submission workflow');
select throws_ok($$update inquiry_notifications set status='failed'$$,'42501',null,'staff cannot manipulate delivery state');
select throws_ok($$select claim_inquiry_notification()$$,'42501',null,'staff cannot claim provider jobs directly');
select throws_ok($$select delete_inquiry(null,null)$$,'42501',null,'editors cannot permanently delete');
select lives_ok($$update inquiries set status='in_progress', internal_note='Fixture note'
  where id='67000000-0000-4000-8000-000000000004'$$,'editors can update the workflow and note');

set local request.jwt.claims = '{"sub":"67000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(delete_inquiry('67000000-0000-4000-8000-000000000004',
  (select updated_at from inquiries where id='67000000-0000-4000-8000-000000000004')),false,'administrators cannot delete in-progress inquiries');
update inquiries set status='closed' where id='67000000-0000-4000-8000-000000000004';
select is(delete_inquiry('67000000-0000-4000-8000-000000000004','2000-01-01'),false,'stale versions cannot delete a closed inquiry');

set local role service_role;
select is(claim_inquiry_notification('67000000-0000-4000-8000-000000000004')->'inquiry'->>'internal_note',
  null::text,'claimed notifications omit the staff note');
select is(claim_inquiry_notification('67000000-0000-4000-8000-000000000004'),null::jsonb,'an active lease prevents duplicate claims');

set local role authenticated;
select throws_ok($$select delete_inquiry('67000000-0000-4000-8000-000000000004',
  (select updated_at from inquiries where id='67000000-0000-4000-8000-000000000004'))$$,'55000',null,'delivery in progress guards deletion');
reset role;
update inquiry_notifications set lease_expires_at=now() - interval '2 minutes' where inquiry_id='67000000-0000-4000-8000-000000000004';
set local role authenticated;
select ok(delete_inquiry('67000000-0000-4000-8000-000000000004',
  (select updated_at from inquiries where id='67000000-0000-4000-8000-000000000004')),
  'an administrator can delete an eligible inquiry');
select ok(not exists(select 1 from inquiry_notifications where inquiry_id='67000000-0000-4000-8000-000000000004'),
  'deletion cascades to the outbox');

reset role;
select * from finish();
rollback;
